#!/usr/bin/env python3
"""Dev aid: one line per crash fixture / probe (emu.json written by tools/oracle/emu_m2.py --exc): kind, vector, code, fault EIP, EIP word, registers at the fault.
Usage: crash_sum.py FILE.json..."""
import json, sys
for f in sys.argv[1:]:
    try:
        c = json.load(open(f))['crash']
    except Exception as e:
        print(f, 'no crash info', e)
        continue
    r = c.get('regs') or c.get('fault_regs') or {}
    print(f.split('/')[-1], c.get('kind'), 'vec', c.get('vector'), 'code', c.get('code'), 'eip', c.get('eip'), 'word', c.get('eip_word'), ' '.join('%s=%s' % (k, v[2:]) for k, v in r.items()), 'reached' if 'text' in c else 'NO SCREEN')
