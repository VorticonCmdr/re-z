// Computer player (single player, team 1): FUN_00099740 and the routines of its turn.
// Records: territories 0x17de88 (64 x 0x1e, CPUPLRnn.DAT), per-group CPU records 0x17e734
// (240 x 0x16: +0 current territory, +4/+0xc target territories, +0x10 flags, +0x11, +0x12,
// +0x13 countdown, +0x15 active), groups 0x1857a4 (240 x 0x48, +0x13.. members).
// Profiling markers: the original stores the address after each `PUSHFD; PUSHAD; JMP` in the
// code-object dword 0x67193 before the call (m.w32(S(0x67193), S(addr))).
import { S } from '../memory.js';
import { register } from '../pass.js';
import { startMove } from './movement.js';
import { productionRate } from './draw.js';
import * as P from './cpuplan.js';
import * as O from './cpuorders.js';
import {
  TERR, TERR_END, UNITS, GROUPS, CPUGRP, findTerritory, groupLeader, fn96824, fn96c38, fn96d00, fn9bc5c, fn99bd5,
} from '../territory.js';

const s16 = (v) => (v << 16) >> 16;
const u16 = (v) => v & 0xffff;
// the routine marker the original writes before each step; `g.markHook` (tests: the oracle's
// '@ADDR#N:poke' events) runs at the same point
const mark = (g, a) => { g.m.w32(S(0x67193), S(a)); if (g.markHook) g.markHook(a); };

// FUN_0009a6b9: group record of CPU record `rec` (DIV BL / MUL BL on AX)
export function cpuGroup(g, rec) {
  const q = Math.floor(((rec - CPUGRP) & 0xffff) / 0x16);
  if (q > 0xff) return g.divideError(0x9a6c1, 'FUN_0009a6b9: CPU record index');
  return GROUPS + q * 0x48;
}

// FUN_0009bb0f: per active CPU record, +0 = the territory of its team-1 leader (-1 without a
// leader; unchanged when the leader stands outside every territory) and +0x10 bit 3 = the
// leader is not in a vehicle (+0x79 != 2)
export function updateRecords(g) {
  const m = g.m;
  for (let n = 0xf0, edi = CPUGRP, edx = GROUPS; n > 0; n--, edi += 0x16, edx += 0x48) {
    if (m.u8(edi + 0x15) === 0) continue;
    m.w8(edi + 0x10, m.u8(edi + 0x10) & 0xf7);
    let esi = 0xffffffff;
    const l = m.u8(edx + 0x13);
    if (l !== 0xff) {
      const ebp = UNITS + 0xb8 * l;
      const al = m.u8(ebp + 0x31);
      if ((al & 4) && (al & 3) === 1) {
        if (m.u8(ebp + 0x79) !== 2) m.w8(edi + 0x10, m.u8(edi + 0x10) | 8);
        esi = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
        if (esi === TERR_END) continue; // JC: +0 keeps its value
      }
    }
    m.w32(edi, esi);
  }
}

// FUN_000975e2
function fn975e2(g) {
  const m = g.m;
  g.setb(0x1fb12f, 0);
  for (let cl = 0xf0, esi = CPUGRP; cl > 0; cl--, esi += 0x16) {
    if (m.u8(esi + 0x15) === 0) continue;
    if (!(m.u8(esi + 0x10) & 8) || !(m.u8(esi + 0x10) & 0x10)) continue;
    if (!(m.u8((m.u32(esi) + 0x18) >>> 0) & 2)) continue;
    if (fn97625(g, esi)) continue;
    P.fn98019(g, esi);
  }
}

// FUN_00097625: CF (true) = the group's target (group +0x2c/+0x2e with order +0x3a = 1) or the
// leader's next waypoint is the spot (0x50, 0x48) / (0x50, -0x30) off [0xf3d1f]/[0xf3d21];
// then [0x1fb12f] = 1
export function fn97625(g, esi) {
  const m = g.m;
  const grp = cpuGroup(g, esi);
  const hit = () => { g.setb(0x1fb12f, 1); return true; };
  if (m.u8(grp + 0x3a) === 1) {
    const ax = u16(m.u16(grp + 0x2c) - 0x50);
    const bx = u16(m.u16(grp + 0x2e) - 0x48);
    if (ax === g.w(0xf3d1f) && bx === g.w(0xf3d21)) return hit();
  }
  const ebp = groupLeader(g, esi);
  if (!ebp) return false;
  const ebx = m.u32(ebp + 0x14);
  if (ebx === 0 || ebx === 0xffffffff) return false;
  if (u16(m.u16(ebx) - 0x50) !== g.w(0xf3d1f)) return false;
  let ax = u16(m.u16(ebx + 2) - 0x48);
  if (ax === g.w(0xf3d21)) return hit();
  ax = u16(ax + 0x78);
  if (ax === g.w(0xf3d21)) return hit();
  return false;
}

// FUN_00099d72: per active record whose +0x13 countdown has run out: if its territory is not
// owned by the CPU (+8 != 1, +0x18 & 3 = 0) and the leader (not kind 4, not in a vehicle)
// is within 0x80 px of the territory's flag cell, walk the leader there; +0x13 = 100
function approachFlags(g) {
  const m = g.m;
  for (let n = 0xf0, esi = CPUGRP; n > 0; n--, esi += 0x16) {
    if (m.u8(esi + 0x15) === 0) continue;
    const c = (m.u8(esi + 0x13) - 1) & 0xff;
    m.w8(esi + 0x13, c);
    if (!(c & 0x80)) continue;
    m.w8(esi + 0x13, (c + 1) & 0xff);
    const edi = m.u32(esi);
    if (m.u8((edi + 8) >>> 0) === 1) continue;
    if (m.u8((edi + 0x18) >>> 0) & 3) continue;
    const ebp = groupLeader(g, esi);
    if (!ebp) continue;
    if (m.u8(ebp + 0x30) === 4 || m.u8(ebp + 0x79) === 2) continue;
    const fx = u16((m.u8((edi + 0x12) >>> 0) << 4) + 8);
    g.setw(0x14381a, fx);
    const dx = s16(fx - m.u16(ebp + 0x2c) - 8);
    const fy = u16((m.u8((edi + 0x13) >>> 0) << 4) + 8);
    g.setw(0x14381c, fy);
    const dy = s16(fy - m.u16(ebp + 0x2e) - 8);
    const d = ((dx * dx) + (dy * dy)) >>> 0; // two 16-bit IMULs, 32-bit sum
    if (d >= 0x4000) continue;
    startMove(g, ebp, u16(g.w(0x14381a) - 8), u16(g.w(0x14381c) - 8));
    m.w8(esi + 0x13, 0x64);
  }
}

// FUN_00099f59: mark (+0x1d bit 0) the territories within the radar range of the CPU's
// type-8 buildings (range (0x50 * min(rate, 0x19))^2 around the building position)
function radarTerritories(g) {
  const m = g.m;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) m.w8(esi + 0x1d, m.u8(esi + 0x1d) & 0xfe); // 9a033
  for (let n = 0x23, ebp = S(0x17c0d8); n > 0; n--, ebp += 0x1e) {
    const off = ebp - S(0x17c0d8);
    if (off !== 0 && (off & 0xffff) % 0x50 !== 0) continue; // DIV DL: AH = remainder
    if (off !== 0 && Math.floor((off & 0xffff) / 0x50) > 0xff) return g.divideError(0x99f76, 'FUN_00099f59: building index');
    if (m.s16(ebp) < 0) continue;
    if (m.u8(ebp + 4) !== 8) continue;
    if (m.u8(m.u32(ebp + 0x1e) + 8) !== 1) continue;
    let al = productionRate(g, ebp, 0x99f95); // FUN_00041c81
    if (al >= 0x1a) al = 0x19;
    const r = (al * 0x50) | 0;
    g.setd(0xf4144, Math.imul(r, r) >>> 0);
    g.setd(0xf4138, m.u16(ebp));
    g.setd(0xf413c, m.u16(ebp + 2));
    // FUN_00099fd5
    for (let k = 0, t = TERR; k < 0x40; k++, t += 0x1e) {
      if (m.s16(t) < 0) continue;
      if (!(m.u8(t + 0x18) & 3)) {
        const ex = s16((m.u8(t + 0x12) << 4) - g.d(0xf4138));
        const ey = s16((m.u8(t + 0x13) << 4) - g.d(0xf413c));
        const d = ((ex * ex) + (ey * ey)) >>> 0;
        if (d > g.d(0xf4144)) continue;
      }
      m.w8(t + 0x1d, m.u8(t + 0x1d) | 1);
    }
  }
}

// the CPU player's periodic planning (0x99885..0x99bcf), run when [0x14382c] runs out
function plan(g) {
  mark(g, 0x99867);
  fn9bc5c(g);
  g.setb(0x143b86, g.b(0x143b86) ^ 1);
  g.setd(0x1f94ac, 0);
  if (g.b(0x1437ce) === 0) {
    mark(g, 0x998a8);
    radarTerritories(g);
    fn96c38(g);
    fn96d00(g);
  }
  mark(g, 0x998dd);
  P.fn96509(g);
  mark(g, 0x9990c);
  P.fn964ac(g);
  mark(g, 0x99939);
  fn99bd5(g);
  mark(g, 0x9995a);
  P.fn972b4(g);
  mark(g, 0x99983);
  O.fn9aae9(g);
  mark(g, 0x999b1);
  O.fn9abe7(g);
  mark(g, 0x999dd);
  O.fn9aa4e(g);
  mark(g, 0x99a09);
  if (O.fn9a372(g)) return; // JC 0x99bd4
  for (const [a, f] of [[0x99a3f, O.fn9a4ec], [0x99a71, O.fn9a6d0], [0x99aa1, O.fn9b010], [0x99acc, O.fn9b1df],
    [0x99af8, O.fn9b0ba], [0x99b1f, O.fn9a7ce], [0x99b52, O.fn9a101], [0x99b7b, O.fn9a164], [0x99baa, O.fn9b671]]) {
    mark(g, a);
    f(g);
  }
}

// FUN_00099740: computer player, called every pass. The turn runs in single player with the
// computer enabled on passes where `animation` cleared 0xfe91b (every second pass).
export function cpuPlayer(g) {
  fn96824(g);
  mark(g, 0x99749);
  for (let i = 0; i < 0x40; i++) { // FUN_0009b09c
    const e = TERR + i * 0x1e;
    if (g.m.u16(e + 0x16) !== 0) g.m.w16(e + 0x16, g.m.u16(e + 0x16) - 1);
  }
  if (g.b(0xfe91e) !== 0 || g.w(0xf3f39) === 0 || g.b(0xfe91b) !== 0) return;
  mark(g, 0x997a3);
  updateRecords(g);
  mark(g, 0x997cd);
  fn975e2(g);
  mark(g, 0x997f3);
  approachFlags(g);
  if (g.b(0x1437ce) !== 0) {
    mark(g, 0x99826);
    radarTerritories(g);
    fn96c38(g);
    fn96d00(g);
  }
  const c = (g.d(0x14382c) - 1) >>> 0;
  g.setd(0x14382c, c);
  if (!(c & 0x80000000)) return;
  plan(g);
}

register(0x99740, cpuPlayer);
