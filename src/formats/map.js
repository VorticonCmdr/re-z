// LEVELxx.MAP loader. Source: ZED.EXE FUN_0007257c and helpers (static addresses).
// Sections are consumed sequentially; which ones exist depends on the version byte:
//   v<=0xfa: 0x1a00 bytes  -> [0xf40a8] buffer (later overwritten, see below)
//   v<=0xf9: 0xac8  bytes  -> 0x17aa58
//   v<=0xfb: 0x2a8  bytes  -> 0xd09cc   (v==0xfc: 20 x 22 bytes, v>=0xfd: filled with 0xffff)
//   always:  0x8020 bytes  -> 0xf68f0   (map block: tileset names + 2 x 128x128 planes)
//   always:  skip 0x1e0
//   v<=0xf7: 0x3300 bytes  -> [0xf40a8]
// Only the 0xf7 layout (all shipped levels checked by tests) is supported.
export const MAP_STRIDE = 128;

function cstr(b, off, max) {
  let s = '';
  for (let i = 0; i < max && b[off + i]; i++) s += String.fromCharCode(b[off + i]);
  return s;
}

export function parseMap(buf) {
  const version = buf[0];
  if (version !== 0xf7) throw new Error(`MAP version 0x${version.toString(16)} not supported`);
  let o = 1;
  const take = (n) => {
    const s = buf.subarray(o, o + n);
    if (s.length !== n) throw new Error('MAP truncated');
    o += n;
    return s;
  };
  const sectionA = take(0x1a00);
  const section17aa58 = take(0xac8);
  const sectionD09cc = take(0x2a8);
  const block = take(0x8020);
  take(0x1e0);
  const sectionF40a8 = take(0x3300);
  if (o !== buf.length) throw new Error(`MAP: ${buf.length - o} trailing bytes`);
  const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
  return {
    version,
    tileset: cstr(block, 0, 13),
    tileset2: cstr(block, 14, 13),
    // two little-endian words after the names; observed 64 x 86 for level 1 (map size in tiles)
    width: dv.getUint16(0x1c, true),
    height: dv.getUint16(0x1e, true),
    block, // exact image of memory 0xf68f0..0xfe910
    plane0: block.subarray(0x20, 0x20 + 0x4000),
    plane1: block.subarray(0x4020, 0x4020 + 0x4000),
    sectionA,
    section17aa58,
    sectionD09cc,
    sectionF40a8,
  };
}

// Tile graphic index for map cell (x,y): plane0 low byte, plane1 bit 7 = bit 8.
// Validated pixel-exactly against a DOSBox capture of level 1 (docs/evidence).
export function tileIndex(plane0, plane1, x, y) {
  const i = y * MAP_STRIDE + x;
  return plane0[i] | ((plane1[i] & 0x80) << 1);
}
