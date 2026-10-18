#!/usr/bin/env python3
"""Trace DPMI INT 31h calls (memory allocation sequence = allocator environment input) from
program start until the level-1 main loop (scenes off, New Game). Output:
local/traces/dpmi.json. DOSBox must be freshly started (bridge_start)."""
import json, os, sys, threading
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

log = []
done = False
LOOP = 0x14741


def servicer(state):
    sid = 0
    pending = None
    while not done:
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=1000' % sid, timeout=10)
        if not r.get('satisfied'):
            continue
        sid = r['stop_id']
        g = r['registers']
        bp = r.get('breakpoint') or {}
        if bp.get('type') == 'interrupt' or (bp.get('int') == 0x31 and bp.get('type') != 'execute'):
            if r.get('protected_mode') and g['cs'] == 0x160:
                e = {'ax': g['eax'] & 0xffff, 'in': {k: g[k] for k in ('eax', 'ebx', 'ecx', 'edx', 'esi', 'edi')},
                     'eip': g['eip'], 'frame': None}
                log.append(e)
                # catch the result right after the 2-byte INT instruction
                z.req('POST', '/debug/breakpoints', {'type': 'execute', 'segment': 0x160, 'offset': g['eip'] + 2, 'once': True})
                pending = e
        elif bp.get('type') == 'execute':
            if state.get('loop') and g['eip'] == state['loop']:
                state['reached'] = True
            elif pending is not None and g['eip'] == pending['eip'] + 2:
                pending['out'] = {k: g[k] for k in ('eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'flags')}
                pending = None
        if not state.get('reached'):
            z.req('POST', '/debug/continue')


if __name__ == '__main__':
    state = {}
    z.req('POST', '/debug/pause')
    # only memory services: AH=05h (0500h-0503h linear blocks) and AH=01h (DOS memory)
    z.req('POST', '/debug/breakpoints', {'type': 'interrupt', 'int': 0x31, 'ah': 0x05})
    z.req('POST', '/debug/breakpoints', {'type': 'interrupt', 'int': 0x31, 'ah': 0x01})
    z.req('POST', '/debug/continue')
    t = threading.Thread(target=servicer, args=(state,), daemon=True)
    t.start()
    boot.boot_to_menu()
    d = z.locate()
    state['loop'] = z.live(LOOP, d)
    z.req('POST', '/debug/pause')
    z.bp_add(state['loop'])
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    import time
    for _ in range(600):
        if state.get('reached'):
            break
        time.sleep(0.2)
    done = True
    t.join(3)
    json.dump({'deltas': {k: hex(v) for k, v in d.items()}, 'calls': log}, open(os.path.join(z.ROOT, 'local/traces/dpmi.json'), 'w'), indent=1)
    allocs = [e for e in log if e['ax'] in (0x501, 0x502, 0x503, 0x100, 0x101)]
    for e in allocs:
        i, o = e['in'], e.get('out', {})
        if e['ax'] == 0x501:
            size = ((i['ebx'] & 0xffff) << 16) | (i['ecx'] & 0xffff)
            addr = ((o.get('ebx', 0) & 0xffff) << 16) | (o.get('ecx', 0) & 0xffff)
            print('alloc  size %8x -> %08x  handle %04x:%04x  at %x' % (size, addr, o.get('esi', 0) & 0xffff, o.get('edi', 0) & 0xffff, e['eip'] - d['obj1']))
        elif e['ax'] == 0x502:
            print('free   handle %04x:%04x at %x' % (i['esi'] & 0xffff, i['edi'] & 0xffff, e['eip'] - d['obj1']))
        else:
            print('dos %x bx=%x -> ax=%x at %x' % (e['ax'], i['ebx'] & 0xffff, o.get('eax', 0) & 0xffff, e['eip'] - d['obj1']))
    print('reached loop', state.get('reached'), 'int31 calls', len(log))
