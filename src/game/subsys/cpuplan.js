// Computer player planning, first half (called from the planning block of FUN_00099740):
// FUN_00096509, FUN_000964ac and FUN_000972b4 with its callees. Static addresses in comments.
// CPU record states (+0x11): 0xff idle, 0 attack target +0xc, 1/3 moving to +0xc, 2 gather,
// 4 reinforce territory +4, 5 fetch a flag object, 6 attack a building, 0xa defend.
// Many routines use the EAX/EBP that FUN_0009a681 leaves even when it sets CF (EAX = 0xb8
// without a leader, else the unit); `leader()` returns both.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { newWaypoint, followPath, dropChains, formationSpot } from './movement.js';
import { groupSum78d2a } from './control.js';
import { splitGroup } from './board.js';
import { mixedBit5 } from './orders.js';
import { unitsInBox } from './fx.js';
import { cpuGroup as group, fn97625 as flagSpotTaken } from './cpuplayer.js'; // FUN_0009a6b9, FUN_00097625
import {
  TERR, TERR_END, UNITS, GROUPS, CPUGRP, findTerritory, cpuRecord, fn9b988, fn46a75, fn97ac6, fn9bfd5,
  removeOrder, fn97af9,
} from '../territory.js';

const u8 = (v) => v & 0xff;
const u16 = (v) => v & 0xffff;
const s8 = (v) => (v << 24) >> 24;
const s16 = (v) => (v << 16) >> 16;
const LIST_T = S(0x1fa774); // territories by value (8 bytes: territory, value), count [0x1fb0f4]
const LIST_R = S(0x1fa974); // candidate CPU records (8 bytes: record, distance), count [0x1fb11c]
const NEIGH = S(0x1fb140); // neighbour territories of FUN_0009bb7a, count [0x143820]
const OBJS = S(0x1b188c);
const OBJTYPES = S(0xd5974);
const BUILD = S(0x17c0d8);
const FLAG_TYPES = [0xc8, 0x271, 0x2d5, 0x307, 0x20d, 0x226, 0x23f, 0x258, 0x339, 0x36b, 0x39d, 0x7d];


// FUN_0009a681 with its register results
function leader(g, rec) {
  const l = g.m.u8(group(g, rec) + 0x13);
  if (l === 0xff) return { cf: true, eax: 0xb8 };
  const u = UNITS + 0xb8 * l;
  return { cf: (g.m.u8(u + 0x31) & 3) !== 1, eax: u };
}

const at = (p, o) => (p + o) >>> 0; // pointer arithmetic on possibly invalid (-1) pointers
// record is active with +0x10 bits 3 and 4 (the common filter)
function ready(m, r) {
  return m.u8(r + 0x15) !== 0 && (m.u8(r + 0x10) & 8) && (m.u8(r + 0x10) & 0x10);
}
function* records(g) {
  for (let n = 0, r = CPUGRP; n < 0xf0; n++, r += 0x16) yield r;
}
function resetRec(m, r, c = false) {
  m.w8(r + 0x11, 0xff);
  m.w32(r + 4, 0xffffffff);
  if (c) m.w32(r + 0xc, 0xffffffff);
}
function order(g, ebp, cmd, x, y, extra) {
  g.setd(0xf4048, ebp);
  g.setb(0xff210, cmd);
  g.setw(0xf3e13, extra);
  g.setw(0xf3e0f, x);
  g.setw(0xf3e11, y);
  fn46a75(g);
}
// 16-bit IMUL squares of (ax - bx) differences, 32-bit sum
const dist2 = (dx, dy) => ((s16(dx) * s16(dx)) + (s16(dy) * s16(dy))) >>> 0;
// flag cell of a territory as pixels + 4 (or the fixed spot (0x50, 0x48) off [0xf3d1f] with +0x18 bit 1)
function flagSpot(g, esi) {
  const m = g.m;
  let ax = (m.u8(esi + 0x12) << 4) + 4;
  let bx = (m.u8(esi + 0x13) << 4) + 4;
  if (m.u8(esi + 0x18) & 2) {
    ax = g.w(0xf3d1f) + 0x50;
    bx = g.w(0xf3d21) + 0x48;
  }
  return [u16(ax), u16(bx)];
}

// FUN_00096509: [0x14384c]/[0x143830] = difficulty-weighted strength surplus/deficit of the
// territories flagged 0x80, when a territory with +0x18 bit 0 exists
export function fn96509(g) {
  const m = g.m;
  g.setd(0x14384c, 0);
  g.setd(0x143830, 0);
  let found = false;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) {
    if (m.u16(esi) !== 0xffff && (m.u8(esi + 0x18) & 1)) { found = true; break; }
  }
  if (!found) return;
  // FUN_000965bc
  g.setb(0x1fb7d6, 0);
  for (let i = 0, esi = TERR, edi = S(0x1fb290); i < 0x40; i++, esi += 0x1e) {
    if (m.u16(esi) === 0xffff || !(m.u8(esi + 0x18) & 0x80)) continue;
    m.w32(edi, esi);
    edi += 4;
    g.setb(0x1fb7d6, g.b(0x1fb7d6) + 1);
  }
  const n = g.b(0x1fb7d6);
  if (n === 0) return;
  let ebx = 0, edx = 0;
  for (let i = 0; i < n; i++) {
    const t = m.u32(S(0x1fb290) + i * 4);
    ebx = (ebx + m.u16(t + 0xa)) >>> 0;
    edx = (edx + m.u16(t + 0xc)) >>> 0;
  }
  g.setd(0x14384c, 0);
  g.setd(0x143830, 0);
  const k = BigInt((g.b(0x17e609) - 0x32) | 0);
  const idiv = (v, site) => { // IMUL EBX; IDIV ECX(100)
    const q = (k * BigInt(v | 0)) / 100n;
    // never #DE (the IDIVs at 0x96596 / 0x965b2): |k| <= 205 (a byte minus 0x32) and v is a difference of sums of at most 64 u16 territory values (|v| <= 4194240),
    // so |q| <= 205 * 4194240 / 100 < 2^31
    if (q > 0x7fffffffn || q < -0x80000000n) return g.unreachableDivide(site, '|k| <= 205, |v| <= 64 * 0xffff');
    return Number(q) >>> 0;
  };
  if (ebx >= edx) {
    ebx = (ebx - edx) >>> 0;
    g.setd(0x14384c, ebx + idiv(ebx, 0x96596));
  } else {
    g.setd(0x143830, idiv(ebx, 0x965b2) + ebx);
  }
}

// FUN_000964ac: strength totals of teams 0/1 over all territories (0xd6a60/0xd6a64) and the
// team-1 lead in percent [0x143858] (half the lead in [0x143378])
export function fn964ac(g) {
  const m = g.m;
  let ebx = 0, edx = 0;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) {
    if (m.s16(esi) < 0) continue;
    ebx = (ebx + m.u16(esi + 0xa)) >>> 0;
    edx = (edx + m.u16(esi + 0xc)) >>> 0;
  }
  g.setd(0xd6a60, ebx);
  g.setd(0xd6a64, edx);
  let eax = (edx - ebx) | 0;
  if (eax < 0 || edx === 0) { g.setd(0x143858, 0); return; }
  eax >>= 1;
  g.setd(0x143378, eax);
  const q = Math.trunc(Math.imul(eax, 100) / (edx | 0)); // IMUL; CDQ; IDIV ECX
  g.setd(0x143858, q);
}

// FUN_0009bb7a: territories sharing a border segment with `esi` -> NEIGH, count [0x143820]
export function neighbours(g, esi) {
  const m = g.m;
  g.setd(0x143820, 0);
  if (esi === 0xffffffff || m.u16(esi) === 0xffff) return 0;
  let edi = NEIGH;
  const add = (ebp) => { m.w32(edi, ebp); edi += 4; g.setd(0x143820, g.d(0x143820) + 1); };
  const w = (p, o) => m.u16(p + o);
  const sw = (p, o) => m.s16(p + o);
  for (let cl = 0x40, ebp = TERR; cl > 0; cl--, ebp += 0x1e) {
    if (w(ebp, 0) === 0xffff || esi === ebp) continue;
    if (w(esi, 0) === w(ebp, 0) || w(esi, 4) === w(ebp, 4)) { // 0x9bc46
      if (w(esi, 2) === w(ebp, 6) || w(esi, 6) === w(ebp, 2)) add(ebp);
      continue;
    }
    if (w(esi, 4) === w(ebp, 0) || w(esi, 0) === w(ebp, 4)) { // 0x9bc30
      if (sw(esi, 6) < sw(ebp, 2) || sw(esi, 2) > sw(ebp, 6)) continue;
      add(ebp);
      continue;
    }
    if (w(esi, 2) === w(ebp, 2) || w(esi, 6) === w(ebp, 6)) { // 0x9bc1b
      if (w(esi, 0) === w(ebp, 4) || w(esi, 4) === w(ebp, 0)) add(ebp);
      continue;
    }
    if (w(esi, 6) === w(ebp, 2) || w(esi, 2) === w(ebp, 6)) { // 0x9bc06
      if (sw(esi, 4) < sw(ebp, 0) || sw(esi, 0) > sw(ebp, 4)) continue;
      add(ebp);
    }
  }
  return g.d(0x143820);
}
const neigh = (g, i) => g.m.u32(NEIGH + i * 4);

// FUN_00097f84: an other ready record in state `al` aiming at `ebx` (+0xc) -> [0x1fb128]
function findAiming(g, al, ebx, esi) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r) || m.u8(r + 0x11) !== al || r === esi || m.u32(r + 0xc) !== ebx) continue;
    g.setd(0x1fb128, r);
    return true;
  }
  return false;
}

// FUN_00097fc5: a ready record in state `al` with +4 = ebx (any with ebx = -1), or null
function findState(g, al, ebx) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r) || m.u8(r + 0x11) !== al) continue;
    if (ebx === 0xffffffff || m.u32(r + 4) === ebx) return r;
  }
  return null;
}

// FUN_000985b0: value of a territory: 2 * strength +0xa + value +0x19, or 1 without strength
function terrValue(g, eax) {
  const m = g.m;
  if (m.u16(eax + 0xa) === 0) return 1;
  return ((m.u16(eax + 0xa) * 2) + m.u32(eax + 0x19)) >>> 0;
}

// FUN_00097b3a: summed strength (+8) of the ready, busy records aiming at territory `eax`
function aimingStrength(g, eax) {
  const m = g.m;
  let edx = 0;
  for (const r of records(g)) {
    if (!ready(m, r)) continue;
    const s = m.u8(r + 0x11);
    if (s === 0xff || s === 4 || s === 5 || m.u32(r + 0xc) !== eax) continue;
    edx = (edx + m.u32(r + 8)) >>> 0;
  }
  return edx;
}

// FUN_00097ed2: strength of the records reinforcing territory `ebx` (+ all boarded leaders)
function reinforcing(g, ebx) {
  const m = g.m;
  let edx = 0;
  for (const r of records(g)) {
    if (m.u8(r + 0x15) === 0) continue;
    const l = leader(g, r);
    if (l.cf) continue;
    if (m.u8(l.eax + 0x79) !== 2) {
      if (!(m.u8(r + 0x10) & 0x10) || !(m.u8(r + 0x10) & 8)) continue;
      if (m.u8(r + 0x11) !== 4 || m.u32(r + 4) !== ebx) continue;
    }
    edx = (edx + m.u32(r + 8)) >>> 0;
  }
  return edx;
}

// FUN_00097f41: the share of territory value +0x19 the attack budget leaves for defence:
// value * (100 - 100 * [0x143844] / ([0x143844] + [0x14383c])) / 100
function defenceNeed(g, eax) {
  let a = Math.imul(g.d(0x143844), 100) >>> 0;
  const edx0 = (a & 0x80000000) ? 0xffffffffn : 0n; // CDQ
  let ebx = (g.d(0x143844) + g.d(0x14383c)) >>> 0;
  if (ebx === 0) ebx = 1;
  let q = ((edx0 << 32n) | BigInt(a)) / BigInt(ebx);
  if (q > 0xffffffffn) return g.divideError(0x97f67, 'defence share: percentage quotient above 32 bits');
  const edx = (100 - Number(q)) >>> 0;
  q = (BigInt(g.m.u32(eax + 0x19)) * BigInt(edx)) / 100n;
  if (q > 0xffffffffn) return g.divideError(0x97f7b, 'defence share: value quotient above 32 bits');
  return Number(q);
}

// FUN_00097f1e: record `esi` reinforces territory `ebx` (state 4) and its group walks there
function reinforce(g, esi, ebx) {
  const m = g.m;
  m.w8(esi + 0x11, 4);
  m.w32(esi + 4, ebx);
  m.w32(esi + 0xc, 0xffffffff);
  fn9b988(g, leader(g, esi).eax, ebx);
}

// FUN_00098205: CF when the group [0xf3f84] is mixed in +0x87 bit 5 or the unit has +0x98 bit 2
function busy(g, ebp) {
  if (mixedBit5(g, g.d(0xf3f84))) return true; // FUN_0007a6aa
  return (g.m.u8(at(ebp, 0x98)) & 4) !== 0;
}

// FUN_000982f3: unless busy (FUN_00098205), the unit drops its chains and, as a member
// (+0x5c > 0, signed), walks back to its formation spot (FUN_000773d5 with the group's +9 bit 0
// set for the call; [0xf3f84] = its group) on a new path (FUN_000607b9, FUN_0007a2d3)
export function backToFormation(g, ebp) {
  const m = g.m;
  if (busy(g, ebp)) return;
  dropChains(g, ebp); // FUN_0007a326
  if (s8(m.u8(ebp + 0x5c)) <= 0) return;
  const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  g.setd(0xf3f84, grp);
  const saved = m.u8(grp + 9);
  m.w8(grp + 9, saved | 1);
  const spot = formationSpot(g, ebp);
  m.w8(g.d(0xf3f84) + 9, saved);
  if (spot.cf) return;
  newWaypoint(g, ebp, spot.ax & 0xffff, spot.bx & 0xffff, true); // FUN_000607b9
  followPath(g, ebp); // FUN_0007a2d3
}

// FUN_000764e4: the last member of the unit's group (CF: none)
function lastMember(g, ebp) {
  const m = g.m;
  let ebx = S(0x1857cb) + ((0x48 * m.u8(at(ebp, 0x5d))) & 0xffff);
  for (let cl = 0x14; cl > 0; cl--, ebx--) {
    if (m.u8(ebx) !== 0xff) return UNITS + ((0xb8 * m.u8(ebx)) & 0xffff);
  }
  return null;
}

// FUN_00098219: walk unit `ebp` (or the last member of its group) to territory `esi`'s flag
function walkToFlag(g, esi, ebp) {
  const m = g.m;
  if (!(m.u8(esi + 0x18) & 2)) {
    const e = lastMember(g, ebp);
    if (e !== null) ebp = e;
  }
  if (busy(g, ebp)) return;
  const [ax, bx] = flagSpot(g, esi);
  if (!(m.u8(ebp + 0x31) & 0x40)) {
    newWaypoint(g, ebp, ax, bx, true); // FUN_000607b9
    if (m.u8(esi + 0x18) & 2) newWaypoint(g, ebp, ax, u16(bx - 0x78), false); // FUN_00060829
    followPath(g, ebp); // FUN_0007a2d3
    if (m.u8(ebp + 0x5c) !== 0xff) {
      m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 4);
      return;
    }
  }
  const r = cpuRecord(g, ebp); // FUN_0009a641
  if (r === 0xffffffff) return;
  m.w8(r + 0x11, 1);
  m.w32(r + 4, m.u32(r));
}

// FUN_0009834c: send unit `ebp` to territory `esi`'s flag, dropping its group's queued order
function sendToFlag(g, esi, ebp) {
  const m = g.m;
  if (busy(g, ebp)) return;
  const [ax, bx] = flagSpot(g, esi);
  removeOrder(g, GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)); // FUN_00096768 / FUN_00096779
  newWaypoint(g, ebp, ax, bx, true);
  followPath(g, ebp);
}

// ---- FUN_00098739: territory list by value ----
function fn98739(g) {
  const m = g.m;
  // FUN_00098898: territories not owned by the CPU and not targeted (state 0/2/1/3)
  g.setd(0x1fb0f4, 0);
  for (let i = 0, esi = TERR, edi = LIST_T; i < 0x40; i++, esi += 0x1e) {
    if (m.u16(esi) === 0xffff || m.u8(esi + 8) === 1) continue;
    if ([0, 2, 1, 3].some((al) => findAiming(g, al, esi, 0xffffffff))) continue; // FUN_000988e6
    let v = m.u32(esi + 0x19);
    if (v & 0x80000000) v = 0;
    m.w32(edi + 4, v);
    m.w32(edi, esi);
    g.setd(0x1fb0f4, g.d(0x1fb0f4) + 1);
    edi += 8;
  }
  // FUN_000987f8: divide by the distance weight from the CPU's home territory
  if (g.b(0x1fb12e) === 0) {
    for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) {
      if (m.u16(esi) === 0xffff || !(m.u8(esi + 0x18) & 1)) continue;
      g.setd(0xf4138, m.u8(esi + 0x12));
      g.setd(0xf413c, m.u8(esi + 0x13));
      break;
    }
    for (let n = g.d(0x1fb0f4), e = LIST_T; n > 0; n--, e += 8) {
      const edi = m.u32(e);
      const a = s8(m.u8(edi + 0x12) - g.b(0xf4138)) >> 2;
      const b = s8(m.u8(edi + 0x13) - g.b(0xf413c)) >> 2;
      let ebx = (a * a) + (b * b);
      if (ebx > 0x3ff) ebx = 0x3ff;
      const w = m.u8((ebx + g.d(0xf4028)) >>> 0);
      if (w === 0) throw new Error('ZED.EXE 0x9888a: divide by zero');
      m.w16(e + 4, Math.floor(m.u16(e + 4) / w));
    }
  }
  // FUN_000987bf: bubble sort, highest value first
  const ch = g.b(0x1fb0f4);
  if (s8(ch) > 1) {
    for (let k = ch; k > 0; k--) {
      for (let cl = u8(ch - 1), e = LIST_T; cl > 0; cl--, e += 8) {
        if (m.u32(e + 4) >= m.u32(e + 0xc)) continue;
        const v = m.u32(e + 0xc); m.w32(e + 0xc, m.u32(e + 4)); m.w32(e + 4, v);
        const t = m.u32(e + 8); m.w32(e + 8, m.u32(e)); m.w32(e, t);
      }
    }
  }
  // FUN_000987a1
  for (let n = g.d(0x1fb0f4), e = LIST_T; n > 0; n--, e += 8) m.w32(e + 4, m.u32(e + 4) & 0xffffffc0);
}

// FUN_00098682: idle ready records whose leader may enter territory `edx` -> LIST_R (CF: none)
function candidates(g, edx) {
  const m = g.m;
  g.setd(0x1fb11c, 0);
  let edi = LIST_R;
  for (const r of records(g)) {
    if (!ready(m, r)) continue;
    if (m.u8(r + 0x11) !== 0xff) continue;
    const f = m.u8(edx + 0x18);
    if (f & 0x20) {
      const l = leader(g, r);
      if (l.cf || m.u8(l.eax + 0x79) === 1) continue;
    }
    if (f & 0x40) {
      const l = leader(g, r);
      if (l.cf) continue;
      const k = m.u8(l.eax + 0x30);
      if (k === 0x20 && m.u8(l.eax + 0x8b) !== 3) continue;
      if (k === 0x22) continue;
      const s = m.u8(l.eax + 0x79);
      if (s === 0x10 || s === 0xf || s === 0) {
        // FUN_00078d2a at 0x9870d takes the EBP the callers leave: the spare unit record
        // (end of the unit table, 0x16dad4) in the oracle's runs of both callers (0x976ed,
        // 0x983bd) [oracle: level 1, planning at pass 1]; its group byte +0x5d is what is read
        if (groupSum78d2a(g, S(0x16dad4)) === 0) continue;
      }
    }
    m.w32(edi, r);
    g.setd(0x1fb11c, g.d(0x1fb11c) + 1);
    edi += 8;
  }
  return g.d(0x1fb11c) === 0;
}

// FUN_000985dc: candidates sorted by the leader's squared distance to territory `esi`
function sortCandidates(g, esi) {
  const m = g.m;
  if ((g.d(0x1fb11c) | 0) <= 1) return;
  for (let n = g.d(0x1fb11c), e = LIST_R; n > 0; n--, e += 8) { // FUN_0009861e
    m.w32(e + 4, 0xffffffff);
    const l = leader(g, m.u32(e));
    if (l.cf) continue;
    m.w32(e + 4, dist2((m.u8(esi + 0x12) << 4) - m.u16(l.eax + 0x2c), (m.u8(esi + 0x13) << 4) - m.u16(l.eax + 0x2e)));
  }
  const ch = g.b(0x1fb11c);
  for (let k = ch; k > 0; k--) {
    for (let cl = u8(ch - 1), e = LIST_R; cl > 0; cl--, e += 8) {
      if (m.u32(e + 4) <= m.u32(e + 0xc)) continue;
      const v = m.u32(e + 0xc); m.w32(e + 0xc, m.u32(e + 4)); m.w32(e + 4, v);
      const t = m.u32(e + 8); m.w32(e + 8, m.u32(e)); m.w32(e, t);
    }
  }
}

// FUN_00098583: number of candidates whose summed strength reaches [0x1fb118] (null: never)
function enough(g) {
  const m = g.m;
  let ecx = g.d(0x1fb11c);
  let dl = 0, edi = 0, esi = LIST_R;
  for (;;) {
    dl = u8(dl + 1);
    edi = (edi + m.u32(m.u32(esi) + 8)) >>> 0;
    if (edi >= g.d(0x1fb118)) return dl;
    esi += 8;
    ecx = (ecx - 1) >>> 0;
    if (ecx === 0) return null;
  }
}

// FUN_000984a2: the first `al` candidates attack territory `esi` (state 0), then FUN_000984f1
function launch(g, esi, al) {
  const m = g.m;
  g.setd(0xf4134, esi);
  let cl = al;
  let e = LIST_R;
  do {
    const r = m.u32(e);
    m.w8(r + 0x11, 0);
    m.w32(r + 4, g.d(0xf4134));
    m.w32(r + 0xc, g.d(0xf4134));
    fn9b988(g, leader(g, r).eax, g.d(0xf4134));
    e += 8;
    cl = u8(cl - 1);
  } while (cl !== 0);
  supportFlag(g, g.d(0xf4134));
}

// FUN_000984f1: for a flag territory, the ready records in its neighbours join the attack
function supportFlag(g, esi) {
  const m = g.m;
  if (!(m.u8(esi + 0x18) & 2)) return;
  g.setd(0xf4134, esi);
  const n = neighbours(g, esi);
  for (let i = 0; i < (n & 0xff || (n ? 0x100 : 0)); i++) {
    const edi = neigh(g, i);
    for (const r of records(g)) {
      if (!ready(m, r) || m.u32(r) !== edi) continue;
      if (m.u8(r + 0x11) === 3 && g.d(0xf4134) === m.u32(r + 0xc)) continue;
      m.w8(r + 0x11, 3);
      m.w32(r + 4, g.d(0xf4134));
      m.w32(r + 0xc, g.d(0xf4134));
      fn9b988(g, leader(g, r).eax, g.d(0xf4134));
    }
  }
}

// FUN_000978db: the reinforcing record (state 4) with the smallest territory value (null: none)
function weakestReinforcer(g) {
  const m = g.m;
  let edx = 0xffffffff, ebx = 0xffffffff;
  for (const r of records(g)) {
    if (!ready(m, r) || m.u8(r + 0x11) !== 4) continue;
    const v = m.u32(m.u32(r + 4) + 0x19);
    if (edx < v) continue;
    edx = v;
    ebx = r;
  }
  return edx === 0xffffffff ? null : ebx;
}

// FUN_000983bc: plan an attack on territory `esi` (CF = false when launched)
function planAttack(g, esi) {
  if (candidates(g, esi)) return true;
  sortCandidates(g, esi);
  // FUN_000983d7
  const m = g.m;
  g.setd(0x1fb118, terrValue(g, esi));
  let al = enough(g);
  if (al !== null) { launch(g, esi, al); return false; }
  const rec = weakestReinforcer(g);
  if (rec === null) return true;
  if (m.u32(m.u32(rec + 4) + 0x19) > m.u32(esi + 0x19)) return true;
  m.w32(LIST_R + ((8 * g.b(0x1fb11c)) & 0xffff), rec); // FUN_00098483
  g.setd(0x1fb11c, g.d(0x1fb11c) + 1);
  al = enough(g);
  if (al === null) return true;
  launch(g, esi, al);
  return false;
}

// FUN_0009839b
function fn9839b(g) {
  const m = g.m;
  for (let n = g.d(0x1fb0f4), e = LIST_T; n > 0; n--, e += 8) planAttack(g, m.u32(e));
}

// FUN_00097a5e: record `rec` gives up: its group walks back into its territory (or stops)
function giveUp(g, rec) {
  const m = g.m;
  const esi = m.u32(rec);
  const ebp = leader(g, rec).eax;
  if (fn97ac6(g, esi, ebp)) order(g, ebp, 1, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), 0);
  else fn9b988(g, ebp, esi);
  m.w8(rec + 0x11, 0xff);
  m.w32(rec + 0xc, 0xffffffff);
  m.w32(rec + 4, 0xffffffff);
  m.w32(rec + 0xc, 0xffffffff);
}

// FUN_0009795b: attackers (state 0) re-check their strength against the target
function fn9795b(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (m.u8(r + 0x15) === 0 || m.u8(r + 0x11) !== 0) continue;
    // FUN_000979f8
    const t = m.u32(r + 0xc);
    const need = terrValue(g, t);
    if (aimingStrength(g, t) < need) {
      fn97af9(g, t);
      if (planAttack(g, t)) {
        const tt = m.u32(r + 0xc);
        for (const q of records(g)) { // FUN_00097a2f
          if (ready(m, q) && m.u32(q + 0xc) === tt) giveUp(g, q);
        }
      }
      continue;
    }
    // FUN_00097986: surplus attackers beyond the need give up
    const eax = m.u32(r + 0xc);
    if (m.u8(eax + 0x18) & 2) continue;
    g.setd(0x1fb118, terrValue(g, eax));
    let ch = 0, edx = 0;
    for (const q of records(g)) {
      if (!ready(m, q)) continue;
      const s = m.u8(q + 0x11);
      if (s === 0xff || s === 4 || s === 5 || m.u32(q + 0xc) !== eax) continue;
      if (ch !== 0) { giveUp(g, q); continue; }
      edx = (edx + m.u32(q + 8)) >>> 0;
      if (edx > g.d(0x1fb118)) ch = 1;
    }
  }
}

// FUN_00097e21: reinforcers whose territory was lost or needs little defence go idle
function fn97e21(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r) || m.u8(r + 0x11) !== 4) continue;
    const ebx = m.u32(r + 4);
    if (m.u8(at(ebx, 8)) !== 1 || (defenceNeed(g, ebx) | 0) < 0x1f4) resetRec(m, r);
  }
}

// FUN_00097e6c: idle records in territory `eax` reinforce it while its defence need lasts
function fn97e6c(g, eax) {
  const m = g.m;
  if (m.u32(eax + 0x19) < 0x1f4) return;
  const ebx = eax;
  let need = defenceNeed(g, ebx);
  if (need === 0) return;
  if (reinforcing(g, ebx) !== 0) return;
  let ch = 0;
  for (const r of records(g)) {
    if (m.u8(r + 0x15) === 0 || m.u32(r) !== ebx) continue;
    if (!(m.u8(r + 0x10) & 8) || !(m.u8(r + 0x10) & 0x10) || m.u8(r + 0x11) !== 0xff) continue;
    if (ch !== 0 && ((need - m.u32(r + 8)) | 0) < 0) {
      reinforce(g, r, ebx);
      return;
    }
    reinforce(g, r, ebx);
    ch = u8(ch + 1);
    need = (need - m.u32(r + 8)) >>> 0;
  }
}

// FUN_00098171: CF when a member of the record's group has +0x87 bit 2 (walking to a flag)
function memberToFlag(g, rec) {
  const m = g.m;
  for (let i = 0, edi = group(g, rec) + 0x13; i < 0x15; i++, edi++) {
    if (m.u8(edi) === 0xff) continue;
    if (m.u8(S(0x162edb) + ((0xb8 * m.u8(edi)) & 0xffff)) & 4) return true;
  }
  return false;
}

// FUN_00098019: capture the flag of the record's own territory when possible (CF: no)
function captureOwn(g, rec) {
  const m = g.m;
  if (m.u8(rec + 0x15) === 0) return true;
  const ebx = m.u32(rec);
  const walk = () => { walkToFlag(g, ebx, leader(g, rec).eax); return true; }; // 0x98107
  if (m.u8(at(ebx, 0x18)) & 2) {
    if (!flagSpotTaken(g, rec)) return walk();
    return false;
  }
  const s = m.u8(rec + 0x11);
  if (s === 1 || s === 0xff || s === 5 || s === 4) return true;
  if (s === 3 && aimingStrength(g, m.u32(rec + 0xc)) !== m.u32(rec + 8)) return true;
  const al = m.u8(ebx + 8);
  if (!(s8(al) > 3) && al === 1) return false;
  for (const r of records(g)) {
    if (m.u8(r + 0x15) !== 0 && r !== rec && m.u32(r) === ebx && m.u8(r + 0x11) === 1) return false;
  }
  if (memberToFlag(g, rec)) return false;
  if (m.u8(ebx + 0x18) & 0x20 && m.u8(leader(g, rec).eax + 0x79) === 1) return false;
  if (m.u8(ebx + 0x18) & 0x40) {
    const ebp = leader(g, rec).eax;
    const k = m.u8(ebp + 0x30);
    if (k === 0x20 && m.u8(ebp + 0x8b) !== 3) return false;
    if (k === 0x22) return false;
    if (k === 4 && groupSum78d2a(g, ebp) === 0) return false;
  }
  // FUN_0009812a: the leader must be within 0x6400 (squared) of the flag cell
  const ebp = leader(g, rec).eax;
  const d = dist2((m.u8(ebx + 0x12) << 4) - m.u16(ebp + 0x2c), (m.u8(ebx + 0x13) << 4) - m.u16(ebp + 0x2e));
  if (d >= 0x6400) return false;
  return walk();
}

export { captureOwn as fn98019 };

// FUN_00097d74: arrival at the target territory
function arrive(g, rec) {
  const m = g.m;
  if (m.u8(rec + 0x15) === 0) return;
  const s = m.u8(rec + 0x11);
  if (![0, 3, 6, 1, 2].includes(s)) return;
  g.setd(0xf4138, m.u32(rec));
  const ebx = m.u32(rec + 0xc);
  if (ebx === 0 || ebx === 0xffffffff) return;
  if (m.u8(ebx + 8) === 1) { // 0x97e01: the target is ours now
    m.w8(rec + 0x11, 0xff);
    const t = m.u32(rec + 0xc);
    fn98a90(g, rec, leader(g, rec).eax);
    fn97e6c(g, t);
    return;
  }
  if (g.d(0xf4138) !== ebx) return;
  if (findState(g, 1, m.u32(rec + 0xc)) !== null) return;
  if (m.u8(group(g, rec) + 0x10) !== 0) return;
  const l = leader(g, rec);
  if (l.cf) return;
  // FUN_000981a9: walk to the flag
  const esi = g.d(0xf4138);
  if (m.u8(esi + 0x18) & 2) walkToFlag(g, esi, l.eax);
  else {
    const ax = (m.u8(esi + 0x12) << 4) + 4;
    const bx = (m.u8(esi + 0x13) << 4) + 4;
    g.setb(0x1436c4, 1);
    order(g, l.eax, 1, ax, bx, 1);
    g.setb(0x1436c4, 0);
  }
  m.w8(rec + 0x11, 1);
  m.w32(rec + 4, m.u32(rec + 0xc));
}

// FUN_00097c1d: records attacking territory `ebx` (state 0, then 2) switch to state 3
function regroupAttack(g, ebx) {
  const m = g.m;
  for (;;) {
    if (!findAiming(g, 0, ebx, 0xffffffff) && !findAiming(g, 2, ebx, 0xffffffff)) return;
    const r = g.d(0x1fb128);
    m.w8(r + 0x11, 3);
    sendToFlag(g, m.u32(r + 0xc), leader(g, r).eax);
  }
}

// FUN_00097c64: attack progress of states 0 and 2
function advance(g, rec) {
  const m = g.m;
  const s = m.u8(rec + 0x11);
  const inNeigh = (t) => {
    const n = neighbours(g, m.u32(rec)) & 0xff;
    for (let i = 0; i < n; i++) if (neigh(g, i) === t) return true;
    return false;
  };
  if (s === 0) {
    // FUN_00097bd7: gathered strength (state 2) reaches the need: everyone goes
    let ebx = 0;
    const t = m.u32(rec + 0xc);
    for (const r of records(g)) {
      if (!ready(m, r) || m.u32(r + 0xc) !== t || m.u8(r + 0x11) !== 2) continue;
      ebx = (ebx + m.u32(r + 8)) >>> 0;
    }
    if (ebx >= terrValue(g, t)) { regroupAttack(g, t); return; }
    if (findAiming(g, 0, t, rec) || findAiming(g, 1, t, rec)) { // 0x97cd9
      if (!inNeigh(m.u32(rec + 0xc))) return;
      const ebp = leader(g, rec).eax;
      g.setb(0x1436c4, 1);
      fn9b988(g, ebp, m.u32(rec));
      g.setb(0x1436c4, 0);
      m.w8(rec + 0x11, 2);
      m.w32(rec + 4, m.u32(rec));
      return;
    }
    if (inNeigh(m.u32(rec + 0xc))) {
      m.w8(rec + 0x11, 3);
      sendToFlag(g, m.u32(rec + 0xc), leader(g, rec).eax);
    }
    return;
  }
  if (s !== 2) return;
  if (findAiming(g, 0, m.u32(rec + 0xc), rec)) return;
  const ebp = leader(g, rec).eax;
  const esi = m.u32(rec + 0xc);
  supportFlag(g, esi);
  g.setb(0x1436c4, 1);
  fn9b988(g, ebp, esi);
  g.setb(0x1436c4, 0);
  m.w8(rec + 0x11, 3);
}

// FUN_00098a90: a leader in a CPU-owned flag territory picks up its flag object (state 5)
export function fn98a90(g, rec, ebp) {
  const m = g.m;
  if (m.u8(at(ebp, 0x79)) === 2) return false;
  if (m.u8(rec + 0x15) === 0 || m.u8(rec + 0x11) === 5) return false;
  for (;;) {
    const r = findState(g, 5, m.u32(rec));
    if (r === null) break;
    const l = leader(g, r);
    if (l.cf) return false;
    const k = m.u8(l.eax + 0x79);
    if (k !== 2 && k !== 1) return false;
    resetRec(m, r, true);
  }
  const s = m.u8(rec + 0x11);
  if (s !== 4 && s !== 0xff && s8(m.u8(group(g, rec) + 0x12)) <= 1) return false;
  if (m.u8(rec + 0x10) & 4) return false;
  if (!(m.u8(rec + 0x10) & 8)) return false;
  const esi = m.u32(rec);
  if (!(m.u8(at(esi, 0x18)) & 0x10)) return false;
  if (m.u8(at(esi, 8)) !== 1) return false;
  if (!fn9bfd5(g, esi)) return false;
  const al = g.b(0x1fb7d4);
  const edi = g.d(0x1fb13c);
  if (al & 1) {
    if (m.u8(ebp + 0x79) === 1) return false;
    if (!(al & 2)) return false;
  }
  if (m.u8(ebp + 0x79) === 1) return false;
  if ((m.u8(edi + 0x1a) & 1) && m.u8(ebp + 0x79) !== 3 && groupSum78d2a(g, ebp) === 0) return false;
  // 0x98b77: one unit split off the leader's group (FUN_00075bdb, CL = 1; the leader itself
  // when that fails) is sent to the flag object edi (command 1, FUN_00046a75); its CPU record
  // gets +0x10 |= 4, +0x11 = 5, +4 = its territory (FUN_0009c1c5, CF not checked), +0x10 |= 0x18
  const split = splitGroup(g, (GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0, 1);
  const u = split === null ? ebp : split;
  g.setw(0xf3e0f, m.u16(edi));
  g.setw(0xf3e11, m.u16(edi + 2));
  g.setd(0xf4048, u);
  g.setb(0xff210, 1);
  g.setw(0xf3e13, 0);
  fn46a75(g);
  const crec = cpuRecord(g, u); // FUN_0009a641
  // FUN_0009a641's -1 (no record) is written through as the original does: the bytes at the
  // 32-bit wrapped linear addresses 0xf, 0x10, 0x3 (a dword) in low DOS memory [static]
  const lin = (o) => (crec + o) >>> 0;
  m.w8(lin(0x10), m.u8(lin(0x10)) | 4);
  m.w8(lin(0x11), 5);
  m.w32(lin(4), findTerritory(g, m.u16(u + 0x2c), m.u16(u + 0x2e)));
  m.w8(lin(0x10), m.u8(lin(0x10)) | 0x18);
  return true;
}

// FUN_00097b88: per ready record: arrival, own flag, attack progress, flag pickup
function fn97b88(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r)) continue;
    arrive(g, r);
    captureOwn(g, r);
    advance(g, r);
    fn98a90(g, r, leader(g, r).eax);
  }
}

// FUN_00098d5d: attackers inside an enemy territory with enemy units attack its building
function fn98d5d(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r)) continue;
    const s = m.u8(r + 0x11);
    if (s !== 1 && s !== 3) continue;
    const t = m.u32(r);
    if (t !== m.u32(r + 0xc) || (m.u8(at(t, 0x18)) & 3)) continue;
    const l = leader(g, r).eax;
    const k = m.u8(l + 0x79), kind = m.u8(l + 0x30);
    if (k === 0 || k === 0x10) {
      if (groupSum78d2a(g, l) === 0) continue;
    } else if (!(k === 0xf || k === 3 || [0x1e, 6, 0x1a, 0x19, 0x1b, 0x18].includes(kind))) continue;
    if (m.u8(t + 8) !== 0 || m.u16(t + 0xa) === 0) continue;
    const x0 = ((m.u8(t + 0x12) << 4) - 0x40) | 0, y0 = ((m.u8(t + 0x13) << 4) - 0x40) | 0;
    g.setd(0xf4138, x0); g.setd(0xf413c, y0); g.setd(0xf4140, x0 + 0x80); g.setd(0xf4144, y0 + 0x80);
    unitsInBox(g, x0, y0, x0 + 0x80, y0 + 0x80); // FUN_0006381d
    let bl = 0;
    for (let edx = S(0x1b0f95); m.u8(edx) !== 0xff; edx++) {
      const u = UNITS + ((0xb8 * m.u8(edx)) & 0xffff);
      if ((m.u8(u + 0x31) & 3) === 1) continue;
      const x = m.u16(u + 0x2c), y = m.u16(u + 0x2e);
      if (x < (g.d(0xf4138) | 0) || x > (g.d(0xf4140) | 0) || y < (g.d(0xf413c) | 0) || y > (g.d(0xf4144) | 0)) continue;
      bl = u8(bl + 1);
    }
    if (bl === 0) continue;
    for (let n = 0x23, b = BUILD; n > 0; n--, b += 0x50) {
      if (m.s16(b) < 0 || m.s8(b + 4) < 0 || m.u32(b + 0x1e) !== t) continue;
      // FUN_00098f0a: command 5 (attack) on the building's target point
      const e = S(0xd6120) + ((0x4a * m.u8(b + 4)) & 0xffff);
      g.setd(0xf4048, leader(g, r).eax);
      g.setb(0xff210, 5);
      g.setw(0xf3e0f, 0xd80);
      g.setw(0xf3e11, m.u8(e + 0x32) + m.u16(b));
      g.setw(0xf3e13, m.u8(e + 0x33) + m.u16(b + 2));
      fn46a75(g);
      m.w8(r + 0x11, 6);
      break;
    }
  }
}

// FUN_00097923: flag fetchers (state 5) give up when their territory holds no flag object
function fn97923(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (m.u8(r + 0x15) === 0 || m.u8(r + 0x11) !== 5) continue;
    if (fn9bfd5(g, m.u32(r + 4)) && (g.b(0x1fb7d4) & 2)) continue;
    m.w8(r + 0x11, 0xff);
    m.w32(r + 4, 0xffffffff);
  }
}

// FUN_00097720: records whose group stands still (no path, no group or queued order) for
// three plannings go idle
function fn97720(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (m.u8(r + 0x15) === 0 || !(m.u8(r + 0x10) & 8)) continue;
    const s = m.u8(r + 0x11);
    if (s !== 7 && !(m.u8(r + 0x10) & 0x10)) continue;
    const stop = () => m.w8(r + 0x14, 0);
    if (s === 0xff || s === 2) { stop(); continue; }
    const grp = group(g, r);
    if (m.u8(grp + 0x3a) !== 0 || queued(g, grp)) { stop(); continue; }
    const l = leader(g, r);
    if (l.cf) continue;
    const p = l.eax + ((m.u8(l.eax + 0x31) & 0x20) ? 0xc : 0x14);
    if (m.u32(p) !== 0) { stop(); continue; }
    m.w8(r + 0x14, m.u8(r + 0x14) + 1);
    if (m.u8(r + 0x14) < 3) continue;
    resetRec(m, r, true);
    stop();
  }
}

// FUN_0009679b: CF when the computer queue 0xd6a68 holds an order for group `eax`
function queued(g, eax) {
  const m = g.m;
  for (let n = 0, esi = S(0xd6a68); n < 0xf0; n++, esi += 0x10) {
    if (m.u8(esi + 0xe) !== 0xff && m.u32(esi + 4) === eax) return true;
  }
  return false;
}

// FUN_000982a9: units walking to a flag (+0x87 bit 2) that stand in CPU territory regroup
function fn982a9(g) {
  const m = g.m;
  for (let n = 0, ebp = UNITS; n < 0xf0; n++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x87) & 4) || !(m.u8(ebp + 0x31) & 4)) continue;
    const esi = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    if (m.u8(esi + 8) !== 1) continue;
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xfb);
    // FUN_000982f3
    if (busy(g, ebp)) continue;
    dropChains(g, ebp); // FUN_0007a326
    if (s8(m.u8(ebp + 0x5c)) <= 0) continue;
    const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    g.setd(0xf3f84, grp);
    const dl = m.u8(grp + 9);
    m.w8(grp + 9, dl | 1);
    const spot = formationSpot(g, ebp); // FUN_000773d5
    m.w8(g.d(0xf3f84) + 9, dl);
    if (spot.cf) continue;
    newWaypoint(g, ebp, spot.ax, spot.bx, true);
    followPath(g, ebp);
  }
}

// FUN_000976a5: the first CPU territory needing defence beyond its reinforcements gets the
// nearest idle records (FUN_000976eb)
function fn976a5(g) {
  const m = g.m;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) {
    if (m.u8(esi + 8) !== 1 || (m.u8(esi + 0x18) & 3)) continue;
    const edx = reinforcing(g, esi);
    const ebx = defenceNeed(g, esi);
    if (ebx < 0x1f4 || edx > ebx) continue;
    const v = (ebx - edx) >>> 0;
    // FUN_000976eb
    candidates(g, esi);
    if (g.d(0x1fb11c) === 0) return;
    sortCandidates(g, esi);
    g.setd(0x1fb118, v);
    if (enough(g) === null) return;
    reinforce(g, m.u32(LIST_R), esi);
    return;
  }
}

// FUN_0009743d: idle leaders on foot fetch the nearest flag object (FUN_0009748e); stops at
// the first leader that finds none
function fn9743d(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r) || m.u8(r + 0x11) !== 0xff) continue;
    const l = leader(g, r);
    if (l.cf) continue;
    const k = m.u8(l.eax + 0x79);
    if (k !== 0 && k !== 0xf && k !== 3 && k !== 0x10) continue;
    if (!fetchFlag(g, l.eax)) return;
  }
}

// FUN_0009748e: order leader `ebp` to the nearest free flag object (CF = false when ordered)
function fetchFlag(g, ebp) {
  const m = g.m;
  g.setd(0x1fb124, 0xffffffff);
  for (let n = 0, esi = OBJS; n < 0xc8; n++, esi += 0x28) {
    if (m.s16(esi) < 0 || (m.u8(esi + 0xd) & 1) || (m.u8(esi + 0x1a) & 1)) continue;
    if (!FLAG_TYPES.includes((m.u32(esi + 4) - OBJTYPES) >>> 0)) continue;
    const ebx = findTerritory(g, m.u16(esi), m.u16(esi + 2));
    if (findState(g, 5, ebx) !== null) continue;
    if (!(m.u8(ebx + 0x1d) & 1) && !(rand(g, 0x97544) & 1)) continue;
    const d = dist2(m.u16(ebp + 0x2c) - m.u16(esi), m.u16(ebp + 0x2e) - m.u16(esi + 2));
    if (d >= g.d(0x1fb124)) continue;
    g.setd(0x1fb124, d);
    g.setd(0x1fb120, esi);
  }
  if (g.d(0x1fb124) === 0xffffffff) return false;
  const esi = g.d(0x1fb120);
  const ax = m.u16(esi), bx = m.u16(esi + 2);
  g.setw(0xf3e0f, ax);
  g.setw(0xf3e11, bx);
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 1);
  g.setw(0xf3e13, 0);
  const t = findTerritory(g, ax, bx);
  const r = cpuRecord(g, ebp);
  if (r === 0xffffffff) return false;
  m.w32(r + 4, t);
  m.w8(r + 0x11, 5);
  fn46a75(g);
  return true;
}

// FUN_000972f1: idle records in a territory whose neighbours are all ours move on to defend
// a CPU territory at the front (state 0xa) after two plannings
function fn972f1(g) {
  const m = g.m;
  for (const r of records(g)) {
    if (!ready(m, r)) continue;
    const zero = () => m.w8(r + 0x12, 0);
    if (m.u8(r + 0x11) !== 0xff) { zero(); continue; }
    const n = neighbours(g, m.u32(r));
    let all = true;
    for (let i = 0; i < (n & 0xff); i++) if (m.u8(neigh(g, i) + 8) !== 1) { all = false; break; }
    if (!all) { zero(); continue; }
    const l = leader(g, r);
    if (l.cf) return;
    const grp = GROUPS + ((0x48 * m.u8(l.eax + 0x5d)) & 0xffff);
    if (m.u8(grp + 0x3a) !== 0) continue;
    if (queued(g, grp)) { zero(); continue; }
    m.w8(r + 0x12, m.u8(r + 0x12) + 1);
    if (m.u8(r + 0x12) < 2) continue;
    const t = frontTerritory(g, l.eax);
    if (t === null) continue;
    m.w8(r + 0x12, 0);
    m.w8(r + 0x11, 0xa);
    m.w32(r + 0xc, t);
  }
}

// FUN_000973a7: order leader `ebp` to the first CPU territory bordering a foreign one
function frontTerritory(g, ebp) {
  const m = g.m;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) {
    if (m.u8(esi + 8) !== 1 || (m.u8(esi + 0x18) & 3)) continue;
    if (fn97ac6(g, esi, ebp)) continue;
    const n = neighbours(g, esi);
    for (let k = 0; k < n; k++) {
      if (m.u8(neigh(g, k) + 8) === 1) continue;
      order(g, ebp, 1, (m.u8(esi + 0x12) << 4) + 8, (m.u8(esi + 0x13) << 4) + 8, 0);
      return esi;
    }
  }
  return null;
}

// FUN_000972b4
export function fn972b4(g) {
  fn98739(g);
  fn9839b(g);
  fn9795b(g);
  fn97e21(g);
  fn97b88(g);
  fn98d5d(g);
  fn97923(g);
  fn97720(g);
  fn982a9(g);
  fn976a5(g);
  fn9743d(g);
  fn972f1(g);
}
