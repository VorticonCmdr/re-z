#!/usr/bin/env python3
"""Run capture for trajectory replay: one DOSBox run of idle level 1 (Scenes Off, New Game, no
input after the menus) recorded so the port can replay it exactly:
  - start.bin: memory at the loop head of pass 0 (range LO..HI) of THIS run (different runs
    differ: the menu clicks land on different emulated frames, so the RNG state at the level
    start differs),
  - schedule.json: for every pass 0..N-1, at every executed main-loop call site (static
    address) and at the next loop head, [0xfe96a, 0xfe96d, acc2(, samples)] (70 Hz counter,
    elapsed count of swap_wait, Miles slot-2 accumulator, with SAMPLES=1 the status/position of
    playing HSAMPLEs): the tick schedule
    (ticks between steps) the port's env.timing replays,
  - dump<k>.bin at the loop heads of the checkpoint passes.
Breakpoint stops freeze emulated time, so recording does not change the run.

Usage: [WATCH=static,...] [ACTIONS=spec.json] capture_run.py NAME N [checkpoint ...]
  ACTIONS: {"<pass>": [["move", x, y], ["press"], ["release"], ["key", name, pressed], ...]} applied at that pass's
  loop head (screen pixels; as tools/dosbox/capture_scenario.py); every call of the mouse event
  callback 0x11ec3 is logged to events.json as {pass, ax, bx, cx, dx}.
  WATCH: extra execute breakpoints; every hit is logged as (pass, address, [0xfe96a], slot-2
  accumulator) in watch.json and does not count as a main-loop step.
Output: local/captures/runs/NAME/. Fresh DOSBox required (bridge_start)."""
import hashlib, json, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LOOP = 0x14741
HANDLER = 0x11ec3  # INT 33h event callback
LO, HI = 0x21f000, 0x860000
SKIP = {0x1b08c, 0x47546}
FE96A = 0xfe96a + 0x1fe000  # live
ACC2 = 0x342154  # live: Miles timer slot 2 accumulator (src/game/miles.js)
SAMPLES = os.environ.get('SAMPLES') == '1'


def wait_stop(since, timeout_ms=15000):
    for _ in range(8):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
        if r.get('satisfied'):
            return r
    return None


def call_sites():
    out = []
    for l in open(os.path.join(z.ROOT, 'local/le/zed.asm')):
        m = re.match(r'([0-9a-f]{8})  CALL (0x([0-9a-f]+)|.*)', l)
        if m:
            a = int(m.group(1), 16)
            tgt = int(m.group(3), 16) if m.group(3) else None
            if 0x14741 <= a < 0x17d93 and tgt not in SKIP:
                out.append(a)
    return out


def main():
    name, N = sys.argv[1], int(sys.argv[2])
    checkpoints = {int(x) for x in sys.argv[3:]}
    out = os.path.join(z.ROOT, 'local/captures/runs', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(z.live(LOOP, d))
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    start = z.mem(LO, HI - LO)
    open(os.path.join(out, 'start.bin'), 'wb').write(start)
    sites = call_sites()
    for a in sites:
        z.bp_add(z.live(a, d))
    watch = [int(x, 16) for x in os.environ.get('WATCH', '').split(',') if x]
    for a in watch:
        z.bp_add(z.live(a, d))
    hits = []
    actions = {}
    if os.environ.get('ACTIONS'):
        actions = {int(k): v for k, v in json.load(open(os.environ['ACTIONS'])).items()}
        z.bp_add(z.live(HANDLER, d))
    events = []

    def act(k):
        for a in actions.get(k, []):
            if a[0] == 'move':
                z.mouse_to(a[1] * 4, a[2] * 4)
            elif a[0] == 'key':  # raw make/break scan code
                z.req('POST', '/input/sequence', {'events': [{'key': a[1], 'pressed': a[2],
                                                             'delay_ms': 0}]})
            elif a[0] in ('press', 'release'):
                btn = a[1] if len(a) > 1 else 'left'
                z.req('POST', '/input/sequence', {'events': [{'type': 'mouse_button', 'button': btn,
                                                             'pressed': a[0] == 'press', 'delay_ms': 0}]})
            print('pass', k, 'action', a, flush=True)
    act(0)
    meta = {'passes': N, 'range': [hex(LO), hex(HI)], 'deltas': {k: hex(v) for k, v in d.items()},
            'start_sha256': hashlib.sha256(start).hexdigest(), 'checkpoints': {}, 'scenario':
            'idle level 1, Scenes Off, New Game, no input'}
    schedule = []
    p = 0
    cur = []
    while p < N:
        sid = stop['stop_id']
        z.req('POST', '/debug/continue')
        stop = wait_stop(sid)
        if not stop:
            raise SystemExit('no stop')
        eip = stop['registers']['eip'] - d['obj1']
        t4 = z.mem(FE96A, 4)  # [0xfe96a] ticks, [0xfe96d] elapsed count of the last swap_wait
        acc = int.from_bytes(z.mem(ACC2, 4), 'little')  # Miles timer slot 2 (70 Hz) accumulator
        if actions and eip == HANDLER:  # INT 33h event: AX mask, BX buttons, CX/DX position
            r = stop['registers']
            events.append({'pass': p, **{k[1:]: r[k] & 0xffff for k in ('eax', 'ebx', 'ecx', 'edx')}})
            continue
        if eip in watch and eip not in sites and eip != LOOP:
            # (pass, address, 70 Hz counter, slot-2 accumulator): places ticks inside a step
            hits.append([p, hex(eip), t4[0], acc])
            continue
        tick = [t4[0], t4[3], acc]
        if SAMPLES:  # HSAMPLE status / play position of the 16 records (sample playback model)
            hs = z.mem(0x84c038, 16 * 0x894)
            tick.append([[hs[i * 0x894 + 4], int.from_bytes(hs[i * 0x894 + 0x18:i * 0x894 + 0x1c], 'little')]
                         for i in range(16) if hs[i * 0x894 + 4] not in (0, 1)])
        if eip == LOOP and not cur:
            # the loop head again after a mouse interrupt taken right at it (input injected
            # while paused there): the same pass
            continue
        if eip == LOOP:
            cur.append([hex(LOOP), tick])
            schedule.append(cur)
            cur = []
            p += 1
            act(p)
            if p in checkpoints:
                blob = z.mem(LO, HI - LO)
                open(os.path.join(out, 'dump%d.bin' % p), 'wb').write(blob)
                meta['checkpoints'][p] = hashlib.sha256(blob).hexdigest()
            if p % 10 == 0:
                print('pass', p, flush=True)
        else:
            cur.append([hex(eip), tick])
    json.dump(schedule, open(os.path.join(out, 'schedule.json'), 'w'))
    json.dump(hits, open(os.path.join(out, 'watch.json'), 'w'))
    json.dump(events, open(os.path.join(out, 'events.json'), 'w'), indent=1)
    json.dump(meta, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('done', N)


if __name__ == '__main__':
    main()
