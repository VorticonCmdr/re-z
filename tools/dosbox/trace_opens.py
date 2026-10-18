#!/usr/bin/env python3
"""Boot the original to level 1 while logging every DOS file open (INT 21h AH=3Dh) and
seek/read sizes. Output: local/traces/opens.json. DOSBox must be freshly started."""
import json, os, sys, threading, time
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

log = []
stop = False


def cstr(addr):
    b = z.mem(addr, 80)
    return b.split(b'\0')[0].decode('latin1')


def servicer():
    sid = z.req('GET', '/debug/status')['stop'].get('stop_id', 0) if z.req('GET', '/debug/status').get('stop') else 0
    while not stop:
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=2000' % sid, timeout=10)
        if not r.get('satisfied'):
            continue
        sid = r['stop_id']
        g = r['registers']
        if r.get('reason') == 'breakpoint':
            if r.get('protected_mode'):
                name = cstr(g['edx'])
            else:
                name = cstr((g['ds'] << 4) + (g['edx'] & 0xffff))
            log.append({'frame': z.status().get('frame'), 'pm': r.get('protected_mode'), 'eip': g['eip'],
                        'cs': g['cs'], 'name': name, 'esp': g['esp']})
        z.req('POST', '/debug/continue')


if __name__ == '__main__':
    z.req('POST', '/debug/pause')
    z.req('POST', '/debug/breakpoints', {'type': 'interrupt', 'int': 0x21, 'ah': 0x3d})
    z.req('POST', '/debug/continue')
    t = threading.Thread(target=servicer, daemon=True)
    t.start()
    boot.boot_to_menu()
    log.append({'marker': 'menu'})
    boot.menu_to_level1()
    stop = True
    t.join(5)
    os.makedirs(os.path.join(z.ROOT, 'local/traces'), exist_ok=True)
    json.dump(log, open(os.path.join(z.ROOT, 'local/traces/opens.json'), 'w'), indent=1)
    for e in log:
        print(e.get('marker') or '%6s %s %08x %s' % (e['frame'], 'PM' if e['pm'] else 'RM', e['eip'], e['name']))
