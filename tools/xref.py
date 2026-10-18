#!/usr/bin/env python3
"""List every absolute reference to a static address using the LE fixup table
(complete for absolute references, unlike Ghidra's inferred xrefs).
Usage: xref.py ADDR [ADDR...]   (hex, static LE addresses; prefix '~' to match a range ADDR..ADDR+0x100)"""
import bisect, json, re, sys, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
fx = json.load(open(os.path.join(ROOT, 'local/le/ZED.fixups.json')))
bases = {1: 0x10000, 2: 0xC0000, 3: 0xD0000}
funcs = []
cur = "?"
for l in open(os.path.join(ROOT, 'local/le/zed.asm')):
    if l.startswith(';---- '):
        cur = l[6:-6]
    else:
        m = re.match(r'([0-9a-f]{8})  ', l)
        if m and (not funcs or funcs[-1][1] != cur):
            funcs.append((int(m.group(1), 16), cur))
starts = [f[0] for f in funcs]
names = {}
try:
    for n, a in json.load(open(os.path.join(ROOT, 'local/le/named_functions.json'))).items():
        names[a] = n
except FileNotFoundError:
    pass

def owner(site):
    i = bisect.bisect_right(starts, site) - 1
    if i < 0: return '?'
    a, n = funcs[i]
    return names.get(a, n)

for arg in sys.argv[1:]:
    rng = arg.startswith('~')
    a = int(arg.lstrip('~'), 16)
    hits = [(s, bases[o] + off) for s, t, o, off in fx if t in (7, 6) and
            ((a <= bases[o] + off < a + 0x100) if rng else bases[o] + off == a)]
    print('%x: %d refs' % (a, len(hits)))
    for s, tg in sorted(set(hits)):
        print('   site %06x -> %06x  in %s' % (s, tg, owner(s) if s < 0xc0000 else 'DATA'))
