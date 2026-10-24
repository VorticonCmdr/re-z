#!/usr/bin/env python3
"""Probe: Ctrl+Q delivered at a loop head of a live level-1 session (the emulator is stopped at the head breakpoint).
Usage: try_ctrlq.py MODE   MODE = one (both makes in one request) | split (ctrl make, one pass, then q make) | shift"""
import sys, time
sys.path.insert(0, __file__.rsplit('/', 1)[0])
import zdos as z

mode = sys.argv[1]
d = z.locate()
head = lambda: int.from_bytes(z.mem(0xf3f78 + d['obj3'], 2), 'little')
st = z.req('GET', '/debug/status')['stop']
sid = st['stop_id']
print('at head pass', head(), 'stop', sid)


def cont_and_wait(timeout_ms=4000):
    global sid
    z.req('POST', '/debug/continue')
    r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (sid, timeout_ms), timeout=timeout_ms / 1000 + 10)
    if r.get('satisfied'):
        sid = r['stop_id']
        return True
    return False


ev = lambda k, p: {'key': k, 'pressed': p, 'delay_ms': 0}
if mode == 'one':
    z.req('POST', '/input/sequence', {'events': [ev('KBD_leftctrl', True), ev('KBD_q', True)]})
elif mode == 'split':
    z.req('POST', '/input/sequence', {'events': [ev('KBD_leftctrl', True)]})
    print('next head', cont_and_wait(), head())
    z.req('POST', '/input/sequence', {'events': [ev('KBD_q', True)]})
reached = cont_and_wait()
print('head reached again:', reached, 'pass', head() if reached else None, '(False = a dialog is up)')
if not reached:
    z.req('POST', '/debug/pause')
    open(z.ROOT + '/local/captures/dosbox/ctrlq_%s.png' % mode, 'wb').write(z.frame_png())
    z.req('POST', '/debug/continue')
