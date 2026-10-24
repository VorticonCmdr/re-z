#!/usr/bin/env python3
"""Print the --tickseq argument for tools/oracle/emu_m2.py from a real capture's index.json
(tools/dosbox/capture_scenario.py: 'fe96d' = [0xfe96d] at every loop head; capture_game.py: 'ticks_prev_pass').
Usage: tickseq.py INDEX.json START_PASS N   -> the ticks of passes START .. START+N-1 (the value at the next head)."""
import json, sys
idx = json.load(open(sys.argv[1]))
t = idx.get('fe96d') or idx['ticks_prev_pass']
start, n = int(sys.argv[2]), int(sys.argv[3])
print(','.join(str(t[str(start + i + 1)]) for i in range(n)))
