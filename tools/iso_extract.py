#!/usr/bin/env python3
"""Extract files from a MODE1/2352 (or 2048) ISO9660 image. Usage: iso_extract.py IMAGE OUTDIR [--skip-dir CUTS]"""
import os, struct, sys

def main():
    img, out = sys.argv[1], sys.argv[2]
    skip = set(a.upper() for a in sys.argv[4::2]) if len(sys.argv) > 3 else set()
    f = open(img, 'rb')
    size = os.path.getsize(img)
    raw = size % 2352 == 0 and size % 2048 != 0 or img.lower().endswith('.bin')
    ss, so = (2352, 16) if raw else (2048, 0)
    def sec(n, cnt=1):
        b = bytearray()
        for i in range(cnt):
            f.seek((n+i)*ss + so); b += f.read(2048)
        return bytes(b)
    pvd = sec(16)
    assert pvd[1:6] == b'CD001'
    def walk(lba, sz, path):
        data = sec(lba, (sz+2047)//2048)
        i = 0
        while i < len(data):
            l = data[i]
            if l == 0:
                i = (i//2048+1)*2048; continue
            rec = data[i:i+l]; i += l
            elba, esz = struct.unpack_from('<I', rec, 2)[0], struct.unpack_from('<I', rec, 10)[0]
            name = rec[33:33+rec[32]]
            if name in (b'\0', b'\1'): continue
            n = name.decode('latin1').split(';')[0]
            p = os.path.join(path, n)
            if rec[25] & 2:
                if n.upper() in skip: continue
                os.makedirs(p, exist_ok=True); walk(elba, esz, p)
            else:
                open(p, 'wb').write(sec(elba, (esz+2047)//2048)[:esz])
    os.makedirs(out, exist_ok=True)
    r = pvd[156:190]
    walk(struct.unpack_from('<I', r, 2)[0], struct.unpack_from('<I', r, 10)[0], out)

if __name__ == '__main__':
    main()
