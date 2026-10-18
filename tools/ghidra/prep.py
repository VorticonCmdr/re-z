#!/usr/bin/env python3
"""Derive Ghidra seed inputs from local/le/ZED.flat + ZED.fixups.json (run after le_flatten.py)."""
import json, os, re
D = os.path.join(os.path.dirname(__file__), '..', '..', 'local', 'le')
fx = json.load(open(os.path.join(D, 'ZED.fixups.json')))
bases = {1: 0x10000, 2: 0xC0000, 3: 0xD0000}
codeptr = set()
with open(os.path.join(D, 'fix7.txt'), 'w') as out:
    for site, t, o, off in fx:
        if t == 7:
            tg = bases[o] + off
            out.write('%x %x\n' % (site, tg))
            if site >= 0xD0000 and o == 1:
                codeptr.add(tg)
open(os.path.join(D, 'codeptr_from_data.txt'), 'w').write('\n'.join('%x' % x for x in sorted(codeptr)))
img = open(os.path.join(D, 'ZED.flat'), 'rb').read()
names = []
for m in re.finditer(rb'\xeb([\x04-\x40])', img[:0xB0000]):
    n = m.group(1)[0]; st = m.start() + 2
    s = img[st:st + n - 1]
    if re.fullmatch(rb'[a-z_][A-Za-z0-9_]{2,}', s):
        names.append((m.start() + 0x10000, s.decode()))
json.dump(names, open(os.path.join(D, 'embedded_names.json'), 'w'))
print('fixups', len(fx), 'codeptrs', len(codeptr), 'embedded names', len(names))
