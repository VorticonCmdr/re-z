#!/usr/bin/env python3
"""Regenerate src/game/levelstate-tables.js (straight-line copy sequences of FUN_0004f023,
FUN_0009076c, FUN_0008fde2) from the listing. Usage: Z_DATA_ROOT=... python3 tools/gen_levelstate_tables.py (writes the file)"""
import os, re, subprocess
_ROOT = os.environ.get('Z_DATA_ROOT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ASM = os.path.join(_ROOT, 'local/le/zed.asm')
TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'asmfn.py')

def fn(a):
    return subprocess.run(['python3', TOOL, ASM, a], capture_output=True, text=True).stdout.split('\n')

def ops4f023():
    marks = {'4f67d': 0x42, '4f682': 0x3e, '4f687': 0x3f, '4f68c': 0x40, '4f691': 0x41}
    out = []
    edi = esi = None
    for l in fn('4f023'):
        m = re.match(r'([0-9a-f]{8})  (.*)', l)
        if not m:
            continue
        ins = m.group(2).strip()
        if (mm := re.match(r'MOV EDI,0x([0-9a-f]+)$', ins)):
            edi = int(mm.group(1), 16)
        elif (mm := re.match(r'MOV ESI,0x([0-9a-f]+)$', ins)):
            esi = int(mm.group(1), 16)
        elif ins == 'MOV ECX,0x43':
            pass
        elif ins == 'MOVSB.REP ES:EDI,ESI':
            out.append(('c', edi, esi)); edi += 0x43; esi += 0x43
        elif (mm := re.match(r'CALL 0x000(4f6[0-9a-f]{2})$', ins)):
            out.append(('m', edi + marks[mm.group(1)]))
        elif ins == 'RET':
            break
        else:
            raise Exception(ins)
    return out

def copies(a, esi0):
    out = []
    esi = None
    ax = None
    for l in fn(a):
        m = re.match(r'([0-9a-f]{8})  (.*)', l)
        if not m:
            continue
        ins = m.group(2).strip()
        if (mm := re.match(r'MOV ESI,0x([0-9a-f]+)$', ins)):
            esi = int(mm.group(1), 16)
        elif (mm := re.match(r'MOV AX,word ptr \[ESI( \+ 0x([0-9a-f]+))?\]$', ins)):
            ax = esi + (int(mm.group(2), 16) if mm.group(2) else 0)
        elif (mm := re.match(r'MOV \[0x([0-9a-f]+)\],AX$', ins)):
            out.append((ax, int(mm.group(1), 16)))
        elif ins == 'MOV EAX,[0x000f412c]':
            ax = 0xf412c  # AX = low word of the dword
        elif ins == 'ADD ESI,0x8':
            esi += 8
        elif ins == 'RET':
            break
        else:
            raise Exception(a + ' ' + ins)
    return out

h = lambda v: '0x%x' % v
lines = ['// Generated from the ZED.EXE listing (static addresses): straight-line copy sequences.', '']
o = ops4f023()
lines.append('// FUN_0004f023: [dst, src] = MOVSB 0x43 bytes (EDI = dst + 0x43 after), [addr] = byte 0xff')
lines.append('export const OPS_4F023 = [' + ', '.join('[%s, %s]' % (h(x[1]), h(x[2])) if x[0] == 'c' else '[%s]' % h(x[1]) for x in o) + '];')
for a, name in (('9076c', 'COPY_9076C'), ('8fde2', 'COPY_8FDE2')):
    c = copies(a, None)
    lines.append('// FUN_000%s: word copies [src, dst] in order' % a)
    lines.append('export const %s = [%s];' % (name, ', '.join('%s, %s' % (h(s), h(d)) for s, d in c)))
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../src/game/levelstate-tables.js'), 'w').write('\n'.join(lines) + '\n')
