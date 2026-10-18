#!/usr/bin/env python3
"""Routine-level capture: entry/exit state of calls to static code address FUNC in level 1.

Usage: capture_call.py NAME FUNC [--skip K] [--count N] [--after-loop P]
  Boots (scenes off, New Game), optionally runs P main-loop passes first, then captures the
  next N calls of FUNC (after skipping K): registers + memory 0x2ce000..0x480000 (obj3 data
  and heap, live layout) at entry and at return (debug/step_out).
Output: local/captures/calls/NAME/call<i>.{in,out}.bin + call<i>.json
DOSBox must be freshly started (bridge_start). Single owner of the session."""
import argparse, hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LOOP = 0x14741
LO, HI = 0x2ce000, 0x860000  # obj3 data .. end of the DPMI blocks (pool 0x40a000+0x441300, 0x84c000+0x9000)


def wait_stop(since, timeout_ms=15000):
    for _ in range(4):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
        if r.get('satisfied'):
            return r
    return None


def snap():
    regs = z.req('GET', '/cpu/state')
    return regs, z.mem(LO, HI - LO)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name'); ap.add_argument('func')
    ap.add_argument('--skip', type=int, default=0); ap.add_argument('--count', type=int, default=1)
    ap.add_argument('--after-loop', type=int, default=0)
    ap.add_argument('--until', default=None, help='segment mode: capture exit at this static address instead of the return')
    a = ap.parse_args()
    func = int(a.func, 16)
    out = os.path.join(z.ROOT, 'local/captures/calls', a.name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    if a.after_loop:
        z.bp_add(z.live(LOOP, d))
    else:
        z.bp_add(z.live(func, d))
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    if a.after_loop:
        for _ in range(a.after_loop - 1):
            sid = stop['stop_id']; z.req('POST', '/debug/continue'); stop = wait_stop(sid)
        z.req('DELETE', '/debug/breakpoints')
        z.bp_add(z.live(func, d))
        sid = stop['stop_id']; z.req('POST', '/debug/continue'); stop = wait_stop(sid)
    index = []
    hit = 0
    while stop and len(index) < a.count:
        if hit >= a.skip:
            i = len(index)
            regs_in, mem_in = snap()
            esp = regs_in['esp'] if 'esp' in regs_in else regs_in['registers']['esp']
            if a.until:
                ret = z.live(int(a.until, 16), d)
                bp = z.req('POST', '/debug/breakpoints', {'type': 'execute', 'segment': z.CODE_SEL, 'offset': ret})
            else:
                ret = int.from_bytes(z.mem(esp, 4), 'little')
                # run to the return address at the same stack depth (handles recursion)
                bp = z.req('POST', '/debug/breakpoints', {'type': 'execute', 'segment': z.CODE_SEL, 'offset': ret,
                                                           'condition': {'register': 'esp', 'op': 'eq', 'value': esp + 4}})
            sid2 = z.req('GET', '/debug/status')['stop']['stop_id']
            z.req('POST', '/debug/continue')
            st = wait_stop(sid2, 15000)
            if st and a.until is None:
                pass
            # the entry breakpoint may fire again before the exit (re-entry); skip such stops
            while st and st['registers']['eip'] != ret:
                sid2 = st['stop_id']; z.req('POST', '/debug/continue'); st = wait_stop(sid2, 15000)
            if not st:
                raise SystemExit('call did not return within timeout')
            z.req('DELETE', '/debug/breakpoints', {'id': bp['id']})
            regs_out, mem_out = snap()
            r = {'ret': hex(ret - d['obj1'])}
            open(os.path.join(out, 'call%d.in.bin' % i), 'wb').write(mem_in)
            open(os.path.join(out, 'call%d.out.bin' % i), 'wb').write(mem_out)
            meta = {'func': hex(func), 'hit': hit, 'deltas': {k: hex(v) for k, v in d.items()},
                    'regs_in': regs_in, 'regs_out': regs_out, 'step_out': r, 'range': [hex(LO), hex(HI)],
                    'in_sha256': hashlib.sha256(mem_in).hexdigest(), 'out_sha256': hashlib.sha256(mem_out).hexdigest()}
            json.dump(meta, open(os.path.join(out, 'call%d.json' % i), 'w'), indent=1)
            index.append(meta)
            print('captured call', i, 'hit', hit, 'eip_out', hex(st['registers']['eip'] - d['obj1']))
        hit += 1
        sid = z.req('GET', '/debug/status')['stop']['stop_id']
        z.req('POST', '/debug/continue')
        stop = wait_stop(sid) if len(index) < a.count else None
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('done', len(index))


if __name__ == '__main__':
    main()
