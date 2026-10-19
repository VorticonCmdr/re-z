#!/usr/bin/env python3
"""Dev aid: disassemble a function from local/le/ZED.flat (capstone, raw bytes: no collapsed
runs as in the listing) and mark the instructions an oracle run executed (its OUT.emu.json
'blocks', from emu_m2.py --blocks): '*' executed, ' ' not.
Usage: cov.py EMU.json ADDR [END]   (END default: the next function header of local/le/zed.asm)"""
import sys, os, json, re, bisect
from capstone import Cs, CS_ARCH_X86, CS_MODE_32
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
emu, addr = sys.argv[1], int(sys.argv[2], 16)
flat = open(os.path.join(ROOT, 'local/le/ZED.flat'), 'rb').read()
BASE = 0x10000
starts = []
for l in open(os.path.join(ROOT, 'local/le/zed.asm')):
    if l.startswith(';---- FUN_'):
        starts.append(int(l[10:18], 16))
starts.sort()
if len(sys.argv) > 3: end = int(sys.argv[3], 16)
else:
    i = bisect.bisect_right(starts, addr)
    end = starts[i] if i < len(starts) else addr + 0x400
blocks = {int(k, 16): v for k, v in json.load(open(emu))['blocks'].items()} if emu != '-' else {}
md = Cs(CS_ARCH_X86, CS_MODE_32)
live = False
cnt = 0
for ins in md.disasm(flat[addr - BASE:end - BASE], addr):
    if ins.address in blocks: live = True; cnt = blocks[ins.address]
    mark = ('*%6d' % cnt) if live else '       '
    print('%s %08x  %s %s' % (mark, ins.address, ins.mnemonic, ins.op_str))
    if ins.mnemonic.startswith('j') or ins.mnemonic in ('ret', 'call', 'iret', 'retf', 'loop', 'hlt') or ins.mnemonic.startswith('rep'):
        if ins.mnemonic != 'call' and not ins.mnemonic.startswith('rep'): live = False
