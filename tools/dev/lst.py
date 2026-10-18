#!/usr/bin/env python3
"""EXPLORATORY: print N lines of the listing (local/le/zed.asm) from ADDR, across function
headers. Usage: lst.py ADDR [N]"""
import os, re, sys
path = os.path.join(os.path.dirname(__file__), '..', '..', 'local/le/zed.asm')
addr = int(sys.argv[1], 16)
n = int(sys.argv[2]) if len(sys.argv) > 2 else 60
lines = open(path).read().split('\n')
start = None
for i, l in enumerate(lines):
    m = re.match(r'([0-9a-f]{8})  ', l)
    if m and int(m.group(1), 16) >= addr:
        start = i
        break
if start is None:
    sys.exit('not found')
print('\n'.join(lines[start:start + n]))
