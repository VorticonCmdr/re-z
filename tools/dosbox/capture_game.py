#!/usr/bin/env python3
"""Real-DOSBox replay of a level-1 script in the oracle's syntax (tools/dev/strat.mjs OUT files,
docs/evidence/scenarios/level1/*.script): driver events are delivered while the emulator is paused at
the main-loop head of the given pass (as capture_scenario.py). L<k> = the k-th loop head = pass k - 1, where the pass is
the game's own counter [0xf3f78] (the stop index differs: a head stop that delivers a pointer move is hit twice, the
driver callback runs before the head's first instruction; such extra stops are skipped).
An event with AX bit 0 is a pointer move to (CX, DX) (driver units = host units in game), bit 1 a left
press, bit 2 a left release (AX = 3 -> move then press at the same head).

Usage: capture_game.py NAME SCRIPTFILE [MAXPASS]
  env DUMPS=p1,p2 : full memory dumps (range 0x2ce000..0x860000, tick<p>.mem/.rgb/.dac) at those passes
      SHOTS=n     : a PNG every n passes (default 250)   ENDWAIT=frames to keep running after the loop is left (default 3000)
Output: local/captures/game/NAME/ index.json (per pass: [0xfe96d] = the ticks the previous pass took, the 0x60 bytes at
0xf3d5d = the pointer shape words, the events delivered), shots and end-of-game frames. Fresh DOSBox required (bridge_start)."""
import hashlib, json, os, sys, time
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot
from capture_scenario import wait_stop, LOOP, LO, HI

TIMER = 0xfe96d
HASHRANGE = [int(x) for x in os.environ['DETHASH'].split(',')] if os.environ.get('DETHASH') else None
hashes = {}
FRAMES = [int(x) for x in os.environ['FRAMES'].split(',')] if os.environ.get('FRAMES') else None


def parse(path):
    evs = {}
    for e in open(path).read().strip().split(';'):
        if not e:
            continue
        w, kind, val = e.split(':')
        assert kind == 'mouse', e
        ax, bx, cx, dx = [int(v, 0) for v in val.split(',')]
        evs.setdefault(int(w[1:]) - 1, []).append((ax, bx, cx, dx))
    return evs


def main():
    name, script = sys.argv[1], sys.argv[2]
    maxpass = int(sys.argv[3]) if len(sys.argv) > 3 else 100000
    dumps = {int(x) for x in os.environ.get('DUMPS', '').split(',') if x}
    shots = int(os.environ.get('SHOTS', '250'))
    endwait = int(os.environ.get('ENDWAIT', '3000'))
    evs = parse(script)
    out = os.path.join(z.ROOT, 'local/captures/game', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    loop_live = z.live(LOOP, d)
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(loop_live)
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8)
    z.click()
    z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8)
    z.click()
    stop = wait_stop(sid)
    ticks, delivered, ptr = {}, [], {}
    t0 = time.time()
    left = False
    last = -1
    k = 0
    while True:
        assert stop['registers']['eip'] == loop_live
        k = int.from_bytes(z.mem(0xf3f78 + d['obj3'], 2), 'little')
        if k != last:  # first stop of the pass
            last = k
            ticks[k] = z.mem(TIMER + d['obj3'], 1)[0]
            ptr[k] = z.mem(0xf3d5d + d['obj3'], 0x60).hex()
            if HASHRANGE and HASHRANGE[0] <= k <= HASHRANGE[1]:  # DETHASH=from,to : sha1 of every 64 KB block of the dump range at each pass (determinism probe)
                m = z.mem(LO, HI - LO)
                hashes[k] = [hashlib.sha1(m[i:i + 65536]).hexdigest()[:10] for i in range(0, len(m), 65536)]
            if FRAMES and FRAMES[0] <= k <= FRAMES[1]:  # FRAMES=from,to : the raw frame (tick<k>.rgb) and a memory dump of the pass range 0x1e0000.. only for the effects (small)
                w, h, rgb = z.capture_frame()
                open(os.path.join(out, 'tick%d.rgb' % k), 'wb').write(rgb)
            if k in dumps:
                mem = z.mem(LO, HI - LO)
                open(os.path.join(out, 'tick%d.mem' % k), 'wb').write(mem)
                w, h, rgb = z.capture_frame()
                open(os.path.join(out, 'tick%d.rgb' % k), 'wb').write(rgb)
                open(os.path.join(out, 'tick%d.dac' % k), 'wb').write(z.read_dac())
                print('dump', k, hashlib.sha256(mem).hexdigest()[:12], flush=True)
            if shots and k % shots == 0:
                open(os.path.join(out, 'shot%05d.png' % k), 'wb').write(z.frame_png())
                print('pass', k, 'elapsed %.0fs' % (time.time() - t0), flush=True)
            if k >= maxpass:
                break
            if k == 0:  # POKE='addr=value[:bytes],..' (static addresses, hex, little endian) written at the first loop head, as the oracle's start-state pokes
                for p in [x for x in os.environ.get('POKE', '').split(',') if x]:
                    a, v = p.split('=')
                    size = 1
                    if ':' in v:
                        v, size = v.split(':')
                        size = int(size)
                    z.write(z.live(int(a, 16), d), int(v, 16).to_bytes(size, 'little'))
            for (ax, bx, cx, dx) in evs.get(k, []):
                if ax & 1:
                    z.mouse_to(cx, dx)
                for bit, pressed in ((2, True), (4, False)):
                    if ax & bit:
                        z.req('POST', '/input/sequence', {'events': [{'type': 'mouse_button', 'button': 'left', 'pressed': pressed, 'delay_ms': 0}]})
                delivered.append([k, ax, bx, cx, dx])
        sid = stop['stop_id']
        z.req('POST', '/debug/continue')
        stop = None
        for _ in range(3):
            r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=5000' % sid, timeout=20)
            if r.get('satisfied'):
                stop = r
                break
        if stop is None:
            left = True
            print('loop head not reached after pass', k, '(the level ended or a dialog is up)', flush=True)
            break
    json.dump({'script': os.path.basename(script), 'passes': k, 'left_loop': left, 'ticks_prev_pass': ticks, 'pointer_block_f3d5d': ptr,
               'events': delivered, 'block_hashes': hashes, 'deltas': {a: hex(b) for a, b in d.items()}}, open(os.path.join(out, 'index.json'), 'w'))
    if left and os.environ.get('ENDKEY'):
        # ENDKEY=KBD_enter: the level was won (or lost) by the script: the results screen (raw frame + DAC at 150 / 300 frames, as capture_endgame.py),
        # the key, the next loop head dumped (next.*), HISC.DAT as the game wrote it. The loop-head breakpoint stays (the next level's head is a stop).
        hisc = os.path.join(z.ROOT, 'local/dosrun/Z/HISCORE/HISC.DAT')
        log = {'passes_until_left': k}
        for n in (150, 300):
            z.wait_frames(n if n == 150 else n // 2)
            z.req('POST', '/debug/pause')
            w, h, rgb = z.capture_frame()
            open(os.path.join(out, 'end_%d.rgb' % n), 'wb').write(rgb)
            open(os.path.join(out, 'end_%d.dac' % n), 'wb').write(z.read_dac())
            open(os.path.join(out, 'end_%d.png' % n), 'wb').write(z.frame_png())
            z.req('POST', '/debug/continue')
        sid2 = (z.req('GET', '/debug/status').get('stop') or {}).get('stop_id', 0)
        key = os.environ['ENDKEY']
        z.req('POST', '/input/sequence', {'events': [{'key': key, 'pressed': True, 'delay_ms': 0}, {'key': key, 'pressed': False, 'delay_ms': 150}]})
        r = None
        for _ in range(12):
            r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=5000' % sid2, timeout=20)
            if r.get('satisfied'):
                break
        log['next_head_reached'] = bool(r and r.get('satisfied'))
        if log['next_head_reached']:
            mem = z.mem(LO, HI - LO)
            open(os.path.join(out, 'next.mem'), 'wb').write(mem)
            w, h, rgb = z.capture_frame()
            open(os.path.join(out, 'next.rgb'), 'wb').write(rgb)
            open(os.path.join(out, 'next.dac'), 'wb').write(z.read_dac())
            log['next_level_byte_f3d63'] = z.mem(0xf3d63 + d['obj3'], 1)[0]
        if os.path.exists(hisc):
            open(os.path.join(out, 'HISC.DAT'), 'wb').write(open(hisc, 'rb').read())
        json.dump(log, open(os.path.join(out, 'end.json'), 'w'), indent=1)
        print(json.dumps(log))
        z.req('DELETE', '/debug/breakpoints')
        z.req('POST', '/debug/continue')
        return
    z.req('DELETE', '/debug/breakpoints')
    if left:
        z.req('POST', '/debug/continue')
        n = 0
        while n < endwait:
            z.wait_frames(250)
            n += 250
            open(os.path.join(out, 'end%05d.png' % n), 'wb').write(z.frame_png())
    print('done passes', k, 'left', left)


if __name__ == '__main__':
    main()
