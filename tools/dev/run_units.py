#!/usr/bin/env python3
"""EXPLORATORY: unit positions / states / hit points in the dumps of a run capture.
Usage: run_units.py NAME [k,k,...] [unit,unit,...]"""
import glob, os, re, struct, sys
R = os.path.join(os.path.dirname(__file__), '..', '..', 'local/captures/runs')
name = sys.argv[1]
sel = [int(x) for x in sys.argv[2].split(',')] if len(sys.argv) > 2 and sys.argv[2] else None
units = range(20) if len(sys.argv) < 4 else [int(x) for x in sys.argv[3].split(',')]
lo = 0x21f000
L = lambda a: a + 0x1fe000 - lo
ks = sorted(int(re.findall(r'dump(\d+)', f)[0]) for f in glob.glob(os.path.join(R, name, 'dump*.bin')))
if sel:
    ks = [k for k in ks if k in sel]
for k in ks:
    d = open(os.path.join(R, name, 'dump%d.bin' % k), 'rb').read()
    out = []
    for i in units:
        u = L(0x162e54 + i * 0xb8)
        x, y = struct.unpack('<HH', d[u + 0x2c:u + 0x30])
        st = struct.unpack('<I', d[u + 8:u + 12])[0]
        hp2 = struct.unpack('<H', d[st - lo + 8:st - lo + 10])[0] if lo < st < 0x860000 else -1
        out.append('%d:(%d,%d)s%x hp%d/%d g%d%s' % (i, x, y, d[u + 0x35], d[u + 0x3a], hp2, d[u + 0x95],
                                                   '' if d[u + 0x31] & 4 else ' DEAD'))
    print(k, 'pass', struct.unpack('<I', d[L(0xf3f78):L(0xf3f78) + 4])[0], ' | '.join(out))
