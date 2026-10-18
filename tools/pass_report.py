#!/usr/bin/env python3
"""Report state changes per segment of a pass capture (excluding stack and marker writes).
Usage: pass_report.py NAME [--seg N]"""
import json, os, struct, sys, zlib
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
name = sys.argv[1]
only = int(sys.argv[sys.argv.index('--seg') + 1]) if '--seg' in sys.argv else None
d = name if os.path.isdir(name) else os.path.join(ROOT, 'local/captures/passes', name)
idx = json.load(open(os.path.join(d, 'index.json')))
calls = {c['site']: c for c in json.load(open(os.path.join(ROOT, 'local/le/mainloop_calls.json')))}
LO = int(idx['range'][0], 16)
D3 = 0x1fe000
MARK = {0x11d530 + i for i in range(4)} | {0x10cbe9 + i for i in range(4)}
STACK = (0x3f0000, 0x401630)
prev = 'loop head'
for s in idx['segments']:
    blob = zlib.decompress(open(os.path.join(d, 'seg%d.diff' % s['seg']), 'rb').read())
    runs = []
    o = 0
    while o < len(blob):
        off, ln = struct.unpack_from('<II', blob, o)
        runs.append((off, blob[o + 8:o + 8 + ln])); o += 8 + ln
    a = int(s['stop_at'], 16)
    c = calls.get(a)
    label = ('%x %s' % (a, c['name'] or ('->%x' % c['fn'] if c.get('fn') else 'ptr %x' % (c.get('ptr') or 0)))) if c else s['stop_at']
    keep = []
    for off, b in runs:
        live = LO + off
        if STACK[0] <= live < STACK[1]:
            continue
        st = live - D3
        if all((st + i) in MARK for i in range(len(b))):
            continue
        keep.append((st, b))
    if keep and (only is None or only == s['seg']):
        print('[%d] %s .. %s' % (s['seg'], prev, label))
        for st, b in keep[:40]:
            print('    %06x %s' % (st, b[:24].hex()))
        if len(keep) > 40:
            print('    ... %d more runs' % (len(keep) - 40))
    prev = label
