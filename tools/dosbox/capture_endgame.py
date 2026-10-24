#!/usr/bin/env python3
"""Real DOSBox level end on level 1 (docs/evidence/levels.md "Win and lose"): from the first main-loop head a poke (as the oracle's
endgame scenarios, tests/unit/endgame.test.js: WIN1 = '162e80=1f0:2,162e82=c0:2' puts unit 0 on fort 2's cell) starts the end
sequence; the loop is followed pass by pass until the game leaves it (the results screen / the mission report), the screen is
captured there (raw 640x400 RGB + 6-bit DAC at several times: the results screen counts up), a key (Enter for the results, R for
the mission report) is sent and the next loop head (level 2, or level 1 again) is dumped like a scenario tick.
Usage: capture_endgame.py NAME POKES KEY      POKES = 'addr=value[:bytes],...' (static addresses, hex, little endian), KEY = KBD_enter | KBD_r
Output: local/captures/endgame/NAME/: head0.* (first head), pass<k>.rgb every 20 passes' shots optional, end_<n>.rgb/.dac/.png,
next.mem/.rgb/.dac (the next loop head), index.json (passes, ticks per pass, hiscore file hashes before and after).
Fresh DOSBox required (bridge_start); the game runs from the working copy local/dosrun (boot.py re-copies game/Z every time)."""
import hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot
from capture_scenario import wait_stop, LOOP, LO, HI


def sha(p):
    return hashlib.sha256(open(p, 'rb').read()).hexdigest() if os.path.exists(p) else None


def main():
    name, pokes, key = sys.argv[1], sys.argv[2], sys.argv[3]
    out = os.path.join(z.ROOT, 'local/captures/endgame', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    hisc = os.path.join(z.ROOT, 'local/dosrun/Z/HISCORE/HISC.DAT')
    log = {'pokes': pokes, 'key': key, 'hisc_before': sha(hisc)}
    loop_live = z.live(LOOP, d)
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(loop_live)
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)

    def dump(tag):
        mem = z.mem(LO, HI - LO)
        open(os.path.join(out, tag + '.mem'), 'wb').write(mem)
        w, h, rgb = z.capture_frame()
        open(os.path.join(out, tag + '.rgb'), 'wb').write(rgb)
        open(os.path.join(out, tag + '.dac'), 'wb').write(z.read_dac())
        return hashlib.sha256(mem).hexdigest()

    log['head0_sha256'] = dump('head0')
    for p in pokes.split(','):
        a, v = p.split('=')
        size = 1
        if ':' in v:
            v, size = v.split(':')
            size = int(size)
        z.write(z.live(int(a, 16), d), int(v, 16).to_bytes(size, 'little'))
    ticks, passes = [], 0
    while True:
        sid = stop['stop_id']
        z.req('POST', '/debug/continue')
        stop = None
        for _ in range(2):
            r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=5000' % sid, timeout=20)
            if r.get('satisfied'):
                stop = r
                break
        if stop is None:
            break
        passes += 1
        ticks.append(z.mem(0xfe96d + d['obj3'], 1)[0])
        if passes > 3000:
            break
    log['passes_until_left'] = passes
    log['ticks_per_pass'] = ticks
    print('loop left after', passes, 'passes', flush=True)
    # the game runs on without stops (the loop head breakpoint stays: it is hit again by the next level)
    for n in (150, 300):
        z.wait_frames(n if n == 150 else n // 2)
        z.req('POST', '/debug/pause')
        w, h, rgb = z.capture_frame()
        open(os.path.join(out, 'end_%d.rgb' % n), 'wb').write(rgb)
        open(os.path.join(out, 'end_%d.dac' % n), 'wb').write(z.read_dac())
        open(os.path.join(out, 'end_%d.png' % n), 'wb').write(z.frame_png())
        log['end_%d' % n] = hashlib.sha256(rgb).hexdigest()
        z.req('POST', '/debug/continue')
    log['hisc_at_results'] = sha(hisc)
    # the latest stop id (the shots above paused the game: those pauses are stops too); the next level's first head has a later id
    sid2 = (z.req('GET', '/debug/status').get('stop') or {}).get('stop_id', sid)
    z.req('POST', '/input/sequence', {'events': [{'key': key, 'pressed': True, 'delay_ms': 0}, {'key': key, 'pressed': False, 'delay_ms': 150}]})
    r = None
    for _ in range(12):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=5000' % sid2, timeout=20)
        if r.get('satisfied'):
            break
    log['next_head_reached'] = bool(r and r.get('satisfied'))  # (the emulator is stopped at the head: no frame wait here)
    if log['next_head_reached']:
        log['next_sha256'] = dump('next')
        log['next_level_byte_f3d63'] = z.mem(0xf3d63 + d['obj3'], 1)[0]
    else:
        z.req('POST', '/debug/pause')
        w, h, rgb = z.capture_frame()
        open(os.path.join(out, 'after_key.rgb'), 'wb').write(rgb)
        open(os.path.join(out, 'after_key.png'), 'wb').write(z.frame_png())
        open(os.path.join(out, 'after_key.dac'), 'wb').write(z.read_dac())
    log['hisc_after'] = sha(hisc)
    if os.path.exists(hisc):
        open(os.path.join(out, 'HISC.DAT'), 'wb').write(open(hisc, 'rb').read())
    json.dump(log, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print(json.dumps({k: v for k, v in log.items() if k != 'ticks_per_pass'}, indent=1))


if __name__ == '__main__':
    main()
