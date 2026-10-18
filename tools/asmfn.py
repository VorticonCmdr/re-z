#!/usr/bin/env python3
"""Print functions from a Ghidra listing dump (local/le/zed.asm). Usage: asmfn.py ADDR [ADDR...]"""
import re, sys
lines = open(sys.argv[1] if sys.argv[1].endswith('.asm') else 'local/le/zed.asm').read().split('\n')
args = [a for a in sys.argv[1:] if not a.endswith('.asm')]
for a in args:
    tag = ';---- FUN_%08x' % int(a, 16)
    on = False
    for l in lines:
        if l.startswith(';---- '):
            if on: break
            on = l.startswith(tag) or l.endswith(' ----') and ('%08x' % int(a, 16)) in l
        if on: print(l)
