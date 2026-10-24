#!/usr/bin/env python3
"""Writes the capture_scenario.py spec of the verify-phase mix run (real DOSBox vs the oracle): F1..F5 at passes 101..112,
then docs/evidence/scenarios/combat.json's actions (select unit 0's squad, radar scroll, a move order at the enemy squad), dumps
at the loop heads listed. Usage: mk_v3.py OUT.json"""
import json, sys
c = json.load(open('docs/evidence/scenarios/combat.json'))
acts = {int(k): v for k, v in c['actions'].items()}
keys = [(101, 'make', 'KBD_f1'), (102, 'brk', 'KBD_f1'), (103, 'make', 'KBD_f1'), (104, 'brk', 'KBD_f1'), (105, 'make', 'KBD_f3'), (106, 'brk', 'KBD_f3'),
        (107, 'make', 'KBD_f5'), (108, 'brk', 'KBD_f5'), (109, 'make', 'KBD_f2'), (110, 'brk', 'KBD_f2'), (111, 'make', 'KBD_f4'), (112, 'brk', 'KBD_f4')]
for p, a, k in keys:
    acts.setdefault(p, []).append([a, k])
spec = {'description': 'mix: F1..F5 at passes 101..112 (make at p, break at p + 1), then combat.json actions; dumps at loop heads',
        'actions': {str(k): v for k, v in sorted(acts.items())},
        'dumps': list(range(100, 115)) + [196, 230, 300, 400, 500, 600, 700, 800, 880], 'segment': []}
json.dump(spec, open(sys.argv[1], 'w'))
print(sorted(acts))
