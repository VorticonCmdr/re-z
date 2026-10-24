#!/usr/bin/env python3
"""Dev aid: fixtures of tests/unit/lateframes.test.js. Usage: mklate.py OUTDIR svga06=HASHFILE:PASSES svga18=... vga20=...
HASHFILE = emu_m2.py --framehash output ("N sha1" per loop head)."""
import gzip, hashlib, json, os, sys
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
meta = {}
for a in sys.argv[2:]:
    name, rest = a.split('=')
    f, passes = rest.split(':')
    raw = open(f, 'rb').read()
    open(os.path.join(out, name + '.hash.gz'), 'wb').write(gzip.compress(raw, 9))
    meta[name] = {'sha256': hashlib.sha256(raw).hexdigest(), 'passes': int(passes)}
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
print(meta)
