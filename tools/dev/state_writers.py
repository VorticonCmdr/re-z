#!/usr/bin/env python3
"""Static scan of the listing (local/le/zed.asm): every instruction that writes the unit state byte [reg + 0x35] (or a word / dword at +0x32..+0x35
covering it) and what it stores: immediates by value, register stores by address (the source has to be read by hand). Used to ask whether a unit
state number (e.g. 0x3f, 0x48, 0x4b) is ever stored. What the scan covers: (1) every operand of the listing that mentions 0x35] must be of the form
[reg + 0x35] (checked below: OTHER lines are printed if not), (2) every store of any size whose bytes include +0x35, (3) the same for +0x85, the byte
the animation states copy into the state (FUN_00061541). What it does not see: stores through a computed address that happens to be a unit's +0x35
(none of the forms [reg + const] / [reg + reg*k + const] with the unit table's constants 0x162e89 / 0x16db09 occurs either).
Usage: state_writers.py [HEXSTATE ...]"""
import re, sys, os
path = os.path.join(os.path.dirname(__file__), '../../local/le/zed.asm')
want = {int(a, 16) for a in sys.argv[1:]}
imm = {}
regs = []
wide = []
other = []
w85 = []
SIZE = {'byte': 1, 'word': 2, 'dword': 4}
for line in open(path):
    t = line.strip()
    if '0x35]' in t and not re.search(r'ptr \[E[A-Z]{2} \+ 0x35\]', t):
        other.append(t)
    if '0x85]' in t and not re.search(r'ptr \[E[A-Z]{2} \+ 0x85\]', t):
        other.append(t)
    m = re.match(r'([0-9a-f]{8})  (\w+) (byte|word|dword) ptr \[(E[A-Z]{2}) \+ (0x[0-9a-f]+)\],(.*)$', t)
    if not m:
        continue
    addr, op, size, reg, off, src = m.groups()
    o = int(off, 16)
    if op in ('CMP', 'TEST'):
        continue
    if o <= 0x85 < o + SIZE[size] and not (o == 0x85 and size == 'byte' and src.startswith('0x')):
        w85.append('%s[%s %s +%s,%s]' % (addr, op, size, off, src))
    if not (o <= 0x35 < o + SIZE[size]):
        continue
    if o == 0x35 and size == 'byte':
        if src.startswith('0x'):
            imm.setdefault(int(src, 16), []).append((addr, op))
        else:
            regs.append((addr, op, src))
    else:
        wide.append((addr, size, off, src))
for v in sorted(imm):
    if not want or v in want:
        print('state 0x%x stored by immediate at' % v, ' '.join(a + ('(%s)' % o if o != 'MOV' else '') for a, o in imm[v]))
print('register / arithmetic stores into +0x35:', ' '.join('%s[%s %s]' % (a, o, s) for a, o, s in regs))
print('word / dword stores covering +0x35:', ' '.join('%s[%s +%s,%s]' % w for w in wide))
print('stores covering +0x85 other than byte immediates (the animation states copy it into +0x35):', ' '.join(w85) or 'none')
print('OTHER operand forms mentioning +0x35 / +0x85:', other or 'none')
