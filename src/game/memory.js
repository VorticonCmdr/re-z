// Flat little-endian memory using the original's runtime (DOS/4GW) linear layout, so game
// structures, stored pointers and captures compare byte for byte with DOSBox dumps.
// Static (Ghidra/LE preferred-base) addresses map to live ones with fixed deltas:
//   code obj1: live = static + 0x20F000    data obj3: live = static + 0x1FE000
// (validated per launch by tools/dosbox/zdos.py locate(); constant for the reference setup)
export const OBJ1_LIVE = 0x21f000;
export const OBJ3_LIVE = 0x2ce000;
// object 2 (16-bit real-mode interrupt code/data, 0x1040 bytes): DOS/4GW loads it at
// 0x19d000; at startup FUN_0006e490 copies it into a DOS memory block (INT 31h/0100h returned
// paragraph 0x0dad -> linear 0xdad0) where the keyboard/mouse real-mode handlers run.
// Both addresses are environment facts of the reference setup (docs/re/NOTES.md, Allocator).
export const OBJ2_LIVE = 0x19d000;
export const OBJ2_DOS_COPY = 0xdad0;
export const D_CODE = OBJ1_LIVE - 0x10000;
export const D_DATA = OBJ3_LIVE - 0xd0000;

// static -> live address
export const S = (a) => (a >= 0xd0000 ? a + D_DATA : a >= 0xc0000 ? a - 0xc0000 + OBJ2_LIVE : a + D_CODE);

export class Memory {
  // covers code, data and the DPMI blocks the original allocates (pool ends at 0x84b300,
  // sound block 0x84c000..0x855000); see docs/re/NOTES.md 'Allocator'
  constructor(size = 0x880000) {
    this.u8a = new Uint8Array(size);
    this.dv = new DataView(this.u8a.buffer);
  }
  u8(a) { return this.u8a[a]; }
  s8(a) { return (this.u8a[a] << 24) >> 24; }
  u16(a) { return this.dv.getUint16(a, true); }
  s16(a) { return this.dv.getInt16(a, true); }
  u32(a) { return this.dv.getUint32(a, true); }
  s32(a) { return this.dv.getInt32(a, true); }
  w8(a, v) { this.u8a[a] = v; }
  w16(a, v) { this.dv.setUint16(a, v & 0xffff, true); }
  w32(a, v) { this.dv.setUint32(a, v >>> 0, true); }
  fill(a, n, v) { this.u8a.fill(v, a, a + n); }
  copy(dst, src, n) { this.u8a.copyWithin(dst, src, src + n); }
  set(a, bytes) { this.u8a.set(bytes, a); }
  get(a, n) { return this.u8a.subarray(a, a + n); }
}
