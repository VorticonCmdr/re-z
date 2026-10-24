#!/usr/bin/env python3
"""Dev: two real runs of one script hashed per pass (capture_game.py with DETHASH=from,to): which 64 KB blocks of the dump range differ first.
Usage: det_cmp.py RUN_A RUN_B"""
import json, sys
a = json.load(open('local/captures/game/%s/index.json' % sys.argv[1]))
b = json.load(open('local/captures/game/%s/index.json' % sys.argv[2]))
ha, hb = a['block_hashes'], b['block_hashes']
n = len(ha['0'])
cnt = [0] * n
for k in range(200):
    for i in range(n):
        if ha[str(k)][i] != hb[str(k)][i]:
            cnt[i] += 1
noise = {i for i in range(n) if cnt[i] > 0}
print('baseline noisy blocks (first 200 passes):', [hex(0x2ce000 + 0x10000 * i) for i in sorted(noise)])
first = {}
for k in sorted(map(int, ha)):
    if str(k) not in hb:
        break
    for i in range(n):
        if i not in noise and ha[str(k)][i] != hb[str(k)][i] and i not in first:
            first[i] = k
print({hex(0x2ce000 + 0x10000 * i): k for i, k in sorted(first.items(), key=lambda x: x[1])})
