#!/usr/bin/env python3
"""Dev aid: show source lines around FILE:LINE (relative to src/game unless a path). Usage: ctx.py FILE:LINE[:BEFORE[:AFTER]] ..."""
import sys, os
for spec in sys.argv[1:]:
    parts = spec.split(':')
    f, ln = parts[0], int(parts[1])
    b = int(parts[2]) if len(parts) > 2 else 8
    a = int(parts[3]) if len(parts) > 3 else 2
    p = f if os.path.exists(f) else os.path.join('src/game', f)
    L = open(p).read().split('\n')
    print('== %s:%d' % (f, ln))
    for i in range(max(0, ln - 1 - b), min(len(L), ln + a)):
        print('%5d %s' % (i + 1, L[i][:190]))
