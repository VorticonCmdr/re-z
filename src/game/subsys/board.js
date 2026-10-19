// A soldier entering a vehicle or building at the end of its walk (0x795d0 in the state-2
// walk end, +0x5b = 1 or 3): the unit takes the object's place and becomes the vehicle
// (FUN_00062c6e), leaves its group (FUN_00075d85) and leads a new one (FUN_00076278).
// Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { calcMapPosAndSpeed } from '../units.js';
import { findTerritory, TERR_END, removeOrder } from '../territory.js';
import { vehicleFromObject, vehicleInit, setGroupOrderWord } from '../spawn.js';
import { dropChains, leaveSlot } from './movement.js';
import { teamMessage } from './flags.js';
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
  if (q > 0xff) throw new Error('ZED.EXE 0x795ed: DIV overflow');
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
function becomeVehicle(g, ebp, esi) {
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
function leaveGroup(g, ebp) {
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
  const dl = m.u8(ebx + 0x13 + al); // the unit's own index
  m.w8(ebx + 0x13 + al, 0xff);
  m.w8(ebp + 0x5c, 0);
  g.setb(0x10d65b, m.u8(ebp + 0x5d));
  m.w8(ebp + 0x5d, 0xff);
  const n = (m.u8(ebx + 0x12) - 1) & 0xff;
  m.w8(ebx + 0x12, n);
  if (n === 0) {
    g.unsupported(0x75e2c, 'last unit left its group (FUN_00075d85: selection, counters, CPU queue)');
    return false;
  }
  if (al !== 0) {
    m.w8(ebx + 9, m.u8(ebx + 9) | 0x40);
    return true;
  }
  m.w8(ebx + 9, m.u8(ebx + 9) & 0xfe);
  return newLeader(g, ebp, ebx, dl); // FUN_00076143 (CF: 0x75e2c, gated there)
}

// FUN_00076143: the first member (slots +0x14..+0x27) of group ebx leads it in place of the
// unit ebp (index dl): selection / pointed / speech references move to it (FUN_00076213), the
// old leader's path +0x14 becomes the new leader's (chains dropped first, FUN_0001b130), with
// +0x5a, +0x5f and +0x50..+0x55; a new leader in state 7 becomes idle (FUN_00076e31).
// Returns false after a gate.
function newLeader(g, ebp, ebx, dl) {
  const m = g.m;
  let p = ebx + 0x14;
  let n = 0x14;
  let hit = false;
  while (n > 0) { n--; if (m.u8(p++) !== 0xff) { hit = true; break; } } // REPE SCASB
  if (!hit) {
    g.unsupported(0x761e1, 'no member left to lead the group (FUN_00076143 CF, then 0x75e2c)');
    return false;
  }
  const al = m.u8(p - 1);
  m.w8(p - 1, 0xff);
  m.w8(ebx + 0x13, al);
  moveReferences(g, al, dl); // FUN_00076213
  const edx = m.u32(ebp + 0x14);
  m.w32(ebp + 0x14, 0);
  const cl = m.u8(ebp + 0x5a), ch = m.u8(ebp + 0x5f);
  const w50 = m.u16(ebp + 0x50), w52 = m.u16(ebp + 0x52), w54 = m.u16(ebp + 0x54);
  const nl = UNITS + ((al * 0xb8) & 0xffff);
  dropChains(g, nl); // FUN_0007a326
  m.w8(nl + 0x5c, 0xff);
  m.w32(nl + 0x14, edx); // FUN_0001b130 (its duplicate check only executes a NOP)
  if (m.u8(nl + 0x79) === 2 && (cl === 5 || cl === 0xfb)) {
    g.unsupported(0x761b9, 'new group leader is boarded with order 5 / 0xfb (FUN_00075882)');
    return false;
  }
  m.w8(nl + 0x5a, cl);
  m.w8(nl + 0x5f, ch);
  m.w16(nl + 0x54, w54);
  m.w16(nl + 0x52, w52);
  m.w16(nl + 0x50, w50);
  if (m.u8(nl + 0x35) === 7) becomeIdle(g, nl); // FUN_00076e31
  return true;
}

// FUN_00076213: references to unit dl (selected [0xf3ce1] / [0xf3deb], pointed [0xf3de9], both
// 1-based; the speech unit [0xf4174]) move to unit al
function moveReferences(g, al, dl) {
  if (((dl + 1) & 0xffff) === g.w(0xf3ce1)) {
    g.setw(0xf3ce1, al + 1);
    g.setw(0xf3deb, al + 1);
  }
  if (((dl + 1) & 0xffff) === g.w(0xf3de9)) g.setw(0xf3de9, al + 1);
  if (g.d(0xf4174) === UNITS + ((0xb8 * dl) & 0xffff)) g.setd(0xf4174, UNITS + ((0xb8 * al) & 0xffff));
}

// FUN_000760f9: groups whose target unit +0x3b is this unit drop it; [0x1f2198] = the leader of
// the last such group (-1: none)
function forgetTarget(g, ebp) {
  const m = g.m;
  const idx = Math.floor(((ebp - UNITS) & 0xffff) / 0xb8);
  if (idx > 0xff) throw new Error('ZED.EXE 0x76102: DIV overflow');
  g.setd(0x1f2198, 0xffffffff);
  for (let n = 0, esi = GROUPS; n < 0xf0; n++, esi += 0x48) {
    if (m.u8(esi + 0x3b) !== idx) continue;
    m.w8(esi + 0x3b, 0xff);
    if (m.u8(esi + 0x13) !== 0xff) g.setd(0x1f2198, UNITS + ((0xb8 * m.u8(esi + 0x13)) & 0xffff));
  }
}

// FUN_00076278: the unit leads a free group: first from the team's 0x78-group block (also
// requiring [0x10d567 + group] = 0), then from all groups; returns false after a gate
function newGroup(g, ebp) {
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
      if (idx > 0xff) throw new Error('ZED.EXE 0x75c38: DIV overflow');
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
