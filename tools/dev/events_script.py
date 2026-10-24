#!/usr/bin/env python3
"""Oracle script (emu_m2.py --script) from a capture_scenario.py run: the driver events of events.json, at the pass they
were delivered in (the game's counter [0xf3f78] at that stop, index.json 'pass_counter_f3f78'; the stop index differs
after a pointer move), relative to the start dump's pass (L1 = the dump's loop head).
Usage: events_script.py CAPTURE_DIR START_STOP [STOP_BEFORE]   (events from the start stop on, in delivery order)"""
import json, os, sys
d = sys.argv[1]
start = int(sys.argv[2])
until = int(sys.argv[3]) if len(sys.argv) > 3 else 1 << 30
idx = json.load(open(os.path.join(d, 'index.json')))
ev = json.load(open(os.path.join(d, 'events.json')))
p = {int(k): v for k, v in idx['pass_counter_f3f78'].items()}
p0 = p[start]
out = []
for e in ev:
    if start <= e['pass'] < until:
        out.append('L%d:mouse:%d,%d,%d,%d' % (p[e['pass']] - p0 + 1, e['ax'], e['bx'], e['cx'], e['dx']))
print(';'.join(out))
