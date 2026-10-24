// Position targets of a turret (FUN_00074a95's branch 0x74ab9 for a target word that is neither a group
// (0xfb2e) nor a unit (0xef1f): the stat record's +0xe / +0x10 hold a map position) and the search for a
// shootable aim point FUN_0007509f. Static addresses in comments [static: local/le/zed.asm]; the register
// and flag results (CX / DX, CF) are carried as the original leaves them.
import { S } from '../memory.js';
import { setGroupOrderWord } from '../spawn.js';
import { boxRecordPlain, objectBox, terrainClass } from './ordercheck.js';
import { buildingDoorAt, boxRecordAt, outOfRange, objectNear } from './probe.js';
import { buildingAt } from './unitsprites.js';
import { goSpeech } from './attackorder.js';
import { dropChains } from './movement.js';
import { recoilStart } from './vehicles.js';
import { randRange } from './fxcommon.js';
import { cover } from '../cover.js';

const s32 = (v) => v | 0;
const TABLE = 0x13aa84; // 9 offset pairs (dwords): the 3 x 3 neighbourhood in 16-pixel steps, (0, 0) in the middle

// FUN_000755b8 (PUSHAD): CF (true) = the point (ax, bx) is unusable for the unit: terrain class 0 for it
// (FUN_00019e97) or out of weapon range (FUN_0005885a)
function pointUnusable(g, ebp, ax, bx) {
  ax &= 0xffff;
  bx &= 0xffff;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  if (terrainClass(g, ebp, ax, bx) === 0) return true;
  return outOfRange(g, ebp);
}

// FUN_0007509f (EBP = the unit, AX / BX = the wanted point). CF (true) = an aim point was found: [0xf4140] /
// [0xf4144] hold it (ECX / EDX of the return); false = none (CLC, the registers are the caller's)
export function aimPointSearch(g, ebp, ax, bx) {
  const m = g.m;
  ax &= 0xffff;
  bx &= 0xffff;
  g.setd(0xf4138, ax);
  g.setd(0xf413c, bx);
  g.setd(0xf4140, ax);
  g.setd(0xf4144, bx);
  const found = () => {
    // 0x751b2: the shot record list of the pass (8 bytes: unit, x, y)
    let esi = g.d(0x1cd2ac);
    if (s32(esi - S(0x1cceac)) < 0x400) {
      m.w32(esi, ebp);
      m.w16(esi + 4, g.d(0xf4140) & 0xffff);
      m.w16(esi + 6, g.d(0xf4144) & 0xffff);
      esi += 8;
    }
    g.setd(0x1cd2ac, esi);
    return true;
  };
  if (m.u8(ebp + 0x67) & 0x20) { cover('search:flag'); return found(); }
  if (boxRecordPlain(g, ax, bx)) { cover('search:box'); return found(); } // FUN_0002ac6c
  if (!pointUnusable(g, ebp, ax, bx)) { cover('search:direct'); return found(); }
  // one random neighbour first (FUN_0006f2ec with BX = 0, CX = 8)
  const r = randRange(g, 0, 8) & 0xf;
  let ex = (m.u32(S(TABLE) + r * 8) + ax) >>> 0, ey = (m.u32(S(TABLE) + r * 8 + 4) + bx) >>> 0;
  g.setd(0xf4140, ex);
  g.setd(0xf4144, ey);
  if (!pointUnusable(g, ebp, ex, ey)) { cover('search:random'); return found(); }
  for (let i = 0; i < 9; i++) {
    const dx = m.u32(S(TABLE) + i * 8), dy = m.u32(S(TABLE) + i * 8 + 4);
    ex = (dx + ax) >>> 0;
    ey = (dy + bx) >>> 0;
    g.setd(0xf4140, ex);
    g.setd(0xf4144, ey);
    if (dx === 0 && dy === 0) {
      if (!pointUnusable(g, ebp, ex, ey)) { cover('search:loop0'); return found(); }
      continue;
    }
    // one range step less (+0x71 for kinds 3 / 0xf, else the stat record's +5)
    const k = m.u8(ebp + 0x79);
    const rb = k === 3 || k === 0xf ? ebp + 0x71 : m.u32(ebp + 8) + 5;
    m.w8(rb, (m.u8(rb) - 1) & 0xff);
    const bad = pointUnusable(g, ebp, ex, ey);
    m.w8(rb, (m.u8(rb) + 1) & 0xff);
    if (!bad) { cover('search:loop'); return found(); }
  }
  goSpeech(g, ebp); // FUN_000461d8
  g.setd(0xf4140, ax);
  g.setd(0xf4144, bx);
  if (objectBox(g, ax, bx)) { cover('search:end-object'); return found(); } // FUN_00049557
  cover('search:none');
  return false;
}

// FUN_00060098 (EBP = the unit, CX / DX = a map point): CF = the point is 32 cells (squared, in 16-pixel cells, 8-bit squares) or more away
function farCell(g, ebp, cx, dx) {
  const m = g.m;
  const sar4 = (v) => (((v << 16) >> 16) >> 4) & 0xffff;
  const sq = (v) => { const a = (v << 24) >> 24; return (a * a) & 0xffff; };
  const bx = (sq(sar4((m.u16(ebp + 0x2c) - cx) & 0xffff)) + sq(sar4((m.u16(ebp + 0x2e) - dx) & 0xffff))) & 0xffff;
  return ((bx << 16) >> 16) >= 0x400;
}

// FUN_000754c6: CF = no object near (AX, BX), as FUN_000754da gives (the callers read it inverted)
const noObjectNear = (g, ax, bx) => objectNear(g, ax & 0xffff, bx & 0xffff) === null;

// FUN_0007533e (EBP = a type 0x26 unit, AX / BX = the target): the point where an object is near, searched around the target: the target
// itself, one random offset of the 25 of table 0x13aacc (the unit stat record's +5 is lowered by 5 around the range check FUN_00060098,
// which does not read it), then the 25 offsets in order. The result point stays in [0xf4140] / [0xf4144]. CF (true) = found / the unit
// carries +0x67 bit 5; false = none (the offsets ran out or one is too far)
function aimPoint26(g, ebp, ax, bx) {
  const m = g.m;
  ax &= 0xffff;
  bx &= 0xffff;
  g.setd(0xf4138, ax);
  g.setd(0xf413c, bx);
  g.setd(0xf4140, ax);
  g.setd(0xf4144, bx);
  if (m.u8(ebp + 0x67) & 0x20) return true;
  if (!noObjectNear(g, ax, bx)) { cover('aimPoint26:target'); return true; }
  const esi0 = randRange(g, 0, 0x18) & 0x1f;
  let ex = g.d(0x13aacc + esi0 * 8), ey = g.d(0x13aad0 + esi0 * 8);
  let skipCheck = ex === 0 && ey === 0;
  if (!skipCheck && farCell(g, ebp, ex & 0xffff, ey & 0xffff)) skipCheck = false;
  else skipCheck = true;
  if (skipCheck) {
    // 0x753c5: the random offset on the target
    const px = (ex + g.d(0xf4138)) >>> 0, py = (ey + g.d(0xf413c)) >>> 0;
    g.setd(0xf4140, px);
    g.setd(0xf4144, py);
    const sx = g.d(0xf4138), sy = g.d(0xf413c);
    const none = noObjectNear(g, px, py);
    g.setd(0xf413c, sy);
    g.setd(0xf4138, sx);
    if (!none) { cover('aimPoint26:random'); return true; }
  }
  // 0x753fb: the offsets in order
  for (let cl = 0x19, esi = 0x13aacc; cl > 0; cl--, esi += 8) {
    ex = g.d(esi);
    ey = g.d(esi + 4);
    const px = (ex + g.d(0xf4138)) >>> 0, py = (ey + g.d(0xf413c)) >>> 0;
    g.setd(0xf4140, px);
    g.setd(0xf4144, py);
    if (g.d(esi) === 0 && g.d(esi + 4) === 0) {
      if (!noObjectNear(g, px, py)) { cover('aimPoint26:search'); return true; }
      continue;
    }
    if (farCell(g, ebp, px & 0xffff, py & 0xffff)) { cover('aimPoint26:far'); return false; } // 0x75467: CLC
    if (!noObjectNear(g, px, py)) { cover('aimPoint26:search'); return true; }
  }
  cover('aimPoint26:none');
  return false;
}

// The branch 0x74ab9 of FUN_00074a95 (CX / DX = the target position, FUN_00074a95 has set [0x13ad0e] = 0).
// Returns { r: 'aim', cx, dx } (CLC: aim at CX / DX), { r: 'stc' } (STC, everything done) or { r: 'lost' } (JMP 0x74db0: the
// caller's target-lost code, a gun or vehicle that cannot shoot there any more).
export function turretPosition(g, ebp, cx, dx, ax = 0, bx = 0) {
  const m = g.m;
  const t = m.u8(ebp + 0x30);
  if (t === 6 || t === 0x19 || t === 0x1e) recoilStart(g, ebp); // FUN_00057b13
  g.setw(0xf3e93, cx);
  g.setw(0xf3e95, dx);
  if (outOfRange(g, ebp)) { cover('turretPos:range'); return { r: 'aim', cx, dx }; } // 0x74aef JC 0x74d1f
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x10);
  let path; // 'ce4' fire, 'c45' the order is over (with [0x13ad0e] set by the entry)
  if (m.u8(ebp + 0xad) !== 0xff) {
    path = objectBox(g, g.w(0xf3e93), g.w(0xf3e95)) ? 'ce4' : 'ccc';
  } else if (boxRecordAt(g, cx, dx) !== null) { // FUN_0002acb0
    path = 'cb4';
  } else if (t === 0x26) {
    // 0x74b38: type 0x26: the target +0x28 = 0x2084 (an object near the point): FUN_0007533e looks for a point near it from which an
    // object can be reached: found (CF) the point can be shot at (0x74ce4, CX / DX = the point), else the order is over (0x74cc0,
    // [0x13ad13] = 2); a building record: none at the point: the order is over, undamaged (+0x1a <= +0x1c, signed): [0x13ad0e] = 2
    // and over, damaged: shoot at it unless the unit is in state +0x6f bit 4 and the building's type byte +8 is not 1 (0xff, over)
    if (m.u32(ebp + 0x28) === 0x2084) {
      g.setw(0xf3e93, cx);
      g.setw(0xf3e95, dx);
      const r = aimPoint26(g, ebp, cx, dx);
      cx = g.d(0xf4140) & 0xffff;
      dx = g.d(0xf4144) & 0xffff;
      path = r ? 'ce4' : 'cc0';
    } else if (buildingAt(g, cx, dx, false) === null) { // FUN_00028e6e
      path = 'c45';
    } else {
      const rec = g.d(0xf4154);
      g.setb(0xf3e93, m.u8(m.u32(rec + 0x1e) + 8));
      if (m.s16(rec + 0x1a) <= m.s16(rec + 0x1c)) path = 'cc0';
      else if (!(m.u8(ebp + 0x6f) & 0x10)) path = 'ce4';
      else path = g.b(0xf3e93) !== 1 ? 'ccc' : 'ce4';
    }
    cover('turretPos26:' + path);
  } else {
    path = null;
    if (m.u8(ebp + 0x6f) & 0x10) {
      const b = buildingAt(g, cx, dx, false); // FUN_00028e6e
      if (b && g.b(0xfe91e) === 0 && m.u8(m.u32(g.d(0xf4154) + 0x1e) + 8) === 1) path = 'c45';
    }
    if (path === null) {
      // 0x74bfa: FUN_00028baf takes the point from the caller's AX / BX (it stores them in [0xf3e93] / [0xf3e95] itself; the registers are
      // the entry's: FUN_00057b13 and the probes before it are PUSHAD / POPAD or leave EAX / EBX alone) [static, oracle attack15: a jeep at a
      // repair bay's door finds the door at ITS position, 0x7509f is not reached]; the compare uses CL of the POPAD-restored ECX
      const door = buildingDoorAt(g, ax & 0xffff, bx & 0xffff);
      if (door) { cover('turretPos:door'); path = (cx & 0xff) === g.b(0xfe91d) ? 'c45' : 'ce4'; }
      else {
        // 0x74c10: FUN_0007509f with AX / BX = the target, ECX / EDX = the unit's position
        g.setw(0xf3e93, cx);
        g.setw(0xf3e95, dx);
        const ux = m.u16(ebp + 0x2c), uy = m.u16(ebp + 0x2e);
        if (aimPointSearch(g, ebp, cx, dx)) {
          cover('turretPos:search');
          path = 'ce4';
          cx = g.d(0xf4140) & 0xffff;
          dx = g.d(0xf4144) & 0xffff;
        } else if (buildingAt(g, ux, uy, true)) { // FUN_00028f3f at the unit's own position
          g.setb(0x13ad0e, 3);
          path = 'c45';
        } else path = 'c45';
      }
    }
  }
  cover('turretPos:' + path + (cx !== undefined ? '' : ''));
  if (path === 'cb4') { g.setb(0x13ad0e, 1); path = 'c45'; } else if (path === 'ccc') { g.setb(0x13ad0e, 0xff); path = 'c45'; } else if (path === 'cc0') { g.setb(0x13ad0e, 2); path = 'c45'; }
  if (path === 'c45') {
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
    m.w8(ebp + 0x5a, 0);
    if (g.b(0x13ad0e) === 1) {
      const ebx = g.d(0xf3f84);
      m.w8(ebx + 0x3a, 0);
      m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
      setGroupOrderWord(g, ebp); // FUN_00069da3
    }
    if (m.u8(ebp + 0x79) === 2) return { r: 'lost' }; // 0x74c96 JZ 0x74db0
    const ebx = m.u32(ebp + 8);
    m.w8(ebx + 0x17, m.u8(ebx + 0x17) & 0xfe);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
    dropChains(g, ebp); // FUN_0007a326
    return { r: 'stc' };
  }
  // 0x74ce4: the point can be shot at
  const edi = m.u32(ebp + 8);
  if (m.u8(ebp + 0x79) !== 2 && !(m.u8(edi + 0x17) & 1)) return { r: 'aim', cx, dx };
  if (outOfRange(g, ebp)) return { r: 'lost' }; // 0x74cf6: FUN_0005885a on the point left in [0xf3e93] / [0xf3e95]
  const ebx = m.u32(ebp + 8);
  m.w8(ebx + 0x17, m.u8(ebx + 0x17) & 0xfe);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xbf);
  dropChains(g, ebp);
  return { r: 'aim', cx, dx };
}
