#!/usr/bin/env python3
"""Static scan of the listing (local/le/zed.asm): every instruction that writes the unit state byte [reg + 0x35] (or the word at +0x34 /
+0x32 / dword at +0x32 covering it) and what it stores: immediates by value, register stores by address (the source has to be read by
hand). Used to ask whether a unit state number (e.g. 0x3f, 0x48, 0x4b) is ever stored: a negative answer is a scan result, not a proof
(tables, computed stores through other fields are not seen).
Usage: state_writers.py [HEXSTATE ...]"""
import re, sys, os
path = os.path.join(os.path.dirname(__file__), '../../local/le/zed.asm')
want = {int(a, 16) for a in sys.argv[1:]}
imm = {}
regs = []
wide = []
for line in open(path):
    m = re.match(r'([0-9a-f]{8})  (MOV|MOVZX|XCHG|ADD|SUB|INC|DEC|OR|AND) (byte|word|dword) ptr \[(E[A-Z]{2}) \+ (0x3[2-5])\],(.*)$', line.strip())
    if not m:
        continue
    addr, op, size, reg, off, src = m.groups()
    if off == '0x35' and size == 'byte':
        if src.startswith('0x'):
            imm.setdefault(int(src, 16), []).append((addr, op))
        else:
            regs.append((addr, op, src))
    elif size != 'byte' or off != '0x35':
        wide.append((addr, size, off, src))
for v in sorted(imm):
    if not want or v in want:
        print('state 0x%x stored by immediate at' % v, ' '.join(a + ('(%s)' % o if o != 'MOV' else '') for a, o in imm[v]))
print('register / arithmetic stores into +0x35:', ' '.join('%s[%s %s]' % (a, o, s) for a, o, s in regs))
print('word / dword stores into +0x32..+0x34 (they can cover +0x35 only at +0x34 word / +0x32 dword):', ' '.join('%s[%s +%s,%s]' % w for w in wide if (w[1] == 'word' and w[2] == '0x34') or (w[1] == 'dword' and w[2] == '0x32')))
