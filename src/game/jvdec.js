// JV picture decoders of the film player (C module helpers in assembly, static addresses):
//   FUN_00021bba  type 0: copy the raw picture (REP MOVSD, or MOVSW when [0x11de50] = 0)
//   FUN_00021b93  type 2: fill the picture with one colour
//   FUN_00021bd8  type 1: 320x200 only, 25 rows of 40 blocks of 8x8 pixels decoded from a bit
//                 stream (FUN_00021a1a per block when [0x11de50] != 0; FUN_0002166d, the
//                 word-write variant for [0x11de50] = 0, writes the same pixels)
// The pictures go to video memory at [0x11de44] (0xa0000, mode 13h): `put(offset, byte)` writes
// one pixel at that offset (stride 0x140); blocks with code 0 keep the previous picture.
//
// Bit stream: ESI = byte pointer, DL = mask of the next bit (0x80 first, MSB first). A 2-bit code
// is read bit by bit (TEST [ESI],DL; ROR DL,1; ADC ESI,0); a byte is read at the current bit
// position (FUN_00021139: the word [ESI]<<8 | [ESI+1] shifted left by the bit offset, AH; ESI + 1,
// DL unchanged).
export class JvBits {
  constructor(m, esi) {
    this.m = m;
    this.esi = esi;
    this.dl = 0x80;
  }
  // n bits, MSB first (the loops at 0x21a20, 0x215b8: ADD EAX,EAX; TEST; INC)
  bits(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = (v << 1) | ((this.m.u8(this.esi) & this.dl) ? 1 : 0);
      if (this.dl === 1) { this.dl = 0x80; this.esi++; } else this.dl >>= 1;
    }
    return v;
  }
  // FUN_00021139
  byte() {
    const ax = (this.m.u8(this.esi) << 8) | this.m.u8(this.esi + 1);
    this.esi++;
    let k = 0;
    for (let d = this.dl; !(d & 0x80); d <<= 1) k++;
    return ((ax << k) >> 8) & 0xff;
  }
  // FUN_0002116e: two bytes, AL first
  word() { const lo = this.byte(); return lo | (this.byte() << 8); }
  // FUN_00021182: four bytes in memory order
  dword() {
    const b0 = this.byte(), b1 = this.byte(), b2 = this.byte(), b3 = this.byte();
    return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  }
}

const ROW = 0x140;

// pixel i of a 2-colour row of n pixels: BH when bit (n-1-i) of the mask is set, else BL
// (the handler tables 0x211b3, 0x21793; FUN_00021930's ADD ECX,ECX consumes the top bit first)

// FUN_00021572: a 2x2 block
function block2(bs, put, o) {
  const c = bs.bits(2);
  if (c === 0) return;
  if (c === 1) {
    const a = bs.byte();
    put(o, a); put(o + 1, a); put(o + ROW, a); put(o + ROW + 1, a);
    return;
  }
  if (c === 2) {
    const ebx = bs.word();
    const bl = ebx & 0xff, bh = ebx >> 8;
    const k = bs.bits(4); // switch 0x211b3: bit 3 top left, 2 top right, 1 bottom left, 0 bottom right
    put(o, k & 8 ? bh : bl); put(o + 1, k & 4 ? bh : bl);
    put(o + ROW, k & 2 ? bh : bl); put(o + ROW + 1, k & 1 ? bh : bl);
    return;
  }
  const w0 = bs.word();
  put(o, w0 & 0xff); put(o + 1, w0 >> 8);
  const w1 = bs.word();
  put(o + ROW, w1 & 0xff); put(o + ROW + 1, w1 >> 8);
}

// FUN_00021980: a 4x4 block
function block4(bs, put, o) {
  const c = bs.bits(2);
  if (c === 0) return;
  if (c === 1) {
    const a = bs.byte();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) put(o + y * ROW + x, a);
    return;
  }
  if (c === 2) { // FUN_00021744: 16-bit mask, rows from bits 15..12 down
    const ebx = bs.word();
    const mask = bs.word();
    const bl = ebx & 0xff, bh = ebx >> 8;
    for (let y = 0; y < 4; y++) {
      const n = (mask >> (12 - 4 * y)) & 0xf;
      for (let x = 0; x < 4; x++) put(o + y * ROW + x, (n >> (3 - x)) & 1 ? bh : bl);
    }
    return;
  }
  block2(bs, put, o);
  block2(bs, put, o + 2);
  block2(bs, put, o + 2 * ROW);
  block2(bs, put, o + 2 * ROW + 2);
}

// FUN_00021a1a: an 8x8 block
function block8(bs, put, o) {
  const c = bs.bits(2);
  if (c === 0) return;
  if (c === 1) {
    const a = bs.byte();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) put(o + y * ROW + x, a);
    return;
  }
  if (c === 2) { // FUN_000218d4: rows 0..3 from the second dword (ECX), rows 4..7 from the first (EBP)
    const ebx = bs.word();
    const ebp = bs.dword();
    const ecx = bs.dword();
    const bl = ebx & 0xff, bh = ebx >> 8;
    for (let y = 0; y < 8; y++) {
      const m = y < 4 ? ecx : ebp;
      for (let x = 0; x < 8; x++) {
        const bit = 31 - ((y & 3) * 8 + x);
        put(o + y * ROW + x, (m >>> bit) & 1 ? bh : bl);
      }
    }
    return;
  }
  block4(bs, put, o);
  block4(bs, put, o + 4);
  block4(bs, put, o + 4 * ROW);
  block4(bs, put, o + 4 * ROW + 4);
}

// FUN_00021bd8 (EAX = data, EDX = picture, EBX = width, ECX = height): only 320x200 is decoded
export function decodeBlocks(m, esi, put, width, height) {
  if (width !== 0x140 || height !== 0xc8) return null;
  const bs = new JvBits(m, esi);
  for (let by = 0; by < 0x19; by++) {
    for (let bx = 0; bx < 0x28; bx++) block8(bs, put, by * 8 * ROW + bx * 8);
  }
  return bs;
}
