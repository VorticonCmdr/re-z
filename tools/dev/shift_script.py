#!/usr/bin/env python3
"""Re-base an oracle script (L<k>:... events, k = 1 the first loop head) on a later start pass: the events at
passes >= START (L >= START + 1) with k' = k - START (so the dump of pass START is L1).
Usage: shift_script.py SCRIPTFILE START"""
import sys
start = int(sys.argv[2])
out = []
for e in open(sys.argv[1]).read().strip().split(';'):
    if not e:
        continue
    w, rest = e.split(':', 1)
    k = int(w[1:])
    if k >= start + 1:
        out.append('L%d:%s' % (k - start, rest))
print(';'.join(out))
