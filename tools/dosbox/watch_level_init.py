#!/usr/bin/env python3
"""Boot to menu, arm memory write watchpoints at the given static data addresses, start
level 1 (scenes off) and log every stop (EIP static, registers) until the main loop head.
Usage: watch_level_init.py [x:]ADDR ...   (hex static addresses; x: = execute bp, else 1-byte write watch)"""
import json, os, struct, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LOOP = 0x14741


def main(addrs):
    boot.boot_to_menu()
    d = z.locate()
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    for a in addrs:
        if a.startswith('x:'):
            z.bp_add(z.live(int(a[2:], 16), d))
        else:
            z.req('POST', '/debug/breakpoints', {'type': 'memory', 'segment': 0, 'offset': z.live(int(a, 16), d), 'trigger': 'write'})
    z.bp_add(z.live(LOOP, d))
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    log = []
    for _ in range(200):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=15000' % sid, timeout=30)
        if not r.get('satisfied'):
            r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=15000' % sid, timeout=30)
            if not r.get('satisfied'):
                break
        sid = r['stop_id']
        g = r['registers']
        eip = g['eip'] - d['obj1']
        bt = z.req('GET', '/debug/backtrace')
        frames = [f.get('return_address', f.get('address')) for f in bt.get('frames', [])][:8]
        e = {'eip': hex(eip), 'regs': {k: hex(v) for k, v in g.items()}, 'bt': [hex(x - d['obj1']) if isinstance(x, int) else x for x in frames]}
        log.append(e)
        e['stack'] = [hex(v - d['obj1']) for v in struct.unpack('<16I', z.mem(g['esp'], 64)) if 0x10000 <= v - d['obj1'] < 0xc0000]
        print(e['eip'], 'eax', e['regs']['eax'], 'ebx', e['regs']['ebx'], 'stack', e['stack'][:6])
        if eip == LOOP:
            break
        z.req('POST', '/debug/continue')
    json.dump(log, open(os.path.join(z.ROOT, 'local/traces/watch_level_init.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')


if __name__ == '__main__':
    main(sys.argv[1:])
