#!/usr/bin/env python3
"""Group the bytes an oracle run changed (emu out != capture in) by the function that last
wrote them (needs emu_call.py --attr). Usage: attr.py CAP PREFIX
Per function: changed bytes, how many of them still differ from the capture exit, ranges.
Writer PC 0 = written by the emulated DOS (file reads)."""
import sys, os, re, bisect, json
import numpy as np
DR = os.environ.get('Z_DATA_ROOT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
cap, prefix = sys.argv[1], sys.argv[2]
lo = 0x2ce000
inp = np.frombuffer(open(f'{DR}/local/captures/calls/{cap}/call0.in.bin', 'rb').read(), dtype=np.uint8)
exp = np.frombuffer(open(f'{DR}/local/captures/calls/{cap}/call0.out.bin', 'rb').read(), dtype=np.uint8)
emu = np.frombuffer(open(prefix + '.emu.bin', 'rb').read(), dtype=np.uint8)
attr = np.load(prefix + '.attr.npy')
fst = []
pending = False
for l in open(f'{DR}/local/le/zed.asm'):
    if l.startswith(';---- '):
        pending = True; continue
    if pending:
        m = re.match(r'([0-9a-f]{8})  ', l)
        if m: fst.append(int(m.group(1), 16)); pending = False
fst.sort()
names = {v: k for k, v in json.load(open(f'{DR}/local/le/named_functions.json')).items()} if os.path.exists(f'{DR}/local/le/named_functions.json') else {}
def fn(pc):
    st = pc - 0x20F000 if 0x21f000 <= pc < 0x2ce000 else pc
    i = bisect.bisect_right(fst, st) - 1
    return fst[i] if i >= 0 else 0, st
changed = np.nonzero(emu != inp)[0]
groups = {}
for a in changed:
    f, st = fn(int(attr[a]))
    groups.setdefault(f, []).append(a)
def ranges(idx):
    out = []; s = p = None
    for a in idx:
        if s is None: s = p = a
        elif a <= p + 8: p = a
        else: out.append((s, p)); s = p = a
    if s is not None: out.append((s, p))
    return out
for f, idx in sorted(groups.items(), key=lambda kv: -len(kv[1])):
    rs = ranges(idx)
    miss = int(np.sum(emu[idx] != exp[idx]))
    rtxt = ' '.join('%x-%x' % (s + lo - 0x1fe000, e + lo - 0x1fe000) for s, e in rs[:12]) + (' ...(%d)' % len(rs) if len(rs) > 12 else '')
    print('%06x %-14s %8d bytes  vs-capture-miss %6d  %s' % (f, names.get(f, ''), len(idx), miss, rtxt))
