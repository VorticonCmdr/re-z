// LZSS decoder used by Z's JMP2 archives (*.PAC).
// Source: ZED.EXE FUN_0006ce4d, decode loop 0x6d03b-0x6d11e (static LE addresses).
//  - 4096-byte ring buffer at 0x1ef180, write position starts at 1 (EDX=1)
//  - flag byte read MSB first with a sentinel bit (STC; ADC AH,AH); 1 = literal byte
//  - 0 = back reference: little-endian word w; pos = w >> 4 (absolute ring index),
//    len = (w & 15) + 2; pos == 0 terminates the stream
// The original ring buffer is a static that is never cleared between calls.
// `ring` lets callers supply/inspect it; `untouched` counts reads of slots this
// stream never wrote (0 for every archive entry => pure function of the input).

export function lzssDecode(src, start = 0, outSize = undefined, opts = {}) {
  const ring = opts.ring || new Uint8Array(4096);
  const written = opts.track ? new Uint8Array(4096) : null;
  let out = new Uint8Array(outSize ?? 65536);
  let o = 0;
  let s = start;
  let r = 1;
  let untouched = 0;
  const grow = () => {
    const n = new Uint8Array(out.length * 2);
    n.set(out);
    out = n;
  };
  let flags = 0;
  let nbits = 0;
  for (;;) {
    if (nbits === 0) {
      if (s >= src.length) throw new Error('lzss: truncated flag byte at ' + s);
      flags = src[s++];
      nbits = 8;
    }
    const bit = flags & 0x80;
    flags = (flags << 1) & 0xff;
    nbits--;
    if (bit) {
      if (s >= src.length) throw new Error('lzss: truncated literal at ' + s);
      const b = src[s++];
      if (o >= out.length) grow();
      out[o++] = b;
      ring[r] = b;
      if (written) written[r] = 1;
      r = (r + 1) & 0xfff;
    } else {
      if (s + 1 >= src.length) throw new Error('lzss: truncated reference at ' + s);
      const w = src[s] | (src[s + 1] << 8);
      s += 2;
      let p = w >> 4;
      if (p === 0) break;
      const len = (w & 15) + 2;
      for (let k = 0; k < len; k++) {
        if (written && !written[p]) untouched++;
        const b = ring[p];
        p = (p + 1) & 0xfff;
        if (o >= out.length) grow();
        out[o++] = b;
        ring[r] = b;
        if (written) written[r] = 1;
        r = (r + 1) & 0xfff;
      }
    }
  }
  return { data: out.subarray(0, o), end: s, untouched };
}
