// A soldier entering a vehicle or building at the end of its walk (0x795d0 in the state-2
// walk end, +0x5b = 1 or 3): the unit takes the object's place and becomes the vehicle
// (FUN_00062c6e), leaves its group (FUN_00075d85) and leads a new one (FUN_00076278).
// Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { calcMapPosAndSpeed } from '../units.js';
import { findTerritory, TERR_END, removeOrder } from '../territory.js';
import { vehicleFromObject, vehicleInit, setGroupOrderWord } from '../spawn.js';
import { dropChains, leaveSlot, newWaypoint, followPath } from './movement.js';
import { teamMessage } from './flags.js';
import { unlock, releaseCpuQueue as removeCpuQueue, stopUnit, randomUnusedBit, groupLeavesList, deselect } from './orders.js';
import { speechRequest } from './speech.js';
import { accuracyBoost as groupBoost } from './engage.js';
import { becomeIdle } from './states.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);
const CPUGRP = S(0x17e734);
const w16 = (v) => v & 0xffff;

// FUN_00078d78: 128-pixel sector byte +0x38
function updateSector(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x38, ((m.u16(ebp + 0x2c) >> 7) + ((m.u16(ebp + 0x2e) >> 7) << 4)) & 0xff);
}

// 0x795d0: walk ended at object esi (+0x36) with +0x5b = 1 or 3 (within 20 px)
export function enterObject(g, ebp, esi) {
  const m = g.m;
  // (type pointer - 0xd5974) DIV BL 0x19: AL = type index, AH = remainder, both kept in
  // the word [0xf3e93]
  const ax = (m.u32(esi + 4) - S(0xd5974)) & 0xffff;
  const q = Math.floor(ax / 0x19);
  if (q > 0xff) return g.divideError(0x795ed, 'object type index (DIV BL 0x19)');
  const word = ((ax % 0x19) << 8) | q;
  g.setw(0xf3e93, word);
  if (m.u16(esi) === 0xffff || g.b(0x10746f + q) === 0) { m.w8(ebp + 0x5b, 0); return; }
  m.w16(ebp + 0x2c, w16(m.u16(esi) + g.w(0x13b6c0 + word * 4)));
  m.w16(ebp + 0x2e, w16(m.u16(esi + 2) + g.w(0x13b6c2 + word * 4)));
  updateSector(g, ebp);
  calcMapPosAndSpeed(g, ebp);
  m.w16(esi, 0xffff);
  m.w8(ebp + 0x8a, m.u8(ebp + 0x30));
  m.w8(ebp + 0x30, q);
  if (m.u8(ebp + 0x5b) === 3) { becomeVehicle(g, ebp, esi); return; }
  if (q === 5 || q === 0x15 || q === 0x16 || q === 0x17) { enterGun(g, ebp, esi); return; }
  // other types: RET with +0x5b left as it is
}

// 0x79690: the soldier mans the gun object esi (types 5, 0x15, 0x16, 0x17): the queued CPU
// order of group [0xf3f84] is dropped (FUN_00096779; EBX, ECX, ESI, EBP saved around it), the
// unit becomes the gun (FUN_00062fba), drops its chains (FUN_0007a326), leaves its group
// (FUN_00075d85, +0x5d restored from the saved AL afterwards), leads a new one (FUN_00076278),
// the CPU record (FUN_0009bfab), EBP restored, speech 0x833 (FUN_00046428), +0x5b = 0.
function enterGun(g, ebp, esi) {
  const m = g.m;
  removeOrder(g, g.d(0xf3f84)); // FUN_00096779
  vehicleInit(g, ebp, esi); // FUN_00062fba
  m.w8(ebp + 0x39, 6);
  dropChains(g, ebp); // FUN_0007a326
  const al = m.u8(ebp + 0x5d);
  g.setb(0x1d5bb4, 0);
  if (!leaveGroup(g, ebp)) return;
  m.w8(ebp + 0x5d, al);
  if (!newGroup(g, ebp)) return;
  cpuRecord(g, ebp); // FUN_0009bfab
  teamMessage(g, ebp, 0x833); // FUN_00046428
  m.w8(ebp + 0x5b, 0);
}

// FUN_0007979d (+0x5b = 3)
export function becomeVehicle(g, ebp, esi) {
  const m = g.m;
  vehicleFromObject(g, ebp, esi); // FUN_00062c6e
  if (m.u8(ebp + 0x30) !== 0x20) {
    const bl = m.u8(ebp + 0x30);
    if (bl === 0x19) {
      m.w16(ebp + 0x2c, w16(m.u16(ebp + 0x2c) + g.w(0x13b7b0 + bl * 4)));
      m.w16(ebp + 0x2e, w16(m.u16(ebp + 0x2e) + g.w(0x13b7b2 + bl * 4)));
    }
    m.w8(ebp + 0x39, 6);
    const ebx = m.u32(ebp + 8);
    m.w8((ebx + 0x15) >>> 0, 6);
    g.setb(0x1d5bb4, 0);
    if (!leaveGroup(g, ebp)) return;
    if (!newGroup(g, ebp)) return;
    cpuRecord(g, ebp); // FUN_0009bfab
  }
  // 0x797f0
  const grp = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  g.setd(0xf3f84, grp);
  m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
  m.w8(grp + 0x3a, 0);
  setGroupOrderWord(g, ebp); // FUN_00069da3
  m.w8(ebp + 0x5a, 0);
  dropChains(g, ebp);
  teamMessage(g, ebp, 0x834); // FUN_00046468
  m.w8(ebp + 0x5b, 0);
}

// FUN_00075d85: the unit leaves its group. Translated for members of groups that keep other
// units; returns false after a gate.
export function leaveGroup(g, ebp) {
  const m = g.m;
  g.setd(0x1d5b1d, GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff));
  if ((m.u8(ebp + 0x31) & 3) === g.b(0xfe91d)) {
    g.setb(0x11d5cf, 1);
    g.setb(0x11d5d0, 1);
    g.setb(0x11d5d1, 1);
  }
  forgetTarget(g, ebp); // FUN_000760f9
  leaveSlot(g, ebp); // FUN_000612c6
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
  if (m.u8(ebp + 0x5c) === 0) return true;
  const ebx = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  let al = m.u8(ebp + 0x5c);
  if (al === 0xff) al = 0;
  const dl = m.u8(ebx + 0x13 + al); // the slot's unit index
  m.w8(ebx + 0x13 + al, 0xff);
  m.w8(ebp + 0x5c, 0);
  g.setb(0x10d65b, m.u8(ebp + 0x5d));
  m.w8(ebp + 0x5d, 0xff);
  const n = (m.u8(ebx + 0x12) - 1) & 0xff;
  m.w8(ebx + 0x12, n);
  if (n !== 0) {
    if (al !== 0) {
      m.w8(ebx + 9, m.u8(ebx + 9) | 0x40);
      return true;
    }
    m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
    if (newLeader(g, ebp, ebx, dl)) return true; // FUN_00076143 CLC
  }
  return groupEmpty(g, ebp, ebx, dl);
}

// 0x75e2c: the group lost its last unit: its CPU byte 0x10d567 = 0xc8; the player's team gets
// the control panel refresh when FUN_0001bd7c sets CF; the building box of the group is closed;
// the team's unit count 0xfe934 - 1; a computer-player group frees its queue (FUN_00096779);
// the speaker is forgotten; the group that targeted the unit ([0x1f2198], FUN_000760f9) gets
// the "enemy destroyed" speech (FUN_0004602f, player's groups only) and the accuracy boost
// (FUN_00075810); a selection list holding the group (FUN_0006dae1, orders.js groupLeavesList) loses it [oracle: poke list-death-*]; the
// selection is dropped (FUN_00069a31); group +9 bit 0 cleared, +0x28/+0x2a = the unit's
// position; with [0x1d5bb4] (a death) the loss / kill counters and the score (FUN_00097028)
function groupEmpty(g, ebp, ebx, dl) {
  const m = g.m;
  const gi = g.b(0x10d65b);
  g.setb(0x10d567 + gi, 0xc8);
  const team = m.u8(ebp + 0x31) & 3;
  if (team === g.b(0xfe91d)) {
    // FUN_0001bd7c (on EBP, whose +0x5d is already 0xff): CF -> the refresh flag
    const gl = m.u8(ebp + 0x5d);
    if (gl === 0xff || m.u8(S(0x1e01c1) + gl) === 0) g.setb(0x11d5d3, 1);
  }
  if (ebx === g.d(0x10cc0e)) {
    g.setd(0x10cc0e, 0);
    g.setd(0x11eab8, 0);
  }
  g.setb(0xfe934 + team, g.b(0xfe934 + team) - 1);
  if (g.b(0xfe91e) === 0 && team === 1) removeCpuQueue(g, ebx); // FUN_00096779
  if (ebp === g.d(0xf4174)) g.setd(0xf4174, 0);
  if (g.d(0x1f2198) !== 0xffffffff) {
    const t = g.d(0x1f2198);
    if (team !== g.b(0xfe91d) && (m.u8(t + 0x31) & 3) === g.b(0xfe91d)) enemyDestroyedSpeech(g, t); // FUN_0004602f (EBP = the targeting unit)
    if ((t | 0) >= UNITS && (t | 0) <= S(0x16dad4)) groupBoost(g, t); // FUN_00075810
    g.setd(0x1f2198, 0xffffffff);
  }
  groupLeavesList(g, ebp, gi, dl); // FUN_0006dae1 / FUN_0006db89 / 0x75f34..0x76029
  if (((dl + 1) & 0xffff) === g.w(0xf3ce1)) deselect(g, ebx); // 0x76038: FUN_00069a31 (EBX = the group record)
  m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
  m.w16(ebx + 0x28, m.u16(ebp + 0x2c));
  m.w16(ebx + 0x2a, m.u16(ebp + 0x2e));
  if (g.b(0x1d5bb4) === 0) return true;
  const tpl = m.u32(ebx);
  const lo = g.d(0xf3f94);
  const score = (tpl | 0) >= (lo | 0) && (tpl | 0) <= ((lo + 0x61a8) | 0) ? groupScore(g, tpl) : 0;
  if (team === g.b(0xfe91d)) {
    g.setw(0xd6a4e, g.w(0xd6a4e) + 1);
    g.setw(0x10d465, g.w(0x10d465) + 1);
    g.setd(0xd6a54, g.d(0xd6a54) + score);
  } else {
    g.setw(0xd6a4c, g.w(0xd6a4c) + 1);
    g.setw(0x10d45f, g.w(0x10d45f) + 1);
    g.setd(0xd6a50, g.d(0xd6a50) + score);
  }
  return true;
}

// FUN_0004602f: the player's unit that targeted the dead one speaks (EAX = 4) a phrase of
// 0x11582b by a random unused bit of 7 ([0x10d2b5]); nothing while [0xf3f68] or a speech plays
// with [0x10cc12] in a network game
function enemyDestroyedSpeech(g, ebp) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 0x7f, g.w(0x10d2b5)); // FUN_00046086
  g.setw(0x10d2b5, used);
  const phrase = m.u16(S(0x11582b) + ((bit * 2) >>> 0));
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, phrase); // FUN_00043e70
}

// FUN_00097028: the score of a squad template (21 words from +0x1c: unit type records at
// [0xf3f94] + 0x2c * type, their stat records +0x55f0 + 0x2a * [+0x22]): per unit the average
// of the weighted stat bytes (weights [0x143380 + kind * 4]) plus the average of the record
// values (weights [0x1433cc + kind * 4]) times the weight +0xa; sums in 0x1dc5b8 / 0x1dc5bc /
// 0x1dc5c0, the total in 0x14368c
function groupScore(g, esi) {
  const m = g.m;
  if (m.u8(esi) === 0) return 0;
  g.setd(0x14368c, 0);
  const base = g.d(0xf3f94);
  const acc = { s: 0, n: 0 };
  const add = (v) => { acc.s = (acc.s + v) >>> 0; acc.n = (acc.n + 1) >>> 0; };
  const flush = () => { g.setd(0x1dc5b8, acc.s); g.setd(0x1dc5bc, acc.n); };
  for (let i = 0; i < 0x15; i++) {
    const w = m.u16(esi + 0x1c + i * 2);
    if (w === 0xffff) continue;
    const ebx = (base + ((0x2c * (w & 0xff)) & 0xffff)) >>> 0;
    const edi = (base + 0x55f0 + ((0x2a * m.u8(ebx + 0x22)) & 0xffff)) >>> 0;
    let ebp = m.u32(S(0x143380) + m.u8(edi + 1) * 4);
    acc.s = 0; acc.n = 0;
    [[0, 0x1c], [1, 0x1d], [2, 0x1e], [3, 0x1f], [4, 0x20], [5, 0x21], [6, 0x24]].forEach(([k, o]) => {
      const a = m.u8(ebp + k);
      if (a !== 0xff) add((a * m.u8(ebx + o)) & 0xffff);
    });
    flush();
    const avg1 = acc.s !== 0 ? Math.floor(acc.s / acc.n) >>> 0 : 0;
    g.setd(0x1dc5c0, avg1);
    ebp = m.u32(S(0x1433cc) + m.u8(edi + 1) * 4);
    acc.s = 0; acc.n = 0;
    [[1, 4], [3, 0x20], [4, 0x22], [5, 0x23], [7, 0x25], [8, 0x26], [9, 0x27]].forEach(([k, o]) => {
      const a = m.u8(ebp + k);
      if (a !== 0xff) add((a * m.u8(edi + o)) & 0xffff);
    });
    if (m.u8(ebp) !== 0xff) add((m.u8(ebp) * m.u16(edi + 2)) >>> 0);
    if (m.u8(ebp + 6) !== 0xff) add((((m.u8(ebp + 6) * m.u8(edi + 0x24)) & 0xffff) << 3) >>> 0);
    if (m.u8(ebp + 2) !== 0xff) add((((0x19 * m.u8(edi + 5)) & 0xffff) * m.u8(ebp + 2)) >>> 0);
    flush();
    let eax = acc.s !== 0 ? Math.floor(acc.s / acc.n) >>> 0 : 0;
    eax = (Math.imul(eax, m.u8(ebp + 0xa)) + g.d(0x1dc5c0)) >>> 0;
    g.setd(0x14368c, g.d(0x14368c) + eax);
  }
  return g.d(0x14368c);
}

// FUN_00076143 (EBX = the group, EBP = the leaving leader, DL = its index): the first listed
// member (+0x14..) becomes the leader (+0x13, +0x5c = 0xff) and takes over the old leader's
// path +0x14, order +0x5a / +0x50..+0x54 and +0x5f (FUN_00076213 moves the selection, the
// pointed unit and the speaker); a new leader walking back (state 7) becomes idle. Returns
// false (CF) when no member is listed (group position = the leader's, the selection dropped).
function newLeader(g, ebp, ebx, dl) {
  const m = g.m;
  let k = 0;
  while (k < 0x14 && m.u8(ebx + 0x14 + k) === 0xff) k++;
  if (k === 0x14) {
    m.w16(ebx + 0x28, m.u16(ebp + 0x2c));
    m.w16(ebx + 0x2a, m.u16(ebp + 0x2e));
    if (dl + 1 === g.w(0xf3ce1)) unlock(g); // FUN_00067945
    dropChains(g, ebp);
    return false;
  }
  const al = m.u8(ebx + 0x14 + k);
  m.w8(ebx + 0x14 + k, 0xff);
  m.w8(ebx + 0x13, al);
  // FUN_00076213
  if (dl + 1 === g.w(0xf3ce1)) {
    g.setw(0xf3ce1, al + 1);
    g.setw(0xf3deb, al + 1);
  }
  if (dl + 1 === g.w(0xf3de9)) g.setw(0xf3de9, al + 1);
  if (g.d(0xf4174) === UNITS + ((0xb8 * dl) & 0xffff)) g.setd(0xf4174, UNITS + ((0xb8 * al) & 0xffff));
  const path = m.u32(ebp + 0x14);
  m.w32(ebp + 0x14, 0);
  const cl = m.u8(ebp + 0x5a), ch = m.u8(ebp + 0x5f);
  const w50 = m.u16(ebp + 0x50), w52 = m.u16(ebp + 0x52), w54 = m.u16(ebp + 0x54);
  const nl = UNITS + ((al * 0xb8) & 0xffff);
  dropChains(g, nl); // FUN_0007a326
  m.w8(nl + 0x5c, 0xff);
  m.w32(nl + 0x14, path); // FUN_0001b130 (its duplicate check only executes a NOP)
  if (m.u8(nl + 0x79) === 2 && (cl === 5 || cl === 0xfb)) g.unsupported(0x761b9, 'new gun leader with an attack order (FUN_00075882)');
  m.w8(nl + 0x5a, cl);
  m.w8(nl + 0x5f, ch);
  m.w16(nl + 0x54, w54);
  m.w16(nl + 0x52, w52);
  m.w16(nl + 0x50, w50);
  if (m.u8(nl + 0x35) === 7) becomeIdle(g, nl); // FUN_00076e31
  return true;
}

// FUN_000760f9: groups whose target unit +0x3b is this unit drop it; [0x1f2198] = the leader of
// the last such group (-1: none)
function forgetTarget(g, ebp) {
  const m = g.m;
  const idx = Math.floor(((ebp - UNITS) & 0xffff) / 0xb8);
  if (idx > 0xff) return g.divideError(0x76102, 'unit index (DIV BL 0xb8)');
  g.setd(0x1f2198, 0xffffffff);
  for (let n = 0, esi = GROUPS; n < 0xf0; n++, esi += 0x48) {
    if (m.u8(esi + 0x3b) !== idx) continue;
    m.w8(esi + 0x3b, 0xff);
    if (m.u8(esi + 0x13) !== 0xff) g.setd(0x1f2198, UNITS + ((0xb8 * m.u8(esi + 0x13)) & 0xffff));
  }
}

// FUN_00076278: the unit leads a free group: first from the team's 0x78-group block (also
// requiring [0x10d567 + group] = 0), then from all groups; returns false after a gate
export function newGroup(g, ebp) {
  const m = g.m;
  if (g.b(0xff37b) === 0) g.setd(0xf4138, m.u32(GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)));
  const team = m.u8(ebp + 0x31) & 3;
  let found = null;
  if (g.b(0xfe91e) === 0 && team !== 0) {
    const ax = (0x78 * team) & 0xffff; // MUL AH: AX = AL * 0x78
    let bl = ax & 0xff;
    let esi = GROUPS + (((ax & 0xff) * 0x48) & 0xffff);
    for (let n = 0x78; n > 0 && found === null; n--, bl = (bl + 1) & 0xff, esi += 0x48) {
      if (m.u8(esi + 0x12) === 0 && m.u8(esi + 0x13) === 0xff && g.b(0x10d567 + bl) === 0) found = [esi, bl];
    }
  }
  if (found === null) { // 0x7629e: all groups, first 0x10d567-checked, then any
    for (let pass = 0; pass < 2 && found === null; pass++) {
      for (let n = 0, bl = 0, esi = GROUPS; n < 0xf0; n++, bl = (bl + 1) & 0xff, esi += 0x48) {
        if (m.u8(esi + 0x12) !== 0 || m.u8(esi + 0x13) !== 0xff) continue;
        if (pass === 0 && g.b(0x10d567 + bl) !== 0) continue;
        found = [esi, bl];
        break;
      }
    }
  }
  if (found === null) { g.unsupported(0x7631d, 'no free group (FUN_00076278 CF)'); return false; }
  const [esi, bl] = found;
  g.setb(0xfe934 + team, g.b(0xfe934 + team) + 1);
  g.setd(0xf3f7c, esi);
  const edi = joinAsLeader(g, ebp, bl);
  cpuRecord(g, ebp);
  m.w8(edi + 0x3f, 4);
  if (g.b(0xff37b) !== 0) return true;
  if (g.b(0x13ad30) !== 0) { m.w32(edi, g.d(0xf4138)); return true; }
  // 0x7636f: a free 0x52-byte record at 0x189b24 (else the last one) for the group's +0
  let r = S(0x189b24);
  let n = 0xf0;
  for (; n > 0; n--, r += 0x52) if (m.u8(r) === 0) break;
  if (n === 0) r -= 0x52;
  m.w32(edi + 4, g.d(0xf4138));
  m.w32(edi, r);
  m.w8(r, 1);
  const k = m.u8(ebp + 0x79);
  const src = (k === 2 || k === 1) ? g.d(0x13ad36 + m.u8(ebp + 0x30) * 4) : g.d(0x13ae6e + k * 4);
  for (let i = 0; i < 0x1a; i++) m.w8(r + 2 + i, m.u8(src + i));
  return true;
}

// FUN_00075bdb: split cl units off group eax (cl < its count, signed, else CF): each takes
// the last member slot (FUN_000764e4), drops its chains, leaves the group (FUN_00075d85, +0x5d
// restored), the first one leads a new group (FUN_00076278 with [0x13ad30] = 1, FUN_0009bfab;
// [0x1f219c] = that group, [0x1f2194] = the unit), the others join it (FUN_00076588, group
// +0x3f = 4). Returns the first split unit ([0x1f2194]) or null (CF). Gates return null too.
export function splitGroup(g, eax, cl) {
  const m = g.m;
  const s8 = (v) => (v << 24) >> 24;
  if (s8(cl) >= s8(m.u8(eax + 0x12))) return null;
  g.setb(0x1f219c, 0xff);
  const lead = UNITS + ((0xb8 * m.u8(eax + 0x13)) & 0xffff);
  for (; cl > 0; cl = (cl - 1) & 0xff) {
    // EBP pushed at 0x75bfc and popped at 0x75c84: every iteration starts from the leader
    const ebp = lastMember(g, lead); // FUN_000764e4
    if (ebp === null) return null;
    dropChains(g, ebp); // FUN_0007a326
    const al = m.u8(ebp + 0x5d);
    g.setb(0x1d5bb4, 0);
    if (!leaveGroup(g, ebp)) return null;
    m.w8(ebp + 0x5d, al);
    if (g.b(0x1f219c) !== 0xff) {
      const idx = Math.floor(((ebp - UNITS) & 0xffff) / 0xb8);
      if (idx > 0xff) return g.divideError(0x75c38, 'unit index (DIV BL 0xb8)');
      const esi = joinGroup(g, idx, g.b(0x1f219c)); // FUN_00076588
      m.w8(esi + 0x3f, 4);
    } else {
      g.setb(0x13ad30, 1);
      if (!newGroup(g, ebp)) return null;
      g.setb(0x13ad30, 0);
      cpuRecord(g, ebp); // FUN_0009bfab
      const bl = m.u8(ebp + 0x5d);
      if (bl === 0xff) return null;
      g.setb(0x1f219c, bl);
      g.setd(0x1f2194, ebp);
    }
  }
  return g.d(0x1f2194);
}

// FUN_00075c99 (EAX = the unit's group record, EBP = the unit): the unit leaves the group (FUN_00075d85, +0x5d restored) and leads
// a group of its own (FUN_00076278 with [0x13ad30] = 1, FUN_0009bfab; [0x1f219c] = that group, [0x1f2194] = the unit), or joins the
// group [0x1f219c] names when a gate of the leave set it. Returns the unit ([0x1f2194]) or null (CF: the group has no members, no
// group number left, or a gate)
export function splitMember(g, eax, ebp) {
  const m = g.m;
  if (m.u8(eax + 0x12) === 0) return null;
  g.setb(0x1f219c, 0xff);
  dropChains(g, ebp); // FUN_0007a326
  const al = m.u8(ebp + 0x5d);
  g.setb(0x1d5bb4, 0);
  if (!leaveGroup(g, ebp)) return null;
  m.w8(ebp + 0x5d, al);
  if (g.b(0x1f219c) !== 0xff) {
    const idx = Math.floor(((ebp - UNITS) & 0xffff) / 0xb8);
    if (idx > 0xff) return g.divideError(0x75cd7, 'unit index (DIV BL 0xb8)');
    const esi = joinGroup(g, idx, g.b(0x1f219c)); // FUN_00076588
    m.w8(esi + 0x3f, 4);
    return g.d(0x1f2194);
  }
  g.setb(0x13ad30, 1);
  if (!newGroup(g, ebp)) return null;
  g.setb(0x13ad30, 0);
  cpuRecord(g, ebp); // FUN_0009bfab
  const bl = m.u8(ebp + 0x5d);
  if (bl === 0xff) return null;
  g.setb(0x1f219c, bl);
  g.setd(0x1f2194, ebp);
  return g.d(0x1f2194);
}

// FUN_000764e4: the unit in the last used member slot (+0x27 down to +0x14) of unit ebp's group
function lastMember(g, ebp) {
  const m = g.m;
  let ebx = GROUPS + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff) + 0x27;
  for (let cl = 0x14; cl > 0; cl--, ebx--) {
    if (m.u8(ebx) !== 0xff) return UNITS + ((0xb8 * m.u8(ebx)) & 0xffff);
  }
  return null;
}

// FUN_00076588 (bl != 0xff): unit al joins group bl, as its leader when the group is empty
// (joinAsLeader), else in the first free member slot when it has fewer than 0x15 units.
// Returns ESI (the group). The CF result is not used by the callers translated here.
function joinGroup(g, al, bl) {
  const m = g.m;
  const edi = GROUPS + ((0x48 * bl) & 0xffff);
  const ebp = UNITS + ((0xb8 * al) & 0xffff);
  m.w8(ebp + 0x5d, bl);
  if (m.u8(edi + 0x12) === 0) { joinAsLeader(g, ebp, bl); return edi; }
  if (((m.u8(edi + 0x12) << 24) >> 24) >= 0x15) return edi;
  // REPNE SCASB for 0xff over +0x13.. (ECX = 0x16)
  let cx = 0x16, p = edi + 0x13, hit = false;
  while (cx > 0) { cx--; if (m.u8(p++) === 0xff) { hit = true; break; } }
  if (cx === 0) return edi; // JCXZ (also taken when the match is the last byte)
  if (!hit) return edi;
  const c = (cx - 1) & 0xff;
  m.w8(p - 1, al);
  m.w8(edi + 0x12, m.u8(edi + 0x12) + 1);
  m.w8(ebp + 0x5c, (0x14 - c) & 0xff);
  return edi;
}

// FUN_00076588 for an empty group bl: the unit becomes its leader
function joinAsLeader(g, ebp, bl) {
  const m = g.m;
  const edi = GROUPS + ((0x48 * bl) & 0xffff);
  m.w8(ebp + 0x5d, bl);
  m.w8(ebp + 0x5c, 0xff);
  m.w8(edi + 0x13, Math.floor(((ebp - UNITS) & 0xffff) / 0xb8) & 0xff);
  m.w8(edi + 0x12, m.u8(edi + 0x12) + 1);
  m.w16(edi + 0xa, 0);
  m.w8(edi + 0x11, 0);
  m.w8(edi + 0x3d, 0);
  m.w8(edi + 0x3b, 0xff);
  m.w32(edi + 0xc, 0xffffffff);
  m.w8(edi + 0x3a, 0);
  m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
  setGroupOrderWord(g, ebp); // FUN_00069da3
  m.w32(edi + 4, 0);
  m.w8(edi + 0x42, 0);
  m.w8(edi + 0x43, 0);
  m.w32(edi, g.d(0xf4194));
  return edi;
}

// FUN_0009bfab (+FUN_0009a641): the group's CPU record: +0x15 = 1 for an active team-1 unit
// (single player, unit in a group); then +0 = territory of the unit, +0x10 = 8, +0x11 = 0xff,
// +4 = 0
function cpuRecord(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0 || m.u8(ebp + 0x5c) === 0) return;
  const rec = CPUGRP + ((0x16 * m.u8(ebp + 0x5d)) & 0xffff);
  m.w8(rec + 0x15, 0);
  if ((m.u8(ebp + 0x31) & 3) !== 1 || !(m.u8(ebp + 0x31) & 4)) return;
  m.w8(rec + 0x15, 1);
  const t = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  if (t !== TERR_END) m.w32(rec, t);
  m.w8(rec + 0x10, 8);
  m.w8(rec + 0x11, 0xff);
  m.w32(rec + 4, 0);
}

// FUN_00062c26 (+0x62 bit 5: a soldier following the unit [+0x50], e.g. to its vehicle): a
// single waypoint at that unit's position + 8, mode +0x89 = 4 (FUN_00079fde), then the walk
// (FUN_0007a2d3). With nothing to walk (CF): the followed unit alive (+0x31 bit 2) gets its
// speed nibble 0xf (FUN_00057aba) and this unit state 0x12; otherwise this one stops
// (FUN_000775fd), loses +0x62 bit 5 and its member rank (+0x5c = 0).
export function followUnit(g, ebp) {
  const m = g.m;
  const tgt = m.u32(ebp + 0x50);
  newWaypoint(g, ebp, w16(m.u16(tgt + 0x2c) + 8), w16(m.u16(tgt + 0x2e) + 8), true); // FUN_000607b9 (CF not tested)
  m.w8(ebp + 0x89, 4);
  if (!followPath(g, ebp)) return;
  if (m.u8(tgt + 0x31) & 4) {
    const rec = m.u32(tgt + 8); // FUN_00057aac with EBP = the followed unit
    m.w8(rec + 4, (m.u8(rec + 4) & 0xf) | 0xf0);
    m.w8(ebp + 0x35, 0x12);
    return;
  }
  stopUnit(g, ebp);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xdf);
  m.w8(ebp + 0x5c, 0);
}
