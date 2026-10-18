#!/usr/bin/env python3
"""Per-unit update capture: in main-loop pass P of a scenario (default: idle level 1), dump
the capture range at each FUN_0005f92f entry (unit update), at the sprite-list tail entry
0x7b8cc, and at the return to do_robots. Lets the unit logic (entry->tail) and the sprite
producer (tail->return) be checked per unit.

Usage: capture_units.py NAME PASS [SCENARIO.json]
Output: local/captures/units/NAME/u<i>.{in,mid,out}.bin + index.json (unit address, regs)."""
import hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LOOP, UPD, TAIL = 0x14741, 0x5f92f, 0x7b8cc
LO, HI = 0x2ce000, 0x860000


def wait_stop(since, timeout_ms=15000):
    for _ in range(8):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
        if r.get('satisfied'):
            return r
    return None


def cont(stop):
    sid = stop['stop_id']; z.req('POST', '/debug/continue'); return wait_stop(sid)


def main():
    name, P = sys.argv[1], int(sys.argv[2])
    actions = {}
    if len(sys.argv) > 3:
        actions = {int(k): v for k, v in json.load(open(sys.argv[3])).get('actions', {}).items()}
    out = os.path.join(z.ROOT, 'local/captures/units', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    L = lambda a: z.live(a, d)
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    loop_bp = z.bp_add(L(LOOP))
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    for k in range(P):
        for act in actions.get(k, []):
            if act[0] == 'move':
                z.mouse_to(act[1] * 4, act[2] * 4)
            else:
                z.req('POST', '/input/sequence', {'events': [{'type': 'mouse_button', 'button': act[1] if len(act) > 1 else 'left',
                                                             'pressed': act[0] == 'press', 'delay_ms': 0}]})
        stop = cont(stop)
    for act in actions.get(P, []):
        if act[0] == 'move':
            z.mouse_to(act[1] * 4, act[2] * 4)
        else:
            z.req('POST', '/input/sequence', {'events': [{'type': 'mouse_button', 'button': act[1] if len(act) > 1 else 'left',
                                                         'pressed': act[0] == 'press', 'delay_ms': 0}]})
    upd = z.bp_add(L(UPD)); tail = z.bp_add(L(TAIL))
    index = {'pass': P, 'deltas': {k: hex(v) for k, v in d.items()}, 'range': [hex(LO), hex(HI)], 'units': []}
    i = 0
    ret_bp = None
    cur = None
    while True:
        stop = cont(stop)
        eip = stop['registers']['eip']
        if eip == L(LOOP):
            break
        if eip == L(UPD):
            esp = stop['registers']['esp']
            ret = int.from_bytes(z.mem(esp, 4), 'little')
            mem = z.mem(LO, HI - LO)
            cur = {'i': i, 'ebp': stop['registers']['ebp'], 'regs_in': stop['registers'], 'ret': ret,
                   'in_sha256': hashlib.sha256(mem).hexdigest()}
            open(os.path.join(out, 'u%d.in.bin' % i), 'wb').write(mem)
            ret_bp = z.req('POST', '/debug/breakpoints', {'type': 'execute', 'segment': z.CODE_SEL, 'offset': ret,
                                                           'condition': {'register': 'esp', 'op': 'eq', 'value': esp + 4}})
        elif eip == L(TAIL) and cur is not None:
            mem = z.mem(LO, HI - LO)
            open(os.path.join(out, 'u%d.mid.bin' % i), 'wb').write(mem)
            cur['mid_sha256'] = hashlib.sha256(mem).hexdigest(); cur['regs_mid'] = stop['registers']
        elif cur is not None and eip == cur['ret']:
            mem = z.mem(LO, HI - LO)
            open(os.path.join(out, 'u%d.out.bin' % i), 'wb').write(mem)
            cur['out_sha256'] = hashlib.sha256(mem).hexdigest(); cur['regs_out'] = stop['registers']
            z.req('DELETE', '/debug/breakpoints', {'id': ret_bp['id']})
            index['units'].append(cur)
            print('unit', i, hex(cur['ebp']), 'mid' if 'mid_sha256' in cur else 'no-tail')
            cur = None
            i += 1
    json.dump(index, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('units', i)


if __name__ == '__main__':
    main()
