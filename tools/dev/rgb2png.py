#!/usr/bin/env python3
"""Raw RGB (a capture's tick<k>.rgb / end_<n>.rgb) to PNG.  Usage: rgb2png.py IN.rgb OUT.png [WIDTH]  (WIDTH default 640; height from the size)"""
import struct, sys, zlib
d = open(sys.argv[1], 'rb').read()
w = int(sys.argv[3]) if len(sys.argv) > 3 else 640
h = len(d) // (w * 3)
raw = b''.join(b'\x00' + d[y * w * 3:(y + 1) * w * 3] for y in range(h))
def chunk(t, c):
    return struct.pack('>I', len(c)) + t + c + struct.pack('>I', zlib.crc32(t + c) & 0xffffffff)
open(sys.argv[2], 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b''))
