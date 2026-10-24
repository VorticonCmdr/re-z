#!/usr/bin/env python3
"""Ticks per pass of a real capture_game.py run (index.json 'ticks_prev_pass': [0xfe96d] at each loop head = the previous pass's ticks).
Usage: tick_stats.py INDEX.json   -> histogram, the passes that took other than 4 ticks, the total"""
import collections, json, sys
i = json.load(open(sys.argv[1]))
t = {int(k): v for k, v in i['ticks_prev_pass'].items()}
print('histogram', sorted(collections.Counter(t.values()).items()))
print('passes != 4 ticks (pass: ticks of the pass before it):', [(k, v) for k, v in sorted(t.items()) if v != 4][:80])
print('total', sum(t.values()), 'ticks in', len(t), 'passes')
