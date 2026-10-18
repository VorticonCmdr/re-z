// LEVELS.DAT (CD Z/LEVELS.DAT): array of 0xF0-byte records, indexed by level number
// (record 0 is a "Test" level). Layout from the runtime copy at 0xd2394 and the
// filename copies in FUN_0004ec28 (offsets 0x14,0x21,0x2e,0x3b,0x48,0x61,0x6f,0x84,0x91).
export const LEVEL_RECORD = 0xf0;

function cstr(b, off, max) {
  let s = '';
  for (let i = 0; i < max && b[off + i]; i++) s += String.fromCharCode(b[off + i]);
  return s;
}

export function parseLevels(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = [];
  for (let n = 0; (n + 1) * LEVEL_RECORD <= buf.length; n++) {
    const o = n * LEVEL_RECORD;
    out.push({
      index: n,
      name: cstr(buf, o, 0x14),
      map: cstr(buf, o + 0x14, 13),
      robots: cstr(buf, o + 0x21, 13),
      cpuPlayer: cstr(buf, o + 0x2e, 13),
      wal2: cstr(buf, o + 0x3b, 13),
      wal1: cstr(buf, o + 0x48, 13),
      params: Array.from(buf.subarray(o + 0x55, o + 0x61)), // meaning not yet established
      objects: cstr(buf, o + 0x61, 14),
      mult: cstr(buf, o + 0x6f, 13),
      value7c: dv.getUint32(o + 0x7c, true),
      value80: dv.getUint32(o + 0x80, true),
      buildings: cstr(buf, o + 0x84, 13),
      bridges: cstr(buf, o + 0x91, 13),
    });
  }
  return out;
}
