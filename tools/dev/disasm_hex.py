#!/usr/bin/env python3
"""EXPLORATORY: disassemble `ADDR HEX` lines (tools/dev/dis.mjs) with capstone (32-bit). Needs a python with capstone (the oracle venv)."""
import sys
from capstone import *
md = Cs(CS_ARCH_X86, CS_MODE_32)
for line in sys.stdin:
    a, h = line.split()
    base = int(a, 16)
    for i in md.disasm(bytes.fromhex(h), base):
        print('%08x  %s %s' % (i.address, i.mnemonic.upper(), i.op_str))
