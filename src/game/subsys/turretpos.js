// Position targets of a turret (FUN_00074a95's branch 0x74ab9 for a target word that is neither a group
// (0xfb2e) nor a unit (0xef1f): the stat record's +0xe / +0x10 hold a map position) and the search for a
// shootable aim point FUN_0007509f. Static addresses in comments [static: local/le/zed.asm]; the register
// and flag results (CX / DX, CF) are carried as the original leaves them.
import { S } from '../memory.js';
import { setGroupOrderWord } from '../spawn.js';
import { boxRecordPlain, objectBox, terrainClass } from './ordercheck.js';
import { buildingDoorAt, boxRecordAt, outOfRange } from './probe.js';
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

// The branch 0x74ab9 of FUN_00074a95 (CX / DX = the target position, FUN_00074a95 has set [0x13ad0e] = 0).
// Returns { r: 'aim', cx, dx } (CLC: aim at CX / DX), { r: 'stc' } (STC, everything done) or { r: 'lost' } (JMP 0x74db0: the
// caller's target-lost code, a gun or vehicle that cannot shoot there any more).
export function turretPosition(g, ebp, cx, dx) {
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
    g.unsupported(0x74b38, 'position target of a type 0x26 unit (FUN_0007533e)');
    return { r: 'stc' };
  } else {
    path = null;
    if (m.u8(ebp + 0x6f) & 0x10) {
      const b = buildingAt(g, cx, dx, false); // FUN_00028e6e
      if (b && g.b(0xfe91e) === 0 && m.u8(m.u32(g.d(0xf4154) + 0x1e) + 8) === 1) path = 'c45';
    }
    if (path === null) {
      // 0x74bfa: FUN_00028baf with the point left in [0xf3e93] / [0xf3e95]; the compare uses CL of the POPAD-restored ECX
      const door = buildingDoorAt(g, g.w(0xf3e93), g.w(0xf3e95));
      if (door) path = (cx & 0xff) === g.b(0xfe91d) ? 'c45' : 'ce4';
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
  if (path === 'cb4') { g.setb(0x13ad0e, 1); path = 'c45'; } else if (path === 'ccc') { g.setb(0x13ad0e, 0xff); path = 'c45'; }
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
