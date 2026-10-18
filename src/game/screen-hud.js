// HUD graphics of the level start: ZED.EXE FUN_0002d70e and its decoders. The HUD archive
// entries (headfx.pac / sheadfx.pac at 0x11f904 / 0x11f95f, VGA / SVGA) are unpacked into the
// heap block [0x129f20] and the side-panel blocks at [0x11f8b4] / [0x121388].
import { S, D_CODE } from './memory.js';
import { pacLoad } from './files.js';

const BASE = 0x129f20; // HUD graphics block (live pointer)
const svga = (g) => g.b(0xff352) !== 0;
// offset table of the HUD block: entry i at base + [base + i*8 + 4]
const entry = (g, i) => (g.d(BASE) + g.m.u32((g.d(BASE) + i * 8 + 4) >>> 0)) >>> 0;

// CALL 0x6ce4d with EAX = archive, EDX = 3, EBX = entry name, ECX = destination; JS -> fatal
function load(g, pac, name, dest) {
  const r = pacLoad(g, pac, 3, name, dest);
  if (r < 0) g.unsupported(0x6f11c, `HUD archive entry not loaded (${r})`);
  return r;
}

// FUN_0002d70e
export function fn2d70e(g) {
  for (let a = 0x12e98a; a <= 0x12e9e2; a += 4) g.setd(a, 0xffffffff);
  [3, 3, 1, 3, 3, 3, 3, 3, 3].forEach((v, i) => g.setb(0x12e9e6 + i, v));
  g.setd(0x129dcd, 0xffffffff);
  const vga = [0x591, 0x5db, 0x591, 0x5b6, 0x5db, 0x600, 0x591, 0x5c4, 0x5f7, 0xcd, 0xd9, 0xe5,
    0x11bc, 0x117d, 0x1560, 0xd80, 0xb70, 0x59c, 0x5e6, 0x59c, 0x5cf, 0x602, 0x59c, 0x5c1, 0x5e6,
    0x60b, 0x34, 0x2b];
  vga.forEach((v, i) => g.setd(0x129e46 + i * 4, v));
  g.setd(0x12a964, 0x1b03);
  g.setd(0x12a970, 0x2b);
  g.setd(0x12a974, 0x34);
  if (svga(g)) {
    g.setd(0x12a964, 0x6c06);
    g.setd(0x12a970, 0x56);
    g.setd(0x12a974, 0x68);
    g.setd(0x129ebe, 0x120);
    g.setd(0x129ec2, 6);
    [0x15c2, 0x1656, 0x15c2, 0x160c, 0x1656, 0x16a0, 0x15c2, 0x1628, 0x168e, 0x19a, 0x1b2, 0x1ca,
      0x46b8, 0x45da, 0x5580, 0x3600, 0x2dc0, 0x15d8, 0x166c, 0x15d8, 0x163e, 0x16a4, 0x15d8, 0x1622,
      0x166c, 0x16b6].forEach((v, i) => g.setd(0x129e46 + i * 4, v));
  }
  g.setb(0x10cbf6, 0xff);
  g.setb(0x10cbf7, 0xff);
  g.setd(0x12ea0e, (g.d(0xf412c) - 0x20) >>> 0);
  fn4d042(g);
  fn4d009(g);
  const ax = (0xf0 * g.b(0xf3d63)) & 0xffff;
  g.setb(0x129f48, g.b(0xd2402 + ax));
  g.setd(0x129f1c, 0xffffffff);
  if (g.d(0x129f1c) === 0xffffffff) {
    const pac = svga(g) ? S(0x11f95f) : S(0x11f904);
    const name = svga(g) ? S(0x129ec6) : S(0x129ed3);
    load(g, pac, name, g.d(BASE));
    fn36d52(g, g.d(BASE));
    fn36c61(g);
  }
  const base = g.d(BASE);
  g.setd(0x129f18, (g.m.u32(base + 0x40c) + base) >>> 0);
  g.setd(0x129f10, (g.m.u32(base + 4) + base) >>> 0);
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x2db1a, 'multiplayer HUD frame');
    return;
  }
  g.setd(0x129f14, (g.m.u32(base + 0x38c) + base) >>> 0);
  fn3323a(g, 0x43, svga(g) ? 0x1090 : 0x408);
  g.setd(0x12a95c, g.d(0x129f10));
  g.setd(0x12a954, svga(g) ? 0x60 : 0x30);
  g.setd(0x12a950, svga(g) ? 0x190 : 0xc8);
  for (const a of [0x12e9f0, 0x12e9f2, 0x12e9f1, 0x12e9f7, 0x12e9f8, 0x12e9f9, 0x12e9fa, 0x12e9fb,
    0x12e9fc, 0x12e9f3, 0x11587b, 0x11587c]) g.setb(a, 0);
  g.m.copy(S(0x131308), S(0x131323), 0x1b);
  if (g.d(0x129f1c) === 0xffffffff) fn2ebc6(g);
  fn36850(g);
  fn35244(g);
  g.setd(0x129f1c, 1);
  fn2cc29(g);
}
export { fn2d70e as hudGraphics };

// FUN_0004d042: highest byte +0x20 over the 256 0x2c-byte ROBOTS.DAT entries -> [0x12e9fe]
export function fn4d042(g) {
  let di = 0;
  for (let ecx = 0x100; ecx > 0; ecx--) {
    const esi = ((((ecx - 1) * 0x2c) & 0xffff) + g.d(0xf3f94)) >>> 0;
    let ax = 0;
    if (g.m.u8(esi) !== 0) ax = g.m.u8(esi + 0x20);
    if (ax >= di) di = ax;
  }
  g.setw(0x12e9fe, di);
}

// FUN_0004d009: highest 0x19 * byte +5 over the 64 class descriptors -> [0x12ea00]
export function fn4d009(g) {
  let di = 0;
  for (let ecx = 0x40; ecx > 0; ecx--) {
    const esi = (((((ecx - 1) * 0x2a) & 0xffff) + 0x55f0) + g.d(0xf3f94)) >>> 0;
    let ax = 0;
    if (g.m.u8(esi) !== 0) ax = (g.m.u8(esi + 5) * 0x19) & 0xffff;
    if (ax >= di) di = ax;
  }
  g.setw(0x12ea00, di);
}

// FUN_00036d52: turn the graphics block header at `esi` (word count at +2, then 6-byte
// records) into 8-byte records with absolute offsets: {offset, w, h}, offset += w*h (16 bit)
export function fn36d52(g, esi) {
  const m = g.m;
  let ecx = m.u16(esi + 2);
  esi += 4;
  let ebx = m.u16(esi);
  do {
    m.w32(esi + 4, m.u32(esi + 2));
    m.w32(esi, ebx);
    ebx = (ebx + ((m.u16(esi + 4) * m.u16(esi + 6)) & 0xffff)) >>> 0;
    esi += 8;
    ecx = (ecx - 1) >>> 0;
  } while (ecx !== 0);
}

// FUN_00036c61: recolour some HUD images through the team colour table 0xd0008
export function fn36c61(g) {
  fn438d0(g);
  const idx = [0, 6, 4, 0x2d];
  for (let i = 0x51; i < 0x57; i++) idx.push(i);
  for (let i = 0x64; i < 0x70; i++) idx.push(i);
  for (const i of idx) {
    const base = g.d(BASE);
    const a = g.m.u32(base + i * 8 + 4);
    const n = (g.m.u32(base + (i + 1) * 8 + 4) - a) >>> 0;
    fn36d45(g, (a + base) >>> 0, n);
  }
}

// FUN_00036d45: XLAT `ecx` bytes at `esi` in place through the table at 0xd0008
export function fn36d45(g, esi, ecx) {
  const m = g.m;
  const t = S(0xd0008);
  do {
    m.w8(esi, m.u8(t + m.u8(esi)));
    esi++;
    ecx = (ecx - 1) >>> 0;
  } while (ecx !== 0);
}

// FUN_000438d0: CALL [0xf44dc + 4*[0xfe948]] (team colour table set-up), AL = [0xfe948]
export function fn438d0(g) {
  const k = g.b(0xfe948);
  const t = (g.d(0xf44dc + k * 4) - D_CODE) >>> 0;
  const first = { 0x5f3c9: 0x10, 0x5f3e2: 0x20, 0x5f3fb: 0x30, 0x5f414: 0x40 }[t];
  if (first === undefined) {
    g.unsupported(0x438e1, `team colour routine 0x${t.toString(16)}`);
    return;
  }
  teamColours(g, first);
}

// FUN_0005f3c9 / 5f3e2 / 5f3fb / 5f414: 0xd0018..0xd0027 = first..first+15, [0xff324] = 0
export function teamColours(g, first) {
  for (let i = 0; i < 0x10; i++) g.setb(0xd0018 + i, first + i);
  g.setb(0xff324, 0);
}
export const fn5f3c9 = (g) => teamColours(g, 0x10);

// FUN_0003323a: copy HUD image `eax` (12/24 rows of 14/28 bytes) to [0x129f14] + edi
export function fn3323a(g, eax, edi) {
  const m = g.m;
  g.setb(0x12e9e6, 3);
  let esi = entry(g, eax);
  edi = (edi + g.d(0x129f14)) >>> 0;
  const rows = svga(g) ? 0x18 : 0xc;
  for (let i = 0; i < rows; i++) {
    m.copy(edi, esi, 14); edi += 14; esi += 14;
    if (svga(g)) {
      m.copy(edi, esi, 14); edi += 14; esi += 14;
      edi += 0x204;
    } else {
      edi += 0x102;
    }
  }
}

// FUN_0002ebc6: overlay the HUD parts listed at 0x12ecd0 (SVGA) / 0x12edc0 (VGA) onto their
// images: transparent (0) destination bytes take the source image bytes
export function fn2ebc6(g) {
  const m = g.m;
  let dh = 0;
  let ebp = 0x72;
  for (;;) {
    let eax = dh * 4;
    dh = (dh + 1) & 0xff;
    const t = svga(g) ? 0x12ecd0 : 0x12edc0;
    const dl = g.b(eax + t);
    if (dl === 0) continue;
    if (dl === 0xfe) { ebp = 0x73; continue; }
    if (dl === 0xff) return;
    const w = svga(g) ? 0x12eeb0 : 0x12efa8;
    const cx = g.w(w + g.b(eax + t + 2) * 2);
    const edx = g.w(w + g.b(eax + t + 3) * 2);
    eax = ((eax & ~0xff) | g.b(eax + t + 1)) >>> 0;
    const edi = entry(g, eax);
    const esi = (entry(g, ebp) + cx) >>> 0;
    let ecx = 0;
    do {
      if (m.u8(ecx + edi) === 0) m.w8(ecx + edi, m.u8(ecx + esi));
      ecx = (ecx + 1) >>> 0;
    } while (ecx !== edx);
  }
}

// FUN_00036850: colour remap tables at 0x12a350 (6 x 256 bytes)
export function fn36850(g) {
  let edi = 0x12a350;
  for (let k = 0; k < 4; k++) {
    const al = (g.b(0x12a978 + k) + 1) & 0xff;
    for (let i = 0; i < 0x100; i++) g.setb(edi++, al);
  }
  for (let i = 0; i < 0x100; i++) g.setb(edi++, 0);
  for (let i = 0; i < 0x100; i++) g.setb(edi++, i);
  g.setd(0x12a97c, g.d(0x12a978));
}

// IMUL dword (low 32 bits of EDX:EAX) and IDIV over EDX:EAX, for the small positive operands
// of FUN_00035244
const imul64 = (a, b) => BigInt.asIntN(32, BigInt(a | 0)) * BigInt.asIntN(32, BigInt(b | 0));
const idiv64 = (p, d) => Number(BigInt.asIntN(32, p / BigInt(d | 0))) >>> 0;

// FUN_00035244: radar image (map overview, rad*.* in the HUD archive) and its scale tables
export function fn35244(g) {
  let eax;
  let ebx;
  if (!svga(g)) {
    g.setd(0x129eb6, 0x34);
    g.setd(0x129eba, 0x2b);
    g.setd(0x129eae, 0x34);
    g.setd(0x129eb2, 0x2b);
    g.setd(0x129ebe, 0x90);
    g.setd(0x129ec2, 3);
  } else {
    eax = g.w(0xf690c);
    if (eax >= 0x56) eax = 0x56;
    g.setd(0x129eb2, eax);
    eax = g.w(0xf690e);
    if (eax >= 0x68) eax = 0x68;
    g.setd(0x129eae, eax);
    g.setd(0x129eb6, 0x68);
    g.setd(0x129eba, 0x56);
    g.setd(0x129ebe, 0x120);
    g.setd(0x129ec2, 6);
  }
  eax = g.w(0xf690c);
  ebx = g.w(0xf690e);
  const ecx0 = Number(BigInt.asIntN(32, imul64(eax, g.d(0x129eae)))) | 0;
  const edx0 = Number(BigInt.asIntN(32, imul64(ebx, g.d(0x129eb2)))) | 0;
  const dest = (g.m.u32(g.d(BASE) + 4) + g.d(BASE) + (svga(g) ? 0x69c0 : 0x1a70)) >>> 0;
  const pac = svga(g) ? S(0x11f95f) : S(0x11f904);
  if (!(ecx0 > edx0)) {
    load(g, pac, svga(g) ? S(0x129f03) : S(0x129eeb), dest);
    const ecx = g.d(0x129eae);
    g.setd(0x12a970, idiv64(imul64(eax, ecx), ebx));
    g.setd(0x12a974, ecx);
  } else {
    load(g, pac, svga(g) ? S(0x129ef7) : S(0x129ee0), dest);
    const ecx = g.d(0x129eb2);
    g.setd(0x12a974, idiv64(imul64(ebx, ecx), eax));
    g.setd(0x12a970, ecx);
  }
  eax = ((g.d(0x129eb6) - g.d(0x12a974)) >>> 0) >>> 1;
  g.setd(0x1c51aa, eax);
  eax = (eax + g.d(0x129ebe)) >>> 0;
  g.setd(0x12a96c, eax);
  eax = Math.imul(eax, g.d(0x12a954)) >>> 0;
  ebx = ((g.d(0x129eba) - g.d(0x12a970)) >>> 0) >>> 1;
  g.setd(0x1c51a6, ebx);
  ebx = (ebx + g.d(0x129ec2)) >>> 0;
  g.setd(0x12a968, ebx);
  g.setd(0x12a964, (eax + ebx) >>> 0);
  scaleTable(g, 0x12a982, g.w(0xf690c) << 4, 0x12a970);
  scaleTable(g, 0x12c986, g.w(0xf690e) << 4, 0x12a974);
  g.setd(0x12ea0a, 2);
}

// 0x35443: 0x801 dwords min(i * [lim] / esi, [lim]) (unsigned compare)
function scaleTable(g, edi, esi, lim) {
  for (let ebx = 0; ebx < 0x801; ebx++) {
    let v = idiv64(imul64(ebx, g.d(lim)), esi);
    if (v >= g.d(lim)) v = g.d(lim);
    g.setd(edi, v);
    edi += 4;
  }
}

// FUN_0002cc29: side-panel graphics (5 parts + one more entry) for both display modes
export function fn2cc29(g) {
  fn2ccaf(g, g.d(0x11f8b4), 0x11f8b8);
  if (!svga(g)) {
    g.m.copy(S(0x11f8d0), S(0x11f8b8), 5 * 4);
    g.setd(0x121384, g.d(0x121388));
    return;
  }
  g.setd(0x121384, g.d(0x121380));
  const savedMode = g.b(0xff352);
  const saved = g.d(0x121388);
  g.setd(0x121388, g.d(0x121384));
  g.setb(0xff352, 0);
  fn2ccaf(g, g.d(0x11f8cc), 0x11f8d0);
  g.setd(0x121388, saved);
  g.setb(0xff352, savedMode);
  g.setd(0x12137c, 1);
}

// FUN_0002ccaf: load 5 entries back to back from `ecx`, their start pointers to the table at
// `edi` (static), then one more entry to [0x121388]
export function fn2ccaf(g, ecx, edi) {
  let ebp = svga(g) ? 0x11f8f4 : 0x11f8e4;
  for (let ebx = 0; ebx < 5; ebx++) {
    g.setd(edi, ecx);
    const pac = svga(g) ? S(0x11f95f) : S(0x11f904);
    const name = svga(g) ? g.d(0x11fa10 + ebx * 4) : g.d(0x11f9bb + ebx * 4);
    load(g, pac, name, g.d(edi));
    fn36d52(g, g.d(edi));
    const eax = (g.d(edi) + g.d(ebp)) >>> 0;
    edi += 4;
    ebp += 4;
    ecx = eax;
  }
  const pac = svga(g) ? S(0x11f95f) : S(0x11f904);
  load(g, pac, svga(g) ? S(0x11fa72) : S(0x11fa65), g.d(0x121388));
  fn36d52(g, g.d(0x121388));
  g.setd(0x121378, 1);
}

// targets of CALL [video table] translated here (static address -> function)
export const VIDEO_TARGETS = {};
