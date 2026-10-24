#!/usr/bin/env python3
"""Dev: compare the index.json of two capture_game.py runs (events delivered, ticks, pointer shape words).
Usage: idx_cmp.py RUN_A RUN_B"""
import json, sys
a = json.load(open('local/captures/game/%s/index.json' % sys.argv[1]))
b = json.load(open('local/captures/game/%s/index.json' % sys.argv[2]))
print('scripts', a['script'], b['script'], 'passes', a['passes'], b['passes'])
n = min(a['passes'], b['passes'])
ea = [e for e in a['events'] if e[0] <= n]
eb = [e for e in b['events'] if e[0] <= n]
print('events equal up to pass', n, ea == eb, len(ea), len(eb))
if ea != eb:
    for x, y in zip(ea, eb):
        if x != y:
            print('first differing event', x, y)
            break
ta, tb = a['ticks_prev_pass'], b['ticks_prev_pass']
print('tick words differ at', [k for k in tb if k in ta and ta[k] != tb[k]][:10])
pa, pb = a['pointer_block_f3d5d'], b['pointer_block_f3d5d']
d = [int(k) for k in pb if k in pa and pa[k] != pb[k]]
print('pointer blocks differ at', sorted(d)[:10], len(d))
