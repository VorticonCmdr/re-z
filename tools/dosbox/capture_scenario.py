#!/usr/bin/env python3
"""Scripted input scenario in level 1 with deterministic input timing.

Mouse input is delivered while the emulator is paused at a main-loop head (static 0x14741):
the INT 33h driver runs the game's event callback (static 0x11ec3) when emulation resumes,
so every event is consumed at the start of a known pass. A breakpoint on the callback logs
each delivery (pass, AX/BX/CX/DX) to verify that.

Usage: capture_scenario.py NAME SCENARIO.json
SCENARIO: {"actions": {"200": [["move", sx, sy], ["press"]], "201": [["release"]], ...},
           "dumps": [200, 201, ...], "segment": [230]}
  keys: ["make", "KBD_f1"] / ["brk", "KBD_f1"] (DOSBox key names as zdos.key)
  sx, sy are 640x400 screen coordinates (driver = 4x in SVGA). Outputs under
  local/captures/scenarios/NAME/: tick<k>.mem (range 0x2ce000..0x860000 + low 0..0x10000 in
  low<k>.bin), seg_<k>/ (like capture_pass), events.json, index.json."""
import hashlib, json, os, struct, sys, zlib
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot
from capture_pass import call_sites, sparse_diff

LOOP = 0x14741
HANDLER = 0x11ec3
LO, HI = 0x2ce000, 0x860000


def wait_stop(since, timeout_ms=15000):
    for _ in range(8):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
        if r.get('satisfied'):
            return r
    return None


def main():
    name, spec_path = sys.argv[1], sys.argv[2]
    spec = json.load(open(spec_path))
    actions = {int(k): v for k, v in spec.get('actions', {}).items()}
    dumps = set(spec.get('dumps', []))
    segment = set(spec.get('segment', []))
    last = max(list(actions) + list(dumps) + list(segment))
    out = os.path.join(z.ROOT, 'local/captures/scenarios', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    loop_live = z.live(LOOP, d)
    handler_live = z.live(HANDLER, d)
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(loop_live)
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    events, index = [], {'deltas': {k: hex(v) for k, v in d.items()}, 'spec': spec, 'ticks': {}}
    handler_bp = z.bp_add(handler_live)
    sites = call_sites()
    k = 0
    passno, ticks70 = {}, {}
    fe96d = {}  # [0xfe96d] at every loop head = the ticks the previous pass took (swap_wait's elapsed count), for the oracle's --tickseq
    while True:
        assert stop['registers']['eip'] == loop_live
        fe96d[k] = z.mem(0xfe96d + d['obj3'], 1)[0]
        passno[k] = int.from_bytes(z.mem(0xf3f78 + d['obj3'], 2), 'little')  # the game's pass counter: a loop-head stop that delivers an event is hit twice (the driver callback runs before the head's first instruction), so stop index k != pass
        ticks70[k] = int.from_bytes(z.mem(0xf3f13 + d['obj3'], 2), 'little')
        if k in dumps:
            mem = z.mem(LO, HI - LO); low = z.mem(0, 0x10000)
            open(os.path.join(out, 'tick%d.mem' % k), 'wb').write(mem)
            open(os.path.join(out, 'low%d.bin' % k), 'wb').write(low)
            w, h, rgb = z.capture_frame()
            open(os.path.join(out, 'tick%d.rgb' % k), 'wb').write(rgb)
            open(os.path.join(out, 'tick%d.dac' % k), 'wb').write(z.read_dac())
            index['ticks'][k] = {'mem_sha256': hashlib.sha256(mem).hexdigest(), 'low_sha256': hashlib.sha256(low).hexdigest(),
                                 'rgb_sha256': hashlib.sha256(rgb).hexdigest(), 'registers': stop['registers']}
            print('dump', k)
        if k == last:
            break
        seg_ids = []
        if k in segment:
            sd = os.path.join(out, 'seg_%d' % k); os.makedirs(sd, exist_ok=True)
            prev = z.mem(LO, HI - LO)
            open(os.path.join(sd, 'start.bin'), 'wb').write(prev)
            seg_ids = [z.bp_add(z.live(a, d))['id'] for a in sites]
            segs = []
        for act in actions.get(k, []):
            if act[0] == 'move':
                z.mouse_to(act[1] * 4, act[2] * 4)
            elif act[0] in ('press', 'release'):
                btn = act[1] if len(act) > 1 else 'left'
                z.req('POST', '/input/sequence', {'events': [{'type': 'mouse_button', 'button': btn,
                                                             'pressed': act[0] == 'press', 'delay_ms': 0}]})
            elif act[0] in ('make', 'brk'):  # keyboard: ["make", "KBD_f1"] / ["brk", "KBD_f1"], delivered like the mouse events
                z.req('POST', '/input/sequence', {'events': [{'key': act[1], 'pressed': act[0] == 'make', 'delay_ms': 0}]})
            print('pass', k, 'action', act)
        # run the pass; service handler stops (and call-site stops when segmenting)
        while True:
            sid = stop['stop_id']; z.req('POST', '/debug/continue'); stop = wait_stop(sid)
            eip = stop['registers']['eip']
            if eip == handler_live:
                g = stop['registers']
                events.append({'pass': k, 'ax': g['eax'] & 0xffff, 'bx': g['ebx'] & 0xffff, 'cx': g['ecx'] & 0xffff,
                               'dx': g['edx'] & 0xffff, 'segments_so_far': len(segs) if k in segment else None})
                continue
            if k in segment and eip != loop_live:
                cur = z.mem(LO, HI - LO)
                runs = sparse_diff(prev, cur)
                blob = b''.join(struct.pack('<II', o, len(b)) + b for o, b in runs)
                open(os.path.join(sd, 'seg%d.diff' % len(segs)), 'wb').write(zlib.compress(blob, 6))
                segs.append({'seg': len(segs), 'stop_at': hex(eip - d['obj1']), 'regs': stop['registers'],
                             'changed_bytes': sum(len(b) for _, b in runs), 'sha256': hashlib.sha256(cur).hexdigest()})
                prev = cur
                continue
            if eip == loop_live:
                break
        if k in segment:
            cur = z.mem(LO, HI - LO)
            runs = sparse_diff(prev, cur)
            blob = b''.join(struct.pack('<II', o, len(b)) + b for o, b in runs)
            open(os.path.join(sd, 'seg%d.diff' % len(segs)), 'wb').write(zlib.compress(blob, 6))
            segs.append({'seg': len(segs), 'stop_at': hex(LOOP), 'regs': stop['registers'],
                         'changed_bytes': sum(len(b) for _, b in runs), 'sha256': hashlib.sha256(cur).hexdigest()})
            start = open(os.path.join(sd, 'start.bin'), 'rb').read()
            json.dump({'pass': k, 'deltas': index['deltas'], 'range': [hex(LO), hex(HI)],
                       'start_sha256': hashlib.sha256(start).hexdigest(), 'segments': segs},
                      open(os.path.join(sd, 'index.json'), 'w'), indent=1)
            for i in seg_ids:
                z.req('DELETE', '/debug/breakpoints', {'id': i})
            print('segmented pass', k, len(segs))
        k += 1
    json.dump(events, open(os.path.join(out, 'events.json'), 'w'), indent=1)
    index['fe96d'] = fe96d
    index['pass_counter_f3f78'] = passno
    index['ticks_f3f13'] = ticks70
    json.dump(index, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('events', events)


if __name__ == '__main__':
    main()
