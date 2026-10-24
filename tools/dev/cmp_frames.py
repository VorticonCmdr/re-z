#!/usr/bin/env python3
"""Compare a real DOSBox frame (capture_scenario.py tick<k>.rgb: 640x400 RGB) with the oracle's displayed SVGA page
(emu_m2.py --svgaheads OUT.svga_N.bin: 640x400 indices + the 768-byte DAC, 6-bit values).
Usage: cmp_frames.py REAL.rgb ORACLE.svga.bin [REAL.dac]   -> prints the number of differing pixels, their bounding box, and
whether the real DAC (6-bit, tick<k>.dac) equals the oracle's."""
import sys
import numpy as np

rgb = np.fromfile(sys.argv[1], np.uint8)
if rgb.size != 640 * 400 * 3:
    raise SystemExit('real frame is %d bytes, not 640x400 RGB' % rgb.size)
rgb = rgb.reshape(400, 640, 3)
o = np.fromfile(sys.argv[2], np.uint8)
idx = o[:256000].reshape(400, 640)
dac = o[256000:256000 + 768].reshape(256, 3).astype(np.uint16)
pal = np.rint(dac * 255.0 / 63.0).astype(np.uint8)  # DOSBox scales 6-bit DAC values to 8 bit by rounding v * 255 / 63
img = pal[idx]
diff = np.any(img != rgb, axis=2)
n = int(diff.sum())
msg = 'differing pixels %d' % n
if n:
    ys, xs = np.nonzero(diff)
    msg += ' bbox x %d..%d y %d..%d' % (xs.min(), xs.max(), ys.min(), ys.max())
if len(sys.argv) > 3:
    rd = np.fromfile(sys.argv[3], np.uint8)
    msg += ' DAC equal' if np.array_equal(rd[:768], o[256000:256768]) else ' DAC differs in %d entries' % int(np.any(rd[:768].reshape(256, 3) != o[256000:256768].reshape(256, 3), axis=1).sum())
print(msg)
