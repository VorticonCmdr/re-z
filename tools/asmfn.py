#!/usr/bin/env python3
"""Print functions from the Ghidra listing dump (local/le/zed.asm) by start address.
Usage: asmfn.py [listing.asm] ADDR [ADDR...]   (prints from ADDR to the next function header)"""
import re, sys, os
args = sys.argv[1:]
path = os.path.join(os.path.dirname(__file__), '..', 'local/le/zed.asm')
if args and args[0].endswith('.asm'):
    path = args.pop(0)
lines = open(path).read().split('\n')
index = {}
for i, l in enumerate(lines):
    m = re.match(r'([0-9a-f]{8})  ', l)
    if m:
        index.setdefault(int(m.group(1), 16), i)
for a in args:
    addr = int(a, 16)
    if addr not in index:
        print('; no instruction at %x' % addr)
        continue
    i = index[addr]
    if i > 0 and lines[i - 1].startswith(';---- '):
        print(lines[i - 1])
    print(lines[i])
    for l in lines[i + 1:]:
        if l.startswith(';---- '):
            break
        print(l)
    print()
