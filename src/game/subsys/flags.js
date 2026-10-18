// Terrain handlers of the unit map-position update (table 0x13b624, called from FUN_00077c48
// for terrain classes 0x64..): the flag (class 0x6a, map cell 0x23, FUN_00078390) with the
// territory capture, and the pickup crates (class 0x6b, map cell 0x24, FUN_000780d9).
// Static addresses in comments; CF returns become booleans.
import { S } from '../memory.js';
import { findTerritory, TERR_END, fn2b533, fn2b263 } from '../territory.js';
import { fn368cc } from '../screen-panel.js';
import { speechRequest } from './speech.js';
import { gunCount } from './panel.js';
import { productionTime } from './draw.js';
import { updateRecords } from './cpuplayer.js';
import { dropChains, regroup } from './movement.js';
import { stopUnit } from './orders.js';
import { findEnemyUnit } from './targeting.js';
import { groupSum95, releaseObject } from './walk.js';

const UNITS = S(0x162e54);
const UNIT_END = S(0x16dad4);
const OBJS = S(0x1b188c);
const BUILD = S(0x17c0d8);
const CPUGRP = S(0x17e734);
const s16 = (v) => (v << 16) >> 16;
const w16 = (v) => v & 0xffff;

// FUN_00046324 / 46428 / 46468 / 464a8: speech request (mode 4) about unit ebp of the local
// player's team (0xfe91d): 0x831 flag taken, 0x833, 0x834, 0x835 crate picked up
function teamMessage(g, ebp, code) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  if ((g.m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) return;
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, code);
}

// ---------------------------------------------------------------------------------------
// FUN_00078390 (class 0x6a): a unit standing on the flag of a territory (FUN_0009c1c5) that its
// team does not own and whose +0x16 is at most 0x1d3 captures it. The handler returns AL = 0.
export function flagCell(g, ebp) {
  const m = g.m;
  if (ebp === UNIT_END) return;
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 4);
  freePassengers(g, ebp);
  const esi = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  if (esi === TERR_END) return;
  if (m.s16(esi + 0x16) > 0x1d3) return;
  g.setb(0x10cc46, m.u8(esi + 8));
  const team = m.u8(ebp + 0x31) & 3;
  if (team === m.u8(esi + 8)) return;
  // 0x783da: capture
  g.setb(0x11d5d2, 1);
  transferBuildings(g, esi, team);
  m.w8(esi + 8, team);
  if (team === g.b(0xfe91d)) teamMessage(g, ebp, 0x831);
  else {
    g.setb(0x1fb12e, 1);
    if (g.b(0x10cc46) !== 4 && g.b(0xfe91d) === g.b(0x10cc46)) {
      g.unsupported(0x78411, 'flag lost by the local player: FUN_00046364 (FUN_000463b2, sample FUN_000238b3)');
    }
  }
  m.w16(esi + 0x16, 0x1fe);
  freeCpuTargets(g, esi);
  updateRecords(g); // FUN_0009bb0f
  fn2b533(g); // flags list (0x1e58ed is set: no new flag objects)
  fn2b263(g); // border markers
  fn368cc(g); // zone maps
  releaseZoneObjects(g, esi);
  salute(g, ebp);
  if (m.u8(ebp + 0x5b) === 5 && m.u16(ebp + 0x36) !== 0xffff) {
    releaseObject(g, ebp, OBJS + 0x28 * m.u8(ebp + 0x36));
    m.w8(ebp + 0x5b, 0);
    m.w16(ebp + 0x36, 0);
    if (m.u8(ebp + 0x5c) !== 0xff) dropChains(g, ebp);
  }
}

// FUN_000784bb: units of the same team inside a vehicle (+0x87 bit 2) in the territory of the
// unit's position leave that state (+0x87 bit 2 cleared, then FUN_000982f3 unless the unit
// itself is of kind 2)
function freePassengers(g, ebp) {
  const m = g.m;
  const ebx = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  if (ebx === TERR_END) return;
  const dl = m.u8(ebp + 0x31) & 3;
  for (let i = 0; i < 0xf0; i++) {
    const edi = UNITS + i * 0xb8;
    const al = m.u8(edi + 0x31);
    if (!(al & 4) || (al & 3) !== dl || !(m.u8(edi + 0x87) & 4)) continue;
    if (findTerritory(g, m.u16(edi + 0x2c), m.u16(edi + 0x2e)) !== ebx) continue;
    m.w8(edi + 0x87, m.u8(edi + 0x87) & 0xfb);
    if (m.u8(ebp + 0x79) !== 2) g.unsupported(0x7851b, 'flag: unit inside a vehicle leaves it (FUN_000982f3)');
  }
}

// FUN_000279e0: territory esi changes to team al. If the team's number of queued items
// (FUN_00027985) grows beyond its limit ([0x17e730], 0x63 with [0xfe91e]) the excess queue
// entries of its buildings in esi are dropped; then idle buildings there (+0x4b and +7 = 0xff)
// of kinds 1 (fort, item [0xf3d7b]) and 2/4 (factory, item [0xf3d79]) start producing
// (FUN_000416a1 / FUN_00041710, identical code).
function transferBuildings(g, esi, al) {
  const m = g.m;
  let dl = gunCount(g, al) & 0xff;
  m.w8(esi + 8, al);
  let cl = gunCount(g, al) & 0xff;
  cl = (cl - dl) & 0xff;
  let trim = false;
  if (cl !== 0) {
    dl = (dl + g.b(0xfe934 + al)) & 0xff;
    const lim = g.b(0xfe91e) === 0 ? g.b(0x17e730) : 0x63;
    if (dl >= lim) { dl = 0xff; trim = true; } else {
      dl = (dl + cl) & 0xff;
      const d = (dl - lim) & 0xff;
      dl = d;
      trim = d !== 0 && !(d & 0x80);
    }
  }
  if (trim) { // 0x27a44
    for (let n = 0, ebp = BUILD; n < 0x23; n++, ebp += 0x50) {
      if (m.u8(ebp + 4) === 0xff || m.u16(ebp + 0x1c) === 0) continue;
      const edi = m.u32(ebp + 0x1e);
      if (edi !== esi || al !== m.u8(edi + 8) || m.u8(ebp + 0x4b) === 0xff) continue;
      m.w16(ebp + 0x4b, m.u16(ebp + 0x4c));
      m.w8(ebp + 0x4d, m.u8(ebp + 0x4e));
      m.w8(ebp + 0x4e, 0xff);
      dl = (dl - 1) & 0xff;
      if (dl === 0) break;
    }
  }
  for (let n = 0, ebp = BUILD; n < 0x23; n++, ebp += 0x50) { // 0x27a8a
    if (m.u8(ebp + 4) === 0xff || m.u16(ebp + 0x1c) === 0) continue;
    const edi = m.u32(ebp + 0x1e);
    if (edi !== esi || al !== m.u8(edi + 8) || m.u8(ebp + 0x4b) !== 0xff || m.u8(ebp + 7) !== 0xff) continue;
    const kind = m.u8(ebp + 4);
    if (kind === 1) m.w8(ebp + 7, g.w(0xf3d7b) & 0xff);
    else if (kind === 2 || kind === 4) m.w8(ebp + 7, g.w(0xf3d79) & 0xff);
    else continue;
    productionTime(g, ebp);
    m.w32(ebp + 0x2a, 0);
  }
}

// FUN_00098003: clear +0x11 of every active CPU record (+0x15, +0x10 bits 3 and 4) whose
// +0x11 is 1 and whose target +4 is territory esi (FUN_00097fc5 with AL = 1)
function freeCpuTargets(g, esi) {
  const m = g.m;
  for (;;) {
    let hit = null;
    for (let n = 0, r = CPUGRP; n < 0xf0; n++, r += 0x16) {
      if (m.u8(r + 0x15) === 0 || !(m.u8(r + 0x10) & 8) || !(m.u8(r + 0x10) & 0x10)) continue;
      if (m.u8(r + 0x11) !== 1) continue;
      if (esi !== 0xffffffff && m.u32(r + 4) !== esi) continue;
      hit = r;
      break;
    }
    if (hit === null) return;
    m.w8(hit + 0x11, 0);
  }
}

// FUN_00099e45: objects of the listed types in territory esi lose +0x1a bit 0 (not on
// [0xf3d63] = 0x12)
const ZONE_TYPES = [0xc8, 0x271, 0x2d5, 0x307, 0x20d, 0x226, 0x23f, 0x258, 0x339, 0x36b, 0x39d, 0x7d];
function releaseZoneObjects(g, esi) {
  const m = g.m;
  if (g.b(0xf3d63) === 0x12) return;
  for (let n = 0, p = OBJS; n < 0xc8; n++, p += 0x28) {
    const ax = m.u16(p);
    if (s16(ax) <= 0) continue;
    const t = m.u32(p + 4);
    if (t === 0) continue;
    if (!ZONE_TYPES.includes((t - S(0xd5974)) >>> 0)) continue;
    const r = findTerritory(g, ax, m.u16(p + 2));
    if (r === TERR_END || r !== esi) continue;
    m.w8(p + 0x1a, m.u8(p + 0x1a) & 0xfe);
  }
}

// FUN_00062350: unless the unit stands on cell 0x09/0x26/0x27/0x2a (FUN_000622c6), the unit
// (a leader: its first member standing in state 0/1, FUN_0006230f) of a soldier kind turns
// to salute: +0x85 = 0x21, +0x86 = 4, state 0x2a, +0x7b = 7, +0x7c = 0, +0x7d = 3
function salute(g, ebp) {
  const m = g.m;
  const cell = S(0xf6910) + 0x4000 + (w16(m.u16(ebp + 0x2c) + 5) >>> 4) + ((w16(m.u16(ebp + 0x2e) + 0xb) & 0xfff0) << 3);
  const c = m.u8(cell) & 0x7f;
  if (c === 9 || c === 0x26 || c === 0x27 || c === 0x2a) return;
  if (m.u8(ebp + 0x5c) === 0xff) {
    const grp = S(0x1857b8) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    for (let i = 0; i < 0x14; i++) {
      const idx = m.u8(grp + i);
      if (idx === 0xff) continue;
      const e = UNITS + ((0xb8 * idx) & 0xffff);
      const st = m.u8(e + 0x35);
      if (st === 1 || st === 0) { ebp = e; break; }
    }
  }
  const k = m.u8(ebp + 0x79);
  if (![0, 3, 0xf, 0x10, 0x11, 0x12].includes(k)) return;
  m.w8(ebp + 0x85, 0x21);
  m.w8(ebp + 0x86, 4);
  m.w8(ebp + 0x35, 0x2a);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7b, 7);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 3);
}

// ---------------------------------------------------------------------------------------
// FUN_000780d9 (class 0x6b, map cell 0x24): a soldier within 16 pixels (robots: 24, from
// position - 8) of a pickup crate object (+0xd bit 7; types 0xd5a55 / 0xd5a6e) takes it when
// no member of its group carries any (+0x95): the group shares 10 (0xd5a6e: 20) items, the
// crate's map cell gets the object's byte +0x14, and the object is removed. Quirk: EDI holds
// the distance limit and is overwritten by the type pointer of the first object in range,
// so the later objects are compared with its low word.
export function pickupCell(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 4);
  if (ebp === UNIT_END) return;
  let ax = m.u16(ebp + 0x2c);
  let bx = m.u16(ebp + 0x2e);
  let edi = 0x10;
  if (m.u8(ebp + 0x79) === 1) {
    ax = w16(ax - 8);
    bx = w16(bx - 8);
    edi += 8;
  }
  const abs = (v) => ((v & 0x8000) ? w16(-v) : v);
  for (let n = 0, esi = OBJS; n < 0xc8; n++, esi += 0x28) {
    if (m.u16(esi) & 0x8000) continue;
    if (!(m.u8(esi + 0xd) & 0x80)) continue;
    if (s16(abs(w16(ax - m.u16(esi)))) >= s16(edi)) continue;
    if (s16(abs(w16(bx - m.u16(esi + 2)))) >= s16(edi)) continue;
    edi = m.u32(esi + 4);
    if (edi !== S(0xd5a6e) && edi !== S(0xd5a55)) continue;
    const k = m.u8(ebp + 0x79);
    if (k !== 0x10 && k !== 0xf && k !== 0) return;
    if (groupSum95(g, ebp) !== 0) return;
    shareItems(g, ebp, edi);
    const cell = S(0xf6910) + (m.u16(esi) >>> 4) + ((m.u16(esi + 2) & 0xfff0) << 3);
    m.w8(cell + 0x4000, m.u8(esi + 0x14));
    m.w16(esi, 0xffff);
    return;
  }
}

// FUN_0007819e: (10, or 20 for type 0xd5a6e) / group size +0x12: each member's +0x95 gets the
// quotient, the first slot also the remainder (clamped to 0x7f when the byte turns negative);
// then speech 0x835
function shareItems(g, ebp, type) {
  const m = g.m;
  const grp = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  const ax = type === S(0xd5a6e) ? 0x14 : 0xa;
  const div = m.u8(grp + 0x12);
  if (div === 0) throw new Error('ZED.EXE 0x781bc: DIV by zero (group size 0)');
  const dl = Math.floor(ax / div);
  let dh = ax % div;
  for (let i = 0; i < 0x15; i++) {
    const idx = m.u8(grp + 0x13 + i);
    if (idx !== 0xff) {
      const p = S(0x162ee9) + ((0xb8 * idx) & 0xffff);
      const v = (((m.u8(p) + dl) & 0xff) + dh) & 0xff;
      m.w8(p, (v & 0x80) ? 0x7f : v);
    }
    dh = 0;
  }
  teamMessage(g, ebp, 0x835);
}

// ---------------------------------------------------------------------------------------
// FUN_00061fae, state 0x21 (started by the salute after a capture through state 0x2a): on even
// passes the frame +0x32 cycles 0..3; +0x7b bits 0-2 count the rounds. The salute ends (the
// unit stands, FUN_000775fd; a member then regroups with [0x13b5dd] = 1) when the rounds are
// done or FUN_0006149e (with [0x115728] = 1) reports CF.
export function stateSalute(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  g.setb(0x115728, 1);
  const cf = squadCannotWait(g, ebp);
  g.setb(0x115728, 0);
  if (!cf) {
    const v = (m.u8(ebp + 0x32) + 1) & 3;
    m.w8(ebp + 0x32, v);
    if (v !== 0) return;
    const r = m.u8(ebp + 0x7b) & 7;
    if (r !== 0) {
      m.w8(ebp + 0x7b, (m.u8(ebp + 0x7b) & 0xf8) | (r - 1));
      m.w8(ebp + 0x32, 0);
      return;
    }
  }
  stopUnit(g, ebp);
  if (m.u8(ebp + 0x5c) === 0xff) return;
  g.setb(0x13b5dd, 1);
  regroup(g, ebp);
  g.setb(0x13b5dd, 0);
}

// FUN_0006149e: CF unless the unit is a member of a group (+0x5d) that is not moving (+9 bit
// 0), not holding (+0x3d), without an order (+0x3a; ignored with [0x115728]) and with +0x10 = 0
// or +0x12 = 0, and no enemy unit is in range ahead (FUN_00077515, AL = 0: none, or farther
// than +4 / 2).
function squadCannotWait(g, ebp) {
  const m = g.m;
  const c = m.u8(ebp + 0x5c);
  if (c === 0 || c === 0xff) return true;
  const grp = m.u8(ebp + 0x5d);
  if (grp === 0xff) return true;
  const esi = S(0x1857a4) + ((0x48 * grp) & 0xffff);
  if (m.u8(esi + 9) & 1) return true;
  if (m.u8(esi + 0x3d) !== 0) return true;
  if (g.b(0x115728) === 0 && m.u8(esi + 0x3a) !== 0) return true;
  if (m.u8(esi + 0x10) !== 0 && m.u8(esi + 0x12) !== 0) return true;
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dl === null) {
    // MOV [0xf3e99],DX: on its early exits FUN_00077515 leaves DL as the unit update had it
    // (e.g. 0 with EDX = 0x380000 in an oracle run); only DH is known here. Gated (strict),
    // non-strict continues with the low byte unchanged.
    g.setb(0xf3e9a, r.dh);
    g.unsupported(0x614f1, 'low byte of [0xf3e99] = the caller\'s DL (FUN_0006149e, FUN_00077515 early exit)');
  } else g.setw(0xf3e99, (r.dh << 8) | r.dl);
  if (r.dh === 0xff) return false;
  return ((r.dl * 2) & 0xff) <= m.u8(ebp + 4);
}
