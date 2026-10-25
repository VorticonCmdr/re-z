#!/usr/bin/env python3
"""Dev aid: print the registers and the text screen of a crash fixture (emu.json / NAME.crash.json written by tools/oracle/emu_m2.py --exc).
Usage: crash_show.py FILE.json [--attr]"""
import json, sys
d = json.load(open(sys.argv[1]))
c = d['crash']
print({k: v for k, v in c.items() if k != 'text'})
if 'text' in c:
    t = bytes.fromhex(c['text'])
    for r in range(50):
        print('%2d |' % r + ''.join(chr(t[(r * 80 + i) * 2]) if 32 <= t[(r * 80 + i) * 2] < 127 else '.' for i in range(80)) + '|')
    if '--attr' in sys.argv:
        for r in range(50):
            print('%2d |' % r + ''.join('%x' % (t[(r * 80 + i) * 2 + 1] >> 4) for i in range(80)) + '|' + ''.join('%x' % (t[(r * 80 + i) * 2 + 1] & 15) for i in range(80)))
