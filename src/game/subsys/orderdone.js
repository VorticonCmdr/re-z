// FUN_0007b492: is an attack order (+0x5a = 2 or 5, from FUN_0007b3b5 in src/game/subsys/walk.js)
// still valid? CF (true) = it goes on; false = done (FUN_0007b3b5 then looks at the group's order;
// +0x5a is cleared where the original jumps to 0x7b53e). The computer player's attacks (command 5)
// and the units' targets reach it. Static addresses in comments.
import { S } from '../memory.js';

const UNITS = 0x162e54;
const GROUPS = 0x1857a4;
const cellOf = (ax, bx) => S(0xf6910) + ((ax & 0xffff) >>> 4) + ((bx & 0xfff0) << 3); // FUN_0005f36d

export function attackGoesOn(g, ebp) {
  const m = g.m;
  const done = () => { m.w16(ebp + 0x5a, 0); return false; }; // 0x7b53e
  const k = m.u8(ebp + 0x79);
  const tag = m.u16(ebp + 0x50);
  if (k === 1 || k === 2) { // 0x7b4e8: vehicles and guns
    if (tag === 0xfb2e) { // a group: alive (count +0x12) and of another team than its leader
      const edx = S(GROUPS) + m.u16(ebp + 0x52);
      if (m.u8(edx + 0x12) === 0) return done();
      const l = S(UNITS) + ((0xb8 * m.u8(edx + 0x13)) & 0xffff); // FUN_0007b855 (MUL byte)
      if ((m.u8(ebp + 0x31) & 3) === (m.u8(l + 0x31) & 3)) return done();
      return true;
    }
    if (tag === 0xef1f) { // a unit
      const edx = S(UNITS) + m.u16(ebp + 0x52);
      if (!(m.u8(edx + 0x31) & 4)) return done();
      if ((m.u8(ebp + 0x31) & 3) === (m.u8(edx + 0x31) & 3)) return done(); // FUN_0007b83f
      return true;
    }
    // a place: terrain class there (FUN_00019e97); 0 -> done, else RET after TEST (CF clear)
    if (terrainAt(g, ebp, m.u16(ebp + 0x52), m.u16(ebp + 0x54)) === 0) return done();
    return false;
  }
  if (tag === 0xd80) { // 0x7b4bb: a place
    const ax = m.u16(ebp + 0x52), bx = m.u16(ebp + 0x54);
    if (boxAt(g, ax, bx)) return true; // FUN_0002ac6c: AL = 1
    if (objectAt(g, ax, bx)) return true; // FUN_00049557: CF through POPAD
    if (terrainAt(g, ebp, ax, bx) === 0) return done();
    return true;
  }
  if (!targetValid(g, ebp)) return done(); // FUN_00073324 CF
  return true;
}

// FUN_00073324: CF clear = the target of +0x50/+0x52 is an active unit of another team with
// +0xa5 = 0; [0xf4134] = the target record ESI (or what ESI was)
function targetValid(g, ebp) {
  const m = g.m;
  let esi;
  if (m.u8(ebp + 0x79) === 1) {
    const ax = m.u16(ebp + 0x50);
    if (ax === 0xfb2e) {
      const grp = S(GROUPS) + m.u16(ebp + 0x52);
      esi = S(UNITS) + ((0xb8 * m.u8(grp + 0x13)) & 0xffff);
    } else if (ax === 0xef1f) esi = S(UNITS) + m.u16(ebp + 0x52);
    else { g.unsupported(0x73373, 'vehicle target of another kind: [0xf4134] = the caller\'s ESI'); return false; }
  } else {
    let ax = m.u16(ebp + 0x50);
    if (ax & 0x8000) {
      ax = (-ax) & 0xffff;
      const al = (ax - 1) & 0xff; // DEC AL; MOV AH,0x48; MUL AH
      const grp = S(GROUPS) + 0x48 * al;
      const l = m.u8(grp + 0x13);
      if (l === 0xff) { g.setd(0xf4134, grp); return false; }
      esi = S(UNITS) + 0xb8 * l; // AL = the leader; MOV AH,0xb8; MUL AH
    } else if (ax === 0xd80) { g.unsupported(0x73351, 'target 0xd80 in FUN_00073324: [0xf4134] = the caller\'s ESI'); return false; }
    else esi = S(UNITS) + ((0xb8 * (ax & 0xff)) & 0xffff); // MUL AH with AL = the index
  }
  g.setd(0xf4134, esi);
  if (!(m.u8(esi + 0x31) & 4)) return false;
  if ((m.u8(esi + 0x31) & 3) === (m.u8(ebp + 0x31) & 3)) return false;
  return m.u8(esi + 0xa5) === 0;
}

// FUN_0002ac6c: (AX, BX) inside one of the 12 box records 0xff3d4 (0x1a bytes; x, y, w, h; not
// with +0xf bit 1)
function boxAt(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  for (let esi = S(0xff3d4), n = 0xc; n > 0; n--, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u8(esi + 0xf) & 2) continue;
    const x = m.u16(esi), y = m.u16(esi + 2);
    if (s16(ax) < s16(x) || s16(ax) > s16(x + m.u16(esi + 4))) continue;
    if (s16(bx) < s16(y) || s16(bx) > s16(y + m.u16(esi + 6))) continue;
    return true;
  }
  return false;
}

// FUN_00049557: an object with type flag 0x10 whose box ((flags + 1) & 3) * 8 contains (AX, BX);
// [0x11d6e4] = the record
function objectAt(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  for (let esi = S(0x1b188c), n = 0xc8; n > 0; n--, esi += 0x28) {
    if (m.u16(esi) & 0x8000) continue;
    const edi = m.u32(esi + 4);
    if (!(m.u8(edi + 0x12) & 0x10)) continue;
    if (s16(ax) < m.s16(esi) || s16(bx) < m.s16(esi + 2)) continue;
    const d = ((m.u8(edi + 0x12) + 1) & 3) << 3;
    if (s16(ax - d) > m.s16(esi)) continue;
    if (s16(bx - d) > m.s16(esi + 2)) continue;
    g.setd(0x11d6e4, esi);
    return true;
  }
  return false;
}

// FUN_00019e97: the terrain class at (AX, BX) for the unit's movement kind (tables 0x1071d1;
// type 0x26 0x107257; type 0x20 with +0x8b = 0xf 0x107214; +0x79 = 0xf gated)
function terrainAt(g, ebp, ax, bx) {
  const m = g.m;
  const c = cellOf(ax, bx);
  g.setb(0x11d6ba, m.u8(c));
  const p1 = m.u8(c + 0x4000);
  g.setb(0x1d59c5, p1);
  const eax = p1 & 0x7f;
  g.setd(0x11d64c, eax);
  if (m.u8(ebp + 0x79) === 0xf) { g.unsupported(0x19eda, 'terrain class for +0x79 = 0xf (FUN_00078d2a)'); return 0; }
  if (m.u8(ebp + 0x30) === 0x26) return g.b(0x107257 + eax);
  if (m.u8(ebp + 0x30) === 0x20 && m.u8(ebp + 0x8b) === 0xf) return g.b(0x107214 + eax);
  return g.b(0x1071d1 + eax);
}
