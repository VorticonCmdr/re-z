#!/usr/bin/env python3
"""Dev: words of capture dumps (0x2ce000..) at static obj3 addresses. Usage: peek_words.py ADDR[,ADDR] FILE..."""
import sys
addrs = [int(a, 16) for a in sys.argv[1].split(',')]
for f in sys.argv[2:]:
    b = open(f, 'rb').read()
    print(f.split('/')[-1], ' '.join('%x=%d' % (a, int.from_bytes(b[a + 0x1fe000 - 0x2ce000:a + 0x1fe000 - 0x2ce000 + 4], 'little') & 0xffff) for a in addrs))
