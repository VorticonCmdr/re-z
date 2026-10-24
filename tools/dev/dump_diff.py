#!/usr/bin/env python3
"""Dev: byte differences between two capture dumps (0x2ce000..), grouped in runs, as static obj3 addresses (runtime - 0x1fe000).
Usage: dump_diff.py A.mem B.mem [maxruns]"""
import sys
a = open(sys.argv[1], 'rb').read()
b = open(sys.argv[2], 'rb').read()
runs = []
for i in range(min(len(a), len(b))):
    if a[i] != b[i]:
        x = 0x2ce000 + i - 0x1fe000
        if runs and x - runs[-1][1] <= 8:
            runs[-1][1] = x
        else:
            runs.append([x, x])
print('differing bytes', sum(r[1] - r[0] + 1 for r in runs), 'runs', len(runs))
for s, e in runs[:int(sys.argv[3]) if len(sys.argv) > 3 else 60]:
    o = s + 0x1fe000 - 0x2ce000
    print(hex(s), '+%d' % (e - s + 1), a[o:o + 6].hex(), b[o:o + 6].hex())
