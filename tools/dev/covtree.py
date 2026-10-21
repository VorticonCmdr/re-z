#!/usr/bin/env python3
"""Dev aid: the functions an oracle run executed below ROOT (direct calls in executed code only,
from OUT.emu.json 'blocks'), with executed / total instruction counts.
Usage: covtree.py EMU.json ROOT [ROOT...]"""
import sys, os, json, bisect
from capstone import Cs, CS_ARCH_X86, CS_MODE_32
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
emu = sys.argv[1]
flat = open(os.path.join(ROOT, 'local/le/ZED.flat'), 'rb').read()
BASE = 0x10000
starts = sorted(int(l[10:18], 16) for l in open(os.path.join(ROOT, 'local/le/zed.asm')) if l.startswith(';---- FUN_'))
blocks = {int(k, 16): v for k, v in json.load(open(emu))['blocks'].items()}
md = Cs(CS_ARCH_X86, CS_MODE_32)
def fn_end(a):
    i = bisect.bisect_right(starts, a)
    return starts[i] if i < len(starts) else a + 0x400
seen = {}
order = []
def visit(a, depth):
    if a in seen: return
    end = fn_end(a)
    live = False; ex = tot = 0; calls = []
    for ins in md.disasm(flat[a - BASE:end - BASE], a):
        tot += 1
        if ins.address in blocks: live = True
        if live: ex += 1
        if live and ins.mnemonic == 'call' and ins.op_str.startswith('0x'):
            calls.append(int(ins.op_str, 16))
        if ins.mnemonic.startswith('j') or ins.mnemonic in ('ret', 'iret', 'retf'): live = False
    seen[a] = (ex, tot)
    order.append((a, depth))
    for c in calls: visit(c, depth + 1)
for r in sys.argv[2:]: visit(int(r, 16), 0)
for a, d in order:
    ex, tot = seen[a]
    print('%s%06x  %d/%d' % ('  ' * d, a, ex, tot))
