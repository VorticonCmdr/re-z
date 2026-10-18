// SPRITES.RSC: u16 count, then u32 offsets (entry i spans offset[i]..offset[i+1]); read on
// demand by ZED.EXE FUN_000438ed into a cache with pointers at 0x19cd68.
// Entry: u8 height, u8 width/8, `height` per-row bytes, pad to 4 (relative to the entry
// start in the cache), then pixels stored as 4 planes (pixel x belongs to plane x&3), each
// width/4 * height bytes. In SVGA mode FUN_0003c5e1 interleaves the planes into linear
// pixels in place (out[4*i + p] = plane_p[i]).
export class SpriteFile {
  constructor(buf) {
    this.buf = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.count = this.dv.getUint16(0, true);
    this.cache = new Map();
  }
  range(i) {
    if (i < 0 || i >= this.count) throw new Error('sprite index out of range ' + i);
    return [this.dv.getUint32(2 + i * 4, true), this.dv.getUint32(6 + i * 4, true)];
  }
  raw(i) {
    const [a, b] = this.range(i);
    return this.buf.subarray(a, b);
  }
  get(i) {
    let s = this.cache.get(i);
    if (s) return s;
    const r = this.raw(i);
    const height = r[0];
    const width = r[1] * 8;
    const rows = r.subarray(2, 2 + height);
    const pix0 = (2 + height + 3) & ~3;
    const n = (width * height) >> 2;
    const pixels = new Uint8Array(width * height);
    for (let p = 0; p < 4; p++) {
      const src = pix0 + p * n;
      for (let k = 0; k < n; k++) pixels[4 * k + p] = r[src + k];
    }
    s = { index: i, width, height, rows, pixels, size: r.length };
    this.cache.set(i, s);
    return s;
  }
}
