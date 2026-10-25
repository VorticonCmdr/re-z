// Computer player planning, second half (called from FUN_00099740 after FUN_000972b4):
// FUN_0009aae9, 9abe7, 9aa4e, 9a372, 9a4ec, 9a6d0, 9b010, 9b1df, 9b0ba, 9a7ce, 9a101, 9a164,
// 9b671 and their callees. The markers FUN_00099740 writes before each call are in
// cpuplayer.js. Records: CPU records 0x17e734 (0x16 bytes, +0x11 state), groups 0x1857a4
// (0x48 bytes), territories 0x17de88 (0x1e bytes), buildings 0x17c0d8 (0x50 bytes), building
// type records 0xd6120 (0x4a bytes: +0x30/+0x31 door cell, +0x34/+0x35 signed entry offset).
import { S } from '../memory.js';
import {
  TERR, TERR_END, UNITS, GROUPS, CPUGRP, findTerritory, groupLeader, cpuRecord, fn9b988, fn9b344, fn46a75,
} from '../territory.js';
import { cpuGroup } from './cpuplayer.js';
import { neighbours } from './cpuplan.js';
import { unitStrength } from '../territory.js';

const s8 = (v) => (v << 24) >> 24;
const s16 = (v) => (v << 16) >> 16;
const u16 = (v) => v & 0xffff;
const w = (p) => p >>> 0; // 32-bit pointer arithmetic (records may hold -1)
const unitAt = (b) => UNITS + 0xb8 * b; // MOV EAX,0xb8; MUL byte
const BTYPES = S(0xd6120);

// FUN_00045ca1: (EAX-ECX)^2 + (EBX-EDX)^2, low 32 bits of each IMUL, kept in [0xf40c0]
function dist2(g, eax, ebx, ecx, edx) {
  const a = (eax - ecx) | 0;
  const t = Math.imul(a, a) >>> 0;
  g.setd(0xf40c0, t);
  const b = (ebx - edx) | 0;
  const r = (t + (Math.imul(b, b) >>> 0)) >>> 0;
  g.setd(0xf40c0, r);
  return r;
}

// AX += v on a 32-bit EAX (the high word is kept)
const addAx = (eax, v) => ((eax & 0xffff0000) | ((eax + v) & 0xffff)) >>> 0;

// door cell of building `esi` (0x9ab4c..0x9ab77): EAX/EBX with the 16-bit adds of the original
function doorPoint(g, esi) {
  const m = g.m;
  const t = BTYPES + ((m.u8(esi + 4) * 0x4a) & 0xffff);
  const eax = addAx(((m.u8(t + 0x30) << 3) - 8) >>> 0, m.u16(esi));
  const ebx = addAx(((m.u8(t + 0x31) << 3) - 8) >>> 0, m.u16(esi + 2));
  return [eax, ebx];
}

// entry point of building `esi` (0x9aeac / 0x9a9f3): [AX, BX]
function entryPoint(g, esi) {
  const m = g.m;
  const t = BTYPES + ((m.u8(esi + 4) * 0x4a) & 0xffff);
  return [u16(m.s8(t + 0x34) + m.u16(esi)), u16(m.s8(t + 0x35) + m.u16(esi + 2))];
}

// prepared order (0xf4048 unit, 0xff210 command, 0xf3e0f/11 target, 0xf3e13) and FUN_00046a75
function order(g, ebp, cmd, ax, bx, e13) {
  g.setd(0xf4048, ebp);
  g.setb(0xff210, cmd);
  g.setw(0xf3e0f, ax);
  if (bx !== null) g.setw(0xf3e11, bx);
  g.setw(0xf3e13, e13);
  fn46a75(g);
}

// FUN_0009addc: list (0x1438f2, 8-byte entries: record, x, y; count byte 0x143860) of the CPU
// records (+0x10 bit 3, state != 9) whose team-1 leader is a kind-0x24 unit without +0x6f bit 0
function listKind24(g) {
  const m = g.m;
  m.fill(S(0x1438f2), 0x40, 0);
  g.setb(0x143860, 0);
  let esi = S(0x1438f2);
  for (let n = 0xf0, ebp = CPUGRP; n > 0; n--, ebp += 0x16) {
    if (m.u8(ebp + 0x15) === 0 || !(m.u8(ebp + 0x10) & 8) || m.u8(ebp + 0x11) === 9) continue;
    const l = groupLeader(g, ebp);
    if (!l || m.u8(l + 0x30) !== 0x24 || (m.u8(l + 0x6f) & 1)) continue;
    m.w32(esi, ebp);
    m.w16(esi + 4, m.u16(l + 0x2c));
    m.w16(esi + 6, m.u16(l + 0x2e));
    esi += 8;
    g.setb(0x143860, g.b(0x143860) + 1);
  }
}

// nearest entry of a candidate list to (0xf3e97, 0xf3e99): 0x143862 = entry, 0x143866 = d^2
function nearestReset(g, ebx) {
  const m = g.m;
  g.setw(0xf3e97, m.u16(ebx + 4));
  g.setw(0xf3e99, m.u16(ebx + 6));
  g.setd(0x143862, 0xffffffff);
  g.setd(0x143866, 0xffffffff);
}
function nearestTake(g, eax, esi) {
  if (g.d(0x143866) === 0xffffffff || (eax | 0) < (g.d(0x143866) | 0)) {
    g.setd(0x143866, eax);
    g.setd(0x143862, esi);
  }
}

// FUN_0009aae9: send each kind-0x24 group to the nearest destroyed building of list 0x1ebce8
export function fn9aae9(g) {
  const m = g.m;
  listKind24(g);
  for (let ebx = S(0x1438f2); ; ebx += 8) {
    const c = g.b(0x143860);
    if (c === 0 || (c & 0x80)) return;
    nearestReset(g, ebx);
    for (let n = 0x23, edi = S(0x1ebce8); n > 0; n--, edi += 4) {
      const esi = m.u32(edi);
      if (esi === 0xffffffff || m.u8(esi + 0x37) !== 0) continue;
      const [ax, bx] = doorPoint(g, esi);
      nearestTake(g, dist2(g, ax, bx, g.w(0xf3e97), g.w(0xf3e99)), esi);
    }
    if (g.d(0x143862) === 0xffffffff) return;
    const esi = g.d(0x143862);
    const ebp = m.u32(ebx);
    if (esi !== 0xffffffff && ebp !== 0xffffffff) fn9ae52(g, ebp, esi);
    g.setb(0x143860, g.b(0x143860) - 1);
  }
}

// FUN_0009ae52: CPU record `rec` (leader kind 0x24) goes to building `esi`; state 9
function fn9ae52(g, rec, esi) {
  const m = g.m;
  const ebp = groupLeader(g, rec);
  if (!ebp) return true;
  const ax = u16(m.u16(esi + 0x1a) - m.u16(esi + 0x1c));
  let bx = m.u8(w(m.u32(ebp + 8) + 6)) >>> 4;
  if (bx === 0) bx = 1;
  const q = Math.floor(ax / bx); // DIV BX with DX = 0
  const al = (q >>> 3) & 0xff;
  m.w8(ebp + 0x84, al);
  m.w8(ebp + 0x7f, al);
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xbf);
  m.w32(ebp + 0x28, esi);
  m.w8(ebp + 0x96, 0xff);
  m.w8(esi + 6, m.u8(esi + 6) | 4);
  m.w8(esi + 0x37, 0xff);
  const [px, py] = entryPoint(g, esi);
  m.w32(ebp + 0x28, esi);
  order(g, ebp, 1, px, py, 0);
  m.w8(rec + 0x11, 9);
  return false;
}

// FUN_0009abe7: send each kind-0x24 group to the nearest object of list 0x1e58bc (12 entries)
export function fn9abe7(g) {
  const m = g.m;
  listKind24(g);
  const point = (esi) => {
    let ax = u16((m.u16(esi + 4) >>> 1) + m.u16(esi) + 8);
    const bx = u16((m.u16(esi + 6) >>> 1) + m.u16(esi + 2) - 8);
    if (m.u16(esi + 0xc) !== 0) ax = u16(ax - 8);
    return [ax, bx];
  };
  for (let ebx = S(0x1438f2); ; ebx += 8) {
    const c = g.b(0x143860);
    if (c === 0 || (c & 0x80)) return;
    nearestReset(g, ebx);
    for (let n = 0xc, edi = S(0x1e58bc); n > 0; n--, edi += 4) {
      const esi = m.u32(edi);
      if (esi === 0xffffffff || (m.u8(esi + 0xf) & 8)) continue;
      const [ax, bx] = point(esi);
      if (m.u8(esi + 0xf) & 4) {
        const d1 = dist2(g, ax, bx, g.w(0xf3e97), g.w(0xf3e99));
        g.setd(0x143b7a, d1);
        const u = unitAt(m.u8(esi + 0x11));
        const d2 = dist2(g, ax, bx, m.u16(u + 0x2c), m.u16(u + 0x2e));
        if ((d2 | 0) < (g.d(0x143b7a) | 0)) continue;
      } else if (m.u8(esi + 0x19) !== 0) continue;
      nearestTake(g, dist2(g, ax, bx, g.w(0xf3e97), g.w(0xf3e99)), esi);
    }
    if (g.d(0x143862) === 0xffffffff) return;
    const esi = g.d(0x143862);
    if (m.u8(esi + 0xf) & 4) {
      // the unit at the object: its CPU record goes to state 8, the unit back to (0x50, 0xc8)
      const u = unitAt(m.u8(esi + 0x11));
      const r = cpuRecord(g, u);
      m.w8(w(r + 0x11), 8);
      cpuGroup(g, r); // FUN_0009a6b9 (result unused; divide overflow for -1 as in the original)
      order(g, u, 1, u16(g.w(0xf3d1b) + 0x50), u16(g.w(0xf3d1d) + 0xc8), 0);
    }
    const ebp = m.u32(ebx);
    if (esi !== 0xffffffff && ebp !== 0xffffffff) fn9af0a(g, ebp, esi);
    g.setb(0x143860, g.b(0x143860) - 1);
  }
}

// FUN_0009af0a: CPU record `rec` (leader kind 0x24) goes to object `esi`; state 9. The four
// cell-type (0x2b) probes at 0x9af79 restore the registers whatever they find: no effect.
function fn9af0a(g, rec, esi) {
  const m = g.m;
  const ebp = groupLeader(g, rec);
  if (!ebp) return true;
  m.w32(ebp + 0x28, esi);
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x40);
  m.w8(ebp + 0x96, 0xff);
  m.w8(esi + 0xf, m.u8(esi + 0xf) | 4);
  const off = (ebp - UNITS) & 0xffff;
  const q = Math.floor(off / 0xb8);
  if (q > 0xff) throw new Error('ZED.EXE 0x9af3d: divide overflow');
  m.w8(esi + 0x11, q);
  m.w8(esi + 0x19, 0xff);
  let ax = u16((m.u16(esi + 4) >>> 1) + m.u16(esi));
  let bx = u16((m.u16(esi + 6) >>> 1) + m.u16(esi + 2) - 8);
  ax = u16(ax - 1);
  if (m.u16(esi + 0xc) === 0) {
    bx = u16(bx + 8);
    ax = u16(ax - 8 + 1);
    bx = u16(bx - 1);
  }
  order(g, ebp, 1, ax, bx, 0);
  m.w8(rec + 0x11, 9);
  return false;
}

// FUN_0009aa4e: idle groups (state 0xff, not in a start territory) led by a kind-0x24/0x26
// unit go back to (0xf3d1b + 0x50, 0xf3d1d + 0xc8); state 8
export function fn9aa4e(g) {
  const m = g.m;
  for (let n = 0xf0, esi = GROUPS, ebp = CPUGRP; n > 0; n--, esi += 0x48, ebp += 0x16) {
    if (m.u8(ebp + 0x15) === 0 || m.u8(esi + 0x12) === 0 || m.u8(esi + 0x13) === 0xff) continue;
    if (m.u8(ebp + 0x11) !== 0xff) continue;
    if (m.u8(w(m.u32(ebp) + 0x18)) & 1) continue;
    const l = groupLeader(g, ebp);
    if (!l) continue;
    const k = m.u8(l + 0x30);
    if (k !== 0x24 && k !== 0x26) continue;
    m.w8(ebp + 0x11, 8);
    order(g, l, 1, u16(g.w(0xf3d1b) + 0x50), u16(g.w(0xf3d1d) + 0xc8), 0);
  }
}

// FUN_00073324 (unit `ebp` with order +0x5a = 5 / -5): the unit targeted by +0x50/+0x52;
// returns the unit pointer, or null (CF) unless it is an active enemy with +0xa5 = 0
export function orderTarget(g, ebp) {
  const m = g.m;
  let esi;
  if (m.u8(ebp + 0x79) === 1) {
    const ax = m.u16(ebp + 0x50);
    if (ax === 0xfb2e) esi = unitAt(m.u8(GROUPS + m.u16(ebp + 0x52) + 0x13));
    else if (ax === 0xef1f) esi = UNITS + m.u16(ebp + 0x52);
    else return null;
  } else {
    let ax = m.u16(ebp + 0x50);
    let al;
    if (ax & 0x8000) {
      ax = u16(-ax);
      const grp = GROUPS + ((((ax & 0xff) - 1) & 0xff) * 0x48 & 0xffff);
      al = m.u8(grp + 0x13);
      if (al === 0xff) return null;
    } else {
      if (ax === 0xd80) return null;
      al = ax & 0xff;
    }
    esi = UNITS + ((al * 0xb8) & 0xffff);
  }
  if (!(m.u8(esi + 0x31) & 4)) return null;
  if ((m.u8(esi + 0x31) & 3) === (m.u8(ebp + 0x31) & 3)) return null;
  if (m.u8(esi + 0xa5) !== 0) return null;
  return esi;
}

// shared test of FUN_0009a372 / FUN_0009a4ec: is unit `ebp` (CPU leader) already after `esi`?
function alreadyAttacking(g, ebp, esi) {
  const m = g.m;
  if (m.u8(ebp + 0x79) === 1) {
    if (!(m.u8(ebp + 0x31) & 0x10)) return false;
    const ebx = m.u32(ebp + 8);
    const t = m.u16(ebx + 0xe);
    if (t === 0xfb2e) {
      const grp = GROUPS + m.u16(ebx + 0x10);
      if (m.u8(grp + 0x13) === 0xff) return false;
      return unitAt(m.u8(grp + 0x13)) === esi;
    }
    if (t === 0xef1f) return UNITS + m.u16(ebx + 0x10) === esi;
    return false;
  }
  const o = m.u8(ebp + 0x5a);
  if (o !== 5 && o !== 0xfb) return false;
  const t = orderTarget(g, ebp);
  if (t === null) return 'skip'; // JC: no attack order given
  return t === esi;
}

// FUN_0009b5e0: order unit `ebp` to attack unit `esi` (EAX = 1 -> [0xf4138], 0xf3e13)
export function attack(g, ebp, esi, eax) {
  const m = g.m;
  g.setd(0xf4138, eax);
  const st = m.u8(ebp + 0x79);
  if (st === 1 || st === 2) {
    if (m.u8(ebp + 0x30) === 0x24) return;
    g.setw(0xf3e13, eax);
    g.setw(0xf3e0f, 0xfb2e);
    let ax;
    if (m.u8(esi + 0x5c) !== 0) ax = (0x48 * m.u8(esi + 0x5d)) & 0xffff; // FUN_00072fda
    else {
      ax = (esi - UNITS) & 0xffff;
      g.setw(0xf3e0f, 0xef1f);
    }
    g.setd(0xf4048, ebp);
    g.setb(0xff210, 2);
    g.setw(0xf3e11, ax);
    fn46a75(g);
    return;
  }
  let ax;
  if (m.u8(esi + 0x5c) !== 0) ax = u16(-((m.u8(esi + 0x5d) + 1) & 0xff));
  else {
    const q = Math.floor(((esi - UNITS) & 0xffff) / 0xb8);
    if (q > 0xff) throw new Error('ZED.EXE 0x9b60d: divide overflow');
    ax = q;
  }
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 5);
  g.setw(0xf3e0f, ax);
  g.setw(0xf3e13, g.d(0xf4138));
  fn46a75(g);
}

// the attack candidate tests of 0x9a3e9.. / 0x9a536.. (CPU leaders of team 1)
function attackCandidate(g, ebp, terr) {
  const m = g.m;
  if ((m.u8(ebp + 0x31) & 7) !== 5) return null;
  const rec = cpuRecord(g, ebp);
  if (rec === 0xffffffff) return null;
  if (terr === undefined) { if (m.u8(rec + 0x10) & 0x10) return null; } else if (terr !== m.u32(rec)) return null;
  if ((m.u8(ebp + 0x67) & 0x40) || (m.u8(ebp + 0x6f) & 1) || m.u8(ebp + 0x35) === 0x12) return null;
  return rec;
}

// FUN_0009a372: when a CPU-owned start territory (or one with +9 > 0x20) holding strength
// +0xa contains an active player unit, every free CPU leader attacks it; returns CF (true: the
// rest of the planning block is skipped). `ebp` is the register left by FUN_0009aa4e (the end
// of the CPU record table): the first loop tests its +0x5c (static 0x17fc30).
export function fn9a372(g, ebp = CPUGRP + 0xf0 * 0x16) {
  const m = g.m;
  let terr = null;
  for (let n = 0x40, esi = TERR; n > 0; n--, esi += 0x1e) {
    if (m.u8(esi + 8) !== 1) continue;
    if ((m.u8(esi + 0x18) & 1) || m.u8(esi + 9) > 0x20) { terr = esi; break; }
  }
  if (terr === null || m.u16(terr + 0xa) === 0) return false;
  let target = null;
  for (let n = 0xf0, edi = UNITS; n > 0; n--, edi += 0xb8) {
    if ((m.u8(edi + 0x31) & 7) !== 4) continue;
    if (m.s8(ebp + 0x5c) > 0) continue;
    if (findTerritory(g, m.u16(edi + 0x2c), m.u16(edi + 0x2e)) === terr) { target = edi; break; }
  }
  if (target === null) return false;
  for (let n = 0xf0, u = UNITS; n > 0; n--, u += 0xb8) {
    if (m.s8(u + 0x5c) > 0) continue;
    if (!attackCandidate(g, u)) continue;
    if (m.u8(u + 0x79) === 2 || m.u8(u + 0x30) === 0x24) continue;
    const a = alreadyAttacking(g, u, target);
    if (a === true || a === 'skip') continue;
    const saved = g.d(0x1f94ac);
    g.setd(0x1f94ac, 0);
    attack(g, u, target, 1);
    g.setd(0x1f94ac, saved + 1);
  }
  return true;
}

// FUN_0009a4ec: the first CPU territory whose +0x15 names an active player unit: the first
// free CPU leader of that territory attacks it and +0x15 = 0xff
export function fn9a4ec(g) {
  const m = g.m;
  let terr = null;
  let target = null;
  for (let n = 0x40, esi = TERR; n > 0; n--, esi += 0x1e) {
    if (m.u8(esi + 8) !== 1 || m.u8(esi + 0x15) === 0xff) continue;
    g.setd(0xf4134, esi);
    const edi = unitAt(m.u8(esi + 0x15));
    if ((m.u8(edi + 0x31) & 7) === 4) { terr = esi; target = edi; break; }
  }
  if (terr === null) return false;
  for (let n = 0xf0, u = UNITS; n > 0; n--, u += 0xb8) {
    if (m.s8(u + 0x5c) >= 0) continue;
    if (!attackCandidate(g, u, g.d(0xf4134))) continue;
    const k = m.u8(u + 0x30);
    if (k === 0x24 || k === 0x26 || m.u8(u + 0x79) === 2) continue;
    const a = alreadyAttacking(g, u, target);
    if (a === true || a === 'skip') continue;
    attack(g, u, target, 1);
    m.w8(g.d(0xf4134) + 0x15, 0xff);
    return true;
  }
  return true;
}

// FUN_0009a6d0: territories with a timer +0x16, player strength +0xc, no CPU strength and not
// CPU-owned get a group sent (FUN_0009a70c); not with [0xff368] set
export function fn9a6d0(g) {
  const m = g.m;
  if (g.b(0xff368) !== 0) return;
  for (let n = 0x40, esi = TERR; n > 0; n--, esi += 0x1e) {
    if (m.u16(esi + 0x16) === 0 || m.u16(esi + 0xc) === 0 || m.u16(esi + 0xa) !== 0) continue;
    if (m.u8(esi + 8) === 1) continue;
    fn9a70c(g, esi);
  }
}

// FUN_0009a70c: the first unassigned CPU record standing in territory `esi` sends its leader to
// the flag cell (+0x10 bit 1); a record with bit 1 or 2 already set ends the search
function fn9a70c(g, esi) {
  const m = g.m;
  let bl = 0;
  for (let n = 0xf0, ebp = CPUGRP; n > 0; n--, ebp += 0x16, bl = (bl + 1) & 0xff) {
    if (m.u8(ebp + 0x15) === 0 || !(m.u8(ebp + 0x10) & 8) || (m.u8(ebp + 0x10) & 0x10)) continue;
    if (esi !== m.u32(ebp)) continue;
    if (m.u8(ebp + 0x10) & 6) return;
    const grp = GROUPS + ((0x48 * bl) & 0xffff);
    if (m.u8(grp + 0x13) === 0xff) continue;
    const edi = unitAt(m.u8(grp + 0x13));
    if (m.u8(edi + 0x6f) & 1) continue;
    order(g, edi, 1, u16((m.u8(esi + 0x12) << 4) + 8), u16((m.u8(esi + 0x13) << 4) + 8), 0);
    m.w8(ebp + 0x10, m.u8(ebp + 0x10) | 2);
    return;
  }
}

// FUN_0009b344 with its EAX: territory of the group target (null when CF)
function targetTerritory(g, ebp) {
  if (fn9b344(g, ebp)) return null;
  return findTerritory(g, g.w(0x143810), g.w(0x143812));
}

// FUN_0009b010: clear +0x10 bit 2 when the leader no longer heads anywhere (FUN_0009b078,
// unless +0x31 bit 6) and bit 1 when it heads for its own CPU-owned territory
export function fn9b010(g) {
  const m = g.m;
  for (let n = 0xf0, edi = CPUGRP, ebx = GROUPS; n > 0; n--, edi += 0x16, ebx += 0x48) {
    if (m.u8(edi + 0x15) === 0 || m.u8(ebx + 0x13) === 0xff) continue;
    const ebp = unitAt(m.u8(ebx + 0x13));
    if (m.u8(edi + 0x10) & 4) {
      if (m.u32(edi) !== 0xffffffff && fn9b344(g, ebp) && !(m.u8(ebp + 0x31) & 0x40)) {
        m.w8(edi + 0x10, m.u8(edi + 0x10) & 0xfb);
      }
    }
    if (!(m.u8(edi + 0x10) & 2)) continue;
    const esi = m.u32(edi);
    if (esi === 0xffffffff || m.u8(esi + 8) !== 1) continue;
    if (targetTerritory(g, ebp) === esi) m.w8(edi + 0x10, m.u8(edi + 0x10) & 0xfd);
  }
}

// FUN_0009b48f: nearest territory owned by team DL to (AX, BX), other than `esi`; -1 if none
function nearestOwned(g, esi, ax, bx, dl) {
  const m = g.m;
  g.setd(0xf4134, esi);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  let best = 0xffffffff;
  let bd = 0xffffffff;
  for (let n = 0x40, t = TERR; n > 0; n--, t += 0x1e) {
    if (m.u8(t + 8) !== dl) continue;
    const dx = s16((m.u8(t + 0x12) << 4) - g.w(0xf3e93));
    const dy = s16((m.u8(t + 0x13) << 4) - g.w(0xf3e95));
    const d = (Math.imul(dx, dx) + Math.imul(dy, dy)) >>> 0;
    if (d < bd && t !== g.d(0xf4134)) { bd = d; best = t; }
  }
  return best;
}

// FUN_0009b1df: 20 units per call (round robin 0xf3f6c / 0xf3f70): CPU leaders with +0x6f
// bit 4 standing in a territory of another team whose strength balance is negative retreat to
// the nearest territory of their own team
export function fn9b1df(g) {
  const m = g.m;
  let ebp = g.d(0xf3f6c);
  for (let n = 0x14; n > 0; n--, ebp = w(ebp + 0xb8)) {
    if (!(m.u8(ebp + 0x31) & 4) || m.s8(ebp + 0x5c) >= 0 || !(m.u8(ebp + 0x6f) & 0x10)) continue;
    if (m.u8(ebp + 0x35) === 0x12 || m.u8(ebp + 0x30) === 0x26 || m.u8(ebp + 0x30) === 0x24) continue;
    if (m.u8(ebp + 0x31) & 0x40) continue;
    const rec = cpuRecord(g, ebp);
    if (rec === 0xffffffff || (m.u8(rec + 0x10) & 0x10)) continue;
    const t = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    if (t === TERR_END) continue;
    const dl = m.u8(ebp + 0x31) & 3;
    if (dl === m.u8(t + 8)) continue;
    if (m.u8(ebp + 0x5c) !== 0) {
      const r = CPUGRP + ((0x16 * m.u8(ebp + 0x5d)) & 0xffff);
      if ((m.u8(r + 0x10) & 2) || !(m.u8(r + 0x10) & 8)) continue;
    }
    if (m.u16(t + 0x16) !== 0) {
      const prod = ((g.b(0x17e727) << 4) * m.u8(t + 9)) & 0xffff; // MUL BX (AX)
      const bx = u16(-prod + m.u16(t + 0xc) - m.u16(t + 0xa));
      if (!(bx & 0x8000)) continue;
    }
    const near = nearestOwned(g, t, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), dl);
    const tt = targetTerritory(g, ebp);
    if (tt === null || tt !== near) {
      g.setd(0xf4134, near);
      fn9b988(g, ebp, near, 1); // near = -1 without an own territory: low memory is read (territory.js terrByte)
    }
    const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    m.w8(grp + 0x3b, 0xff);
    if (t === m.u32(grp + 0xc)) m.w32(grp + 0xc, g.d(0xf4134));
  }
  g.setd(0xf3f6c, ebp);
  g.setd(0xf3f70, g.d(0xf3f70) - 0x14);
  if (g.d(0xf3f70) === 0) {
    g.setd(0xf3f70, 0xf0);
    g.setd(0xf3f6c, UNITS);
  }
}

// FUN_0009b0ba: groups with a target territory (+0xc) that their leader is not in, whose
// territory holds no strength of other teams, are ordered (again) towards the target
export function fn9b0ba(g) {
  const m = g.m;
  for (let n = 0xf0, esi = GROUPS, edi = CPUGRP; n > 0; n--, esi += 0x48, edi += 0x16) {
    if (m.u8(edi + 0x15) === 0 || (m.u8(edi + 0x10) & 0x10)) continue;
    if (m.u32(esi + 0xc) === 0xffffffff || m.u8(esi + 0x13) === 0xff || m.u8(esi + 0x12) === 0) continue;
    const ebp = unitAt(m.u8(esi + 0x13));
    if (m.u8(ebp + 0x30) === 0x26 || m.u8(ebp + 0x30) === 0x24) continue;
    if (!(m.u8(ebp + 0x67) & 0x80)) {
      const st = m.u8(ebp + 0x35);
      if (st === 0x15 || st === 2) continue;
      if (st !== 8 && st !== 0xf8 && m.u8(ebp + 0x79) === 1 && !(m.u8(ebp + 0x62) & 8)) {
        if (m.u8(w(m.u32(ebp + 8) + 0x17)) & 1) continue;
      }
    }
    const t = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e)); // CF not tested
    if (t === m.u32(esi + 0xc)) continue;
    if (m.u8(ebp + 0x5c) !== 0) {
      const r = CPUGRP + ((0x16 * m.u8(ebp + 0x5d)) & 0xffff);
      if (!(m.u8(r + 0x10) & 8) || (m.u8(r + 0x10) & 2)) continue;
    }
    const team = m.u8(ebp + 0x31) & 3;
    let dx = 0;
    for (let b = 0; b < 4; b++) if (b !== team) dx = (dx + m.u16(t + 0xa + b * 2)) & 0xffff;
    if (dx !== 0) continue;
    if (m.u8(ebp + 0x79) === 2) {
      // a CPU leader that is a gun / vehicle (+0x79 = 2): JMP 0x646f2, "Gunner trying to wander off !" [static; the registers are not tracked]
      return g.crash({ entry: 0x646f2, where: 'CPU leader with +0x79 = 2 (JMP 0x646f2 at 0x9b1bf)', regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: ebp, esp: null } });
    }
    fn9b988(g, ebp, m.u32(esi + 0xc), 0);
  }
}

// FUN_0009a7ce: CPU vehicle groups (leader +0x79 = 1, hit points [+8]+8 below half of +0xa)
// go to the nearest CPU repair building (type 0, list 0x143a72) within 0x10000 (d^2); state 0xb
export function fn9a7ce(g) {
  const m = g.m;
  // FUN_0009a8f7
  m.fill(S(0x143972), 0x80, 0);
  g.setd(0x14386e, 0);
  let esi = S(0x143972);
  for (let n = 0xf0, ebp = CPUGRP; n > 0; n--, ebp += 0x16) {
    if (m.u8(ebp + 0x15) === 0 || !(m.u8(ebp + 0x10) & 8) || (m.u8(ebp + 0x10) & 0x10)) continue;
    if (m.u8(ebp + 0x11) !== 0xff) continue;
    const l = groupLeader(g, ebp);
    if (!l || m.u8(l + 0x79) !== 1 || (m.u8(l + 0x6f) & 1)) continue;
    const e = m.u32(l + 8);
    if (m.s16(e + 8) >= s16(m.u16(e + 0xa) >>> 1)) continue;
    m.w32(esi, ebp);
    m.w16(esi + 4, m.u16(l + 0x2c));
    m.w16(esi + 6, m.u16(l + 0x2e));
    esi += 8;
    g.setd(0x14386e, g.d(0x14386e) + 1);
  }
  // FUN_0009a988
  esi = S(0x143a72);
  g.setd(0x14386a, 0);
  for (let n = 0x23, b = S(0x17c0d8); n > 0; n--, b += 0x50) {
    const k = m.u8(b + 4);
    if (k === 0xff || k !== 0 || m.u16(b + 0x1c) === 0) continue;
    if (m.u8(m.u32(b + 0x1e) + 8) !== 1) continue;
    m.w32(esi, b);
    m.w16(esi + 4, m.u16(b));
    m.w16(esi + 6, m.u16(b + 2));
    esi += 8;
    g.setd(0x14386a, g.d(0x14386a) + 1);
  }
  if (g.d(0x14386e) === 0 || g.d(0x14386a) === 0) return;
  for (let ebx = S(0x143972); ; ebx += 8) {
    const c = g.d(0x14386e);
    if (c === 0 || (c & 0x80000000)) return;
    nearestReset(g, ebx);
    let n = g.d(0x14386a);
    for (let edi = S(0x143a72); ; edi += 8) {
      const b = m.u32(edi);
      if (b !== 0xffffffff && b !== 0) {
        const [ax, bx] = doorPoint(g, b);
        const d = dist2(g, ax, bx, g.w(0xf3e97), g.w(0xf3e99));
        if ((d | 0) < 0x10000) nearestTake(g, d, b);
      }
      n = (n - 1) >>> 0;
      if (n === 0) break;
    }
    if (g.d(0x143862) === 0xffffffff) return;
    const b = g.d(0x143862);
    const ebp = m.u32(ebx);
    if (b !== 0xffffffff && ebp !== 0xffffffff) fn9a9e1(g, ebp, b);
    g.setd(0x14386e, g.d(0x14386e) - 1);
  }
}

// FUN_0009a9e1: CPU record `rec` drives its leader to building `esi`; state 0xb
function fn9a9e1(g, rec, esi) {
  const ebp = groupLeader(g, rec);
  if (!ebp) return true;
  const [ax, bx] = entryPoint(g, esi);
  order(g, ebp, 1, ax, bx, 0);
  g.m.w8(rec + 0x11, 0xb);
  return false;
}

// FUN_0009b3a5: territory of group `esi`'s current target (attack order 3 for soldiers:
// +0x2c = 0xd80 a position, else a unit / group; order 2 for vehicles: 0xfb2e group, 0xef1f
// unit, else a position); null = CF. The territory search's CF is not tested (TERR_END).
function groupTargetTerritory(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x13) === 0xff) return null;
  const u = unitAt(m.u8(esi + 0x13));
  let ax;
  let bx;
  const pos = (p) => { ax = m.u16(p + 0x2c); bx = m.u16(p + 0x2e); };
  if (m.u8(u + 0x79) === 1) {
    if (m.u8(esi + 0x3a) !== 2) return null;
    const t = m.u16(esi + 0x2c);
    if (t === 0xfb2e) {
      const grp = GROUPS + m.u16(esi + 0x2e);
      if (m.u8(grp + 0x12) === 0 || m.u8(grp + 0x13) === 0xff) return null;
      pos(UNITS + ((0xb8 * m.u8(grp + 0x13)) & 0xffff));
    } else if (t === 0xef1f) pos(UNITS + m.u16(esi + 0x2e));
    else { ax = t; bx = m.u16(esi + 0x2e); }
  } else {
    if (m.u8(esi + 0x3a) !== 3) return null;
    const t = m.u16(esi + 0x2c);
    if (t === 0xd80) { ax = t; bx = m.u16(esi + 0x2e); } else {
      let bl = t & 0xff;
      if (t & 0x8000) {
        const grp = GROUPS + (((((-t) & 0xff) - 1) & 0xff) * 0x48 & 0xffff);
        bl = m.u8(grp + 0x13);
        if (bl === 0xff) return null;
      }
      pos(UNITS + ((0xb8 * bl) & 0xffff));
    }
  }
  return findTerritory(g, ax, bx);
}

// FUN_0009a101: groups in an attack (record +0x10 bit 4) whose target stands in a territory
// not owned by the CPU and without timer +0x16 are ordered towards their territory +0xc
export function fn9a101(g) {
  const m = g.m;
  for (let n = 0xf0, esi = GROUPS, ebp = CPUGRP; n > 0; n--, esi += 0x48, ebp += 0x16) {
    if (m.u8(ebp + 0x15) === 0 || m.u8(esi + 0x12) === 0 || m.u8(esi + 0x13) === 0xff) continue;
    if (!(m.u8(ebp + 0x10) & 0x10)) continue;
    const t = groupTargetTerritory(g, esi);
    if (t === null || m.u8(t + 8) === 1 || m.u16(t + 0x16) !== 0) continue;
    const terr = m.u32(esi + 0xc);
    fn9b988(g, unitAt(m.u8(esi + 0x13)), terr, 0);
  }
}

// FUN_0009a164: groups in state 7 (repairing at a building) / 9 (kind 0x24 at a building or
// object): when the job is over or the place is no longer the CPU's, release it and send
// the leader back to (0xf3d1b + 0x50, 0xf3d1d + 0xc8); state 8
export function fn9a164(g) {
  const m = g.m;
  for (let n = 0xf0, esi = GROUPS, ebp = CPUGRP; n > 0; n--, esi += 0x48, ebp += 0x16) {
    if (m.u8(ebp + 0x15) === 0 || m.u8(esi + 0x12) === 0 || m.u8(esi + 0x13) === 0xff) continue;
    const st = m.u8(ebp + 0x11);
    if (st !== 7 && st !== 9) continue;
    const l = groupLeader(g, ebp);
    if (!l) continue;
    if (m.u32(l + 0x28) === 0x2084) continue;
    g.setd(0xf4154, l);
    const obj = (m.u8(l + 0x87) & 0x40) !== 0; // +0x28 = object (bit 6) or building
    const p = m.u32(l + 0x28);
    let owned;
    if (obj) owned = m.u8(findTerritory(g, m.u16(p), m.u16(p + 2)) + 8) === 1;
    else owned = m.u8(w(m.u32(w(p + 0x1e)) + 8)) === 1;
    let release = !owned;
    if (owned) {
      if (st === 7) {
        const v = m.u16(p + 0x1c);
        release = v === 0 || (v & 0x8000) !== 0 || s16(m.u16(p + 0x1a)) <= s16(v);
      } else {
        const b96 = m.u8(l + 0x96);
        if (!((b96 === 0 || b96 === 0xff) && m.u8(l + 0x83) === 0xff)) continue;
        if (obj) release = !(m.u8(p + 0xf) & 2) || (m.u8(p + 0xf) & 8) !== 0;
        else release = !(m.u8(p + 6) & 2) || (m.u8(p + 6) & 8) !== 0 || m.u8(p + 0x1c) !== 0;
      }
    }
    if (!release) continue;
    // 0x9a1f5
    if (st !== 7) {
      if (obj) {
        m.w8(p + 0xf, m.u8(p + 0xf) & 0xfb);
        m.w8(p + 0x19, 0);
        m.w8(p + 0x11, 0);
      } else {
        m.w8(p + 6, m.u8(p + 6) & 0xfb);
        m.w8(p + 0x37, 0);
      }
    }
    order(g, unitAt(m.u8(esi + 0x13)), 1, u16(g.w(0xf3d1b) + 0x50), u16(g.w(0xf3d1d) + 0xc8), 0);
    m.w8(ebp + 0x11, 8);
  }
}

// FUN_0009b6c2: reinforce territory `esi`: among its neighbours (FUN_0009bb7a) the one with the
// smallest strength surplus (+0xc - +0xa, signed) whose CPU groups can spare it (FUN_0009b88c)
// is chosen; its best group is ordered to `esi`; else (FUN_0009b721) the CPU record 0 is asked
// again, then the groups already heading for `esi` (FUN_0009b7d9)
function fn9b6c2(g, esi) {
  const m = g.m;
  neighbours(g, esi); // FUN_0009bb7a
  const n = g.d(0x143820);
  if (n === 0) return;
  let edx = esi;
  let ebx = s16(m.u16(esi + 0xc) - m.u16(esi + 0xa));
  for (let i = 0; i < n; i++) {
    const edi = m.u32(S(0x1fb140) + 4 * i);
    const ax = m.u16(edi + 0xc);
    if (ax === 0) continue;
    const eax = s16(ax - m.u16(edi + 0xa));
    if (ebx > eax) continue;
    if (fn9b88c(g, edi)) continue;
    ebx = eax;
    edx = edi;
  }
  if (edx !== esi && !fn9b798(g, esi, edx)) return;
  if (!fn9b721(g, esi)) return;
  fn9b7d9(g, esi);
}

// FUN_0009b88c: CF = no CPU record aiming at territory `edi` can spare strength; [edi + 0x14] = the
// best record's index (0xff: none), [0x143824] its spare strength
function fn9b88c(g, edi) {
  const m = g.m;
  m.w8(edi + 0x14, 0xff);
  g.setd(0x143824, 0xffffffff);
  for (let bl = 0, rec = CPUGRP; bl < 0xf0; bl++, rec += 0x16) {
    if (m.u8(rec + 0x15) === 0 || m.u32(rec) !== edi) continue;
    if (fn9b8ec(g, bl, edi)) continue;
    const eax = g.d(0x1fb130) | 0;
    if (eax < (g.d(0x143824) | 0)) continue;
    g.setd(0x143824, eax >>> 0);
    m.w8(edi + 0x14, bl);
  }
  return g.d(0x143824) === 0xffffffff;
}

// FUN_0009b8ec: CF = the group `bl`'s strength (sum of FUN_0009693c over its active members,
// [0x1fb130], capped at 0xffff) cannot be spared by territory `edi`: nothing, or the territory's
// strength of the members' team (+0xa + team * 2) minus it is negative, or below the CPU's minimum
// ([0x17e727] * 16 times the territory's +9)
function fn9b8ec(g, bl, edi) {
  const m = g.m;
  g.setd(0x1fb130, 0);
  let ebp = 0;
  for (let cl = 0, esi = GROUPS + 0x48 * bl + 0x13; cl < 0x15; cl++, esi++) {
    if (m.u8(esi) === 0xff) continue;
    ebp = unitAt(m.u8(esi));
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    g.setd(0x1fb130, (g.d(0x1fb130) + unitStrength(g, ebp)) >>> 0);
  }
  if (g.d(0x1fb130) === 0) return true;
  if ((g.d(0x1fb130) | 0) > 0xffff) g.setd(0x1fb130, 0xffff);
  const bx = s16(m.u16(edi + (m.u8(ebp + 0x31) & 3) * 2 + 0xa) - g.w(0x1fb130));
  if (bx < 0) return true;
  const prod = ((g.b(0x17e727) << 4) * m.u8(edi + 9));
  if (prod > 0xffff) return true;
  return bx < s16(prod);
}

// FUN_0009b798: the CPU group chosen for territory `edx` (+0x14) goes there (FUN_0009b988 with the
// caller's ESI = `esi`, EAX = 1); its target +0xc is set when unset. CF (true) = the group has no leader
function fn9b798(g, esi, edx) {
  const m = g.m;
  const grp = GROUPS + 0x48 * m.u8(edx + 0x14);
  if (m.u32(grp + 0xc) === 0xffffffff) m.w32(grp + 0xc, edx);
  const l = m.u8(grp + 0x13);
  if (l === 0xff) return true;
  fn9b988(g, unitAt(l), esi, 1);
  return false;
}

// FUN_0009b721: CF (true) = no group found. The original loop advances EDI (the territory
// pointer) and never EBP: only the first CPU record (0x17e734) is looked at, 0xf0 times
function fn9b721(g, esi) {
  const m = g.m;
  const rec = CPUGRP;
  let edx = 0xffffffff;
  let ebx = s16(m.u16(esi + 0xc) - m.u16(esi + 0xa));
  for (let n = 0; n < 0xf0; n++) {
    if (m.u8(rec + 0x15) === 0 || esi === m.u32(rec) || m.u32(rec) === 0xffffffff) continue;
    if (!(m.u8(rec + 0x10) & 8) || (m.u8(rec + 0x10) & 0x10)) continue;
    const edi = m.u32(rec);
    if (m.s8(edi + 9) > m.s8(esi + 9)) continue;
    const d = s16(m.u16(edi + 0xc) - m.u16(edi + 0xa));
    if (d < 0) continue;
    if (ebx > d) continue;
    if (fn9b88c(g, edi)) continue;
    ebx = d;
    edx = edi;
  }
  if (edx === 0xffffffff) return true;
  return fn9b798(g, esi, edx);
}

// FUN_0009b7d9: the ready, idle-attack records (+0x10 bit 3 set, bit 4 clear) aiming at `esi`: their
// group is sent on (to its other target, or, the group having none or heading here, to the nearest
// own territory of ... the group address' low byte as the team: the original passes EDX = the
// group pointer to FUN_0009b48f, which compares DL)
function fn9b7d9(g, esi) {
  const m = g.m;
  for (let bl = 0, edi = CPUGRP; bl < 0xf0; bl++, edi += 0x16) {
    if (m.u8(edi + 0x15) === 0 || !(m.u8(edi + 0x10) & 8) || (m.u8(edi + 0x10) & 0x10) || esi !== m.u32(edi)) continue;
    const eax = GROUPS + 0x48 * bl;
    if (m.u8(eax + 0x13) === 0xff) continue;
    const tgt = m.u32(eax + 0xc);
    const ebp = unitAt(m.u8(eax + 0x13));
    if (tgt !== 0xffffffff && esi !== tgt) {
      if (m.u8(ebp + 0x31) & 4) fn9b988(g, ebp, tgt, 1);
      continue;
    }
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    const t = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e)); // CF not checked: TERR_END
    const near = nearestOwned(g, t, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), eax & 0xff);
    m.w32(eax + 0xc, near);
    fn9b988(g, ebp, near, 1);
  }
}

// FUN_0009b671: units listed at 0x1fb3b0 ([0x1fb134] entries) standing in a territory of
// another team where the CPU strength +0xa is not below the player's +0xc (FUN_0009b6c2, gated)
export function fn9b671(g) {
  const m = g.m;
  let n = g.d(0x1fb134);
  if (n === 0) return;
  for (let edi = S(0x1fb3b0); ; edi++) {
    const ebp = unitAt(m.u8(edi));
    const t = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    if (t !== TERR_END && (m.u8(ebp + 0x31) & 3) !== m.u8(t + 8) && m.u16(t + 0xa) >= m.u16(t + 0xc)) {
      fn9b6c2(g, t);
    }
    n = (n - 1) >>> 0;
    if (n === 0) return;
  }
}
