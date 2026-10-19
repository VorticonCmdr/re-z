// Selection and orders from a left click in the playfield: FUN_00067d9a and what it reaches
// in the select (click on a unit) and move (click on open ground) cases, including the command
// layer FUN_00046a75 / FUN_00046e55. Static addresses in comments; every original branch that
// is not translated stops with g.unsupported.
import { S } from '../memory.js';
import { feetOnWater } from './idle.js';
import { rand } from '../core.js';
import { randAltEax, randAltRange, randRange } from './fxcommon.js';
import { speechRequest } from './speech.js';
import { buildingAt as buildingAtUS } from './unitsprites.js';
import { followPath, advancePath } from './movement.js';
import { findEnemyUnit } from './targeting.js';
import { isLiveEnemy } from './vehicles.js';
import { engage } from './engage.js';

const UNIT0 = 0x162e54;
const GROUP0 = 0x1857a4;
const s16 = (v) => (v << 16) >> 16;
const s8 = (v) => (v << 24) >> 24;

const groupOf = (g, ebp) => S(GROUP0) + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff);
// [EBX + obj2 immediate] with EBX = [0xf4158]: the DOS-memory copy of object 2
const obj2 = (g, imm) => (g.d(0xf4158) + S(imm)) >>> 0;
// keyboard shift state bytes tested before multi-selection (0xc00ec | 0xc00ed)
const shiftHeld = (g) => (g.m.u8(obj2(g, 0xc00ec)) | g.m.u8(obj2(g, 0xc00ed))) !== 0;

// FUN_000676b2: EBP = unit [0xf3ce1] - 1 (16-bit MUL; EAX keeps the zero high word)
export function selectedUnit(g) {
  return S(UNIT0) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
}

// FUN_00067d72 / inline copies: the cursor (or 0xf3d51/0xf3d53 with 0xfe97b)
function cursor(g) {
  if (g.b(0xfe97b) !== 0) return [g.w(0xf3d51), g.w(0xf3d53)];
  return [g.w(0xf3cdb), g.w(0xf3cdd)];
}

// FUN_00067d9a: left click in the playfield
export function playfieldLeftClick(g) {
  if (g.b(0x1a4709) === 2) return;
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x67dac, 'multiplayer playfield click');
    return;
  }
  if (g.d(0xf3f68) !== 0) return; // 0x6867e
  g.setb(0x11d5d0, 1);
  g.setb(0x11d5cf, 1);
  g.setb(0x11d5d1, 1);
  g.setb(0x11d5d2, 1);
  g.setd(0x10cbed, 0);
  if (g.b(0xfe968) & 2) return;
  const [ax, bx] = cursor(g);
  g.setw(0xf3e9b, ax);
  g.setw(0xf3e9d, bx);
  g.setw(0x1396c4, ax);
  g.setw(0x1396c6, bx);
  g.setw(0x1396c8, ax + g.w(0xf3f60));
  g.setw(0x1396ca, bx + g.w(0xf3f64));
  g.setb(0xff35c, 0);
  if (g.sb(0xff37d + g.b(0xfe91d)) >= 0) {
    g.unsupported(0x6872b, 'click with a pending placement 0xff37d[team] (0x6872b)');
    return;
  }
  if (g.b(0xff37c) !== 0) {
    g.unsupported(0x67e84, 'click while a drag box is open (FUN_00068881)');
    return;
  }
  if (g.b(0x11ed81) !== 0) {
    g.unsupported(0x67e93, 'click while placing a building (FUN_00026708)');
    return;
  }
  if (buildingHotspotAt(g) !== null) {
    g.unsupported(0x67ea1, 'click on a building hotspot (0x1e5108 list)');
    return;
  }
  // 0x67eea: FUN_0004357f is a CLC return in single player
  if (g.d(0x11eab4) !== 0) {
    g.unsupported(0x67f0e, 'click with a building selected (FUN_00068831)');
    return;
  }
  if (g.b(0xf3d5d) === 2) {
    g.unsupported(0x67f1f, 'cursor type 2 (FUN_00067d3c / FUN_0002b70a)');
    return;
  }
  if (g.b(0xf3d5d) === 5) {
    g.unsupported(0x67f3a, 'cursor type 5 (0x683d9)');
    return;
  }
  let cx = unitAt(g, true);
  if (cx === null) cx = unitAt(g, false);
  if (cx === null) {
    orderClick(g); // 0x68032
    return;
  }
  clickOnUnit(g, cx);
}

// 0x67f62: click on unit CX (1-based, from the LOOP counter of FUN_00078e69)
function clickOnUnit(g, cx) {
  const m = g.m;
  const ebp = S(UNIT0) + (((cx - 1) & 0xff) * 0xb8);
  if (m.u8(ebp + 0xa5) !== 0) { orderClick(g); return; }
  if (m.u8(ebp + 0x67) & 0x40) { orderClick(g); return; }
  if (!(g.b(0xff371) !== 0 && g.w(0xf3ce1) === 0)) {
    if (enteringVehicle(g, ebp) || (m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) {
      g.unsupported(0x683eb, 'click on an enemy (or boarding) unit (0x683eb)');
      return;
    }
  }
  let cxSel = cx;
  if ((m.u8(ebp + 0x62) & 0x20) && (m.u8(S(UNIT0) + m.u16(ebp + 0x50) + 0x31) & 4)) {
    cxSel = groupLeader(g, ebp);
  } else {
    if (m.u8(ebp + 0x35) === 0x12) { orderClick(g); return; }
    if (m.u8(ebp + 0x5c) !== 0) cxSel = groupLeader(g, ebp);
  }
  g.setd(0xf4138, groupOf(g, ebp));
  selectUnit(g, cxSel);
  if (g.d(0x10cc0e) === g.d(0xf4138)) {
    g.setd(0x11eab8, 0);
    g.setd(0x10cc0e, 0);
  }
}

// FUN_000694f8: CX = the group's leader + 1
function groupLeader(g, ebp) {
  return (g.m.u8(S(0x1857b7) + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff)) + 1) & 0xff;
}

// FUN_00068cae: CF for a unit marked 0xfe in +0x96, or a vehicle (+0x30 = 0x24) entering
// through one of the door states
function enteringVehicle(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x96) === 0xfe) return true;
  if (m.u32(ebp + 0x28) === 0x2084) return false;
  if (m.u8(ebp + 0x30) !== 0x24) return false;
  const al = m.u8(m.u32(ebp + 0x10)) & 0x7f;
  return [0x32, 0x2f, 0x30, 0x3a, 0x38, 0x39].includes(al);
}

// FUN_00027635: building hotspot (list 0x1e5108: x, y, record; 12 bytes, 0x8c entries) under
// the cursor while nothing is selected -> EBP or null
function buildingHotspotAt(g) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) {
    g.unsupported(0x2763e, 'FUN_00027635 with 0xf3f68 set (flags of the caller)');
    return null;
  }
  if (g.w(0xf3ce1) !== 0) return null;
  const [ax, bx] = cursor(g);
  let esi = S(0x1e5108);
  for (let n = 0; n < 0x8c; n++, esi += 0xc) {
    const x = m.u32(esi);
    if (x === 0xffffffff) return null;
    if (ax < x) continue;
    if (bx < m.u32(esi + 4)) continue;
    if (ax > ((x + 0x10) >>> 0)) continue;
    if (bx > ((m.u32(esi + 4) + 0x10) >>> 0)) continue;
    return m.u32(esi + 8);
  }
  return null;
}

// FUN_00078e69 (own = true: units boarded in a vehicle (+0x79 = 2) are skipped) /
// FUN_00078db3: unit under the cursor -> CX (0xf1 - remaining LOOP count = index + 1) or null
function unitAt(g, skipBoarded) {
  const m = g.m;
  g.setd(0xf404c, S(0x13b65c));
  let [ax, bx] = cursor(g);
  if (s16(ax) >= g.sw(0xf4104)) return null;
  ax = (ax + g.w(0xf3f60)) & 0xffff;
  bx = (bx + g.w(0xf3f64)) & 0xffff;
  const x0 = (ax - 0xe) & 0xffff, y0 = (bx - 0xe) & 0xffff;
  const x1 = (ax - 2) & 0xffff, y1 = (bx - 2) & 0xffff;
  let ebp = S(UNIT0);
  for (let ecx = 0xf0; ecx > 0; ecx--, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.u8(ebp + 0x35) === 0x12) continue;
    if (skipBoarded && m.u8(ebp + 0x79) === 2) continue;
    if (m.u8(ebp + 0x87) & 0x10) continue;
    let a = x0, b = y0, si = x1, di = y1;
    if (m.u8(ebp + 0x30) !== 0xff) {
      // FUN_00078f25: per-type hit box offsets (4 signed bytes, table [0xf404c] + 4 * class)
      const k = ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff) + g.d(0xf404c);
      a = (a + s8(m.u8(k))) & 0xffff;
      b = (b + s8(m.u8(k + 1))) & 0xffff;
      si = (si + s8(m.u8(k + 2))) & 0xffff;
      di = (di + s8(m.u8(k + 3))) & 0xffff;
    }
    const ux = m.s16(ebp + 0x2c), uy = m.s16(ebp + 0x2e);
    if (s16(a) > ux || s16(si) < ux || s16(b) > uy || s16(di) < uy) continue;
    return (0xf1 - ecx) & 0xffff;
  }
  return null;
}

// FUN_00069200: select unit AX (1-based)
export function selectUnit(g, ax) {
  const m = g.m;
  if (ax === 0xffff) { deselectAll(g); return; }
  if (g.b(0x10cdb3) !== 0) {
    g.unsupported(0x69375, 'select with 0x10cdb3 (centre view on the unit)');
    return;
  }
  g.setw(0xf3d77, 0);
  if (g.w(0xf3ce1) !== 0) {
    g.setw(0xf3d77, g.w(0xf3ce1));
    unlock(g);
  }
  g.setw(0xf3ce1, ax);
  g.setw(0xf3deb, ax);
  let ebp = selectedUnit(g);
  if (!(m.u8(ebp + 0x31) & 4)) { deselectAll(g); return; }
  if (g.b(0xff371) === 0 && g.b(0xfe91d) !== (m.u8(ebp + 0x31) & 3)) { deselectAll(g); return; }
  g.setd(0x11d648, ebp);
  if (m.u8(ebp + 0x67) & 0x40) { deselectAll(g); return; }
  g.setd(0xf41a8, groupOf(g, ebp));
  g.setb(0xfe984, 0);
  g.setb(0xff350, 0);
  // FUN_0006950a: 0xfe91f = 1 for a unit in state 4, 2 for a vehicle (+0x79 = 1)
  ebp = S(UNIT0) + ((((g.w(0xf3ce1) - 1) & 0xff) * 0xb8) & 0xffff);
  g.setb(0xfe91f, 0);
  if (m.u8(ebp + 0x35) === 4) g.setb(0xfe91f, 1);
  else if (m.u8(ebp + 0x79) === 1) g.setb(0xfe91f, 2);
  g.setd(0x11d6e0, 0);
  g.setb(0xfe92b, 1);
  g.setw(0xf3de9, 0);
  g.setw(0x1b1888, (g.d(0xf4118) + 0x10) & 0xffff);
  g.setw(0x1b188a, 0);
  pointedFromSelected(g); // FUN_00067a1d
  ebp = selectedUnit(g);
  if (m.s8(ebp + 0x5c) > 0) return;
  const grp = groupOf(g, ebp);
  m.w8(grp + 9, m.u8(grp + 9) | 2);
  if (m.u8(ebp + 0x5d) === 0xff) { deselectAll(g); return; }
  if (g.b(0x10d4c0) !== 0) return;
  acknowledge(g, ebp); // FUN_00045e73
  ebp = selectedUnit(g);
  g.setb(0xff210, 0xf8);
  const off = (ebp - S(UNIT0)) >>> 0;
  if (off > 0xffff || Math.floor(off / 0xb8) > 0xff) g.unsupported(0x69335, 'DIV CL overflow');
  g.setw(0xf4048, Math.floor((off & 0xffff) / 0xb8) & 0xff);
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  multiSelect(g); // FUN_0006d947
}

// 0x69362
function deselectAll(g) {
  g.setw(0xf3ce1, 0);
  g.setw(0xf3deb, 0);
}

// FUN_00067945: release the selected unit (its group loses bit 1 of +9)
export function unlock(g) {
  const m = g.m;
  if (g.w(0xf3ce1) === 0) return;
  const ebp = selectedUnit(g);
  if (!(m.s8(ebp + 0x5c) > 0)) {
    const grp = groupOf(g, ebp);
    m.w8(grp + 9, m.u8(grp + 9) & 0xfd);
  }
  g.setb(0xfe984, 0);
  g.setw(0xf3dcd, 0);
  g.setw(0xf3ce1, 0);
  g.setb(0xfe92b, 0);
  if (g.w(0xf3de9) !== 0) pointedFromSelected(g); // FUN_00067a4c
}

// FUN_00067a1d: toggle the pointed unit 0xf3de9 from the last selection 0xf3deb
function pointedFromSelected(g) {
  if (g.w(0xf3de9) !== 0) {
    g.setw(0xf3de9, 0);
    return;
  }
  const ax = g.w(0xf3deb);
  if (ax === 0) return;
  g.setw(0xf3de9, ax);
  g.setw(0xf3ce3, 0xffff);
}

// FUN_00045e73: spoken acknowledgement of a selection (speech request 4)
function acknowledge(g, ebp) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  let ebx = null;
  if (m.u8(ebp + 0x30) === 4) {
    const dx = m.u16(ebp + 0xa1);
    const names = [[0x7950, 0x10c], [0x614c, 0x10b], [0x6f54, 0x10a], [0x7350, 0x108], [0x6e53, 0x109], [0x7247, 0x107]];
    const hit = names.find(([n]) => n === dx);
    if (hit) {
      const r = randAltEax(g); // 0x45edd
      if ((r & 1) === 0) ebx = hit[1];
    }
  }
  if (ebx === null) {
    // FUN_00046086 with EBP = 0x3f: a random bit not yet used in the mask 0x10d2a7
    const [eax, mask] = randomUnusedBit(g, 0x3f, g.w(0x10d2a7));
    g.setw(0x10d2a7, mask);
    ebx = g.m.u16(S(0x1157bb) + ((eax + eax) >>> 0));
  }
  g.setd(0xf4174, 0);
  speechRequest(g, 4, ebx);
}

// FUN_00046086: EBP = mask of allowed bits, EBX = used bits -> [bit number, new used bits]
export function randomUnusedBit(g, ebp, ebx0) {
  let ecx = -1;
  for (let b = ebp; ; ) { ecx++; b >>>= 1; if (b === 0) break; }
  const r = randAltRange(g, 0, ecx); // FUN_0006f329 (BX = 0, CX = bit count)
  let cl = r & 0xff;
  let ebx = ebx0 & ebp;
  if (ebx === ebp) ebx = 0;
  let eax = 1;
  if (r !== 0) eax = (1 << (r & 0x1f)) >>> 0; // SHL EAX,CL
  for (let guard = 0; (eax & ebx & 0xffff) !== 0; guard++) {
    if (guard > 64) { g.unsupported(0x460b4, 'FUN_00046086 does not terminate'); break; }
    cl = (cl + 1) & 0xff;
    eax = (eax << 1) & ebp;
    if (eax === 0) { eax = 1; cl = 0; }
  }
  return [(r & 0xffffff00 | cl) >>> 0, (ebx | eax) >>> 0];
}

// FUN_00046a75: issue command [0xff210] for unit [0xf4048] (arguments 0xf3e0f..)
export function issueCommand(g) {
  g.setb(0x1d5abb, 0);
  if (g.b(0xff210) === 5) {
    const ebp = g.d(0xf4048);
    if (g.m.u8(ebp + 0x79) === 2) {
      g.unsupported(0x46b88, 'command 5 for a boarded unit (FUN_00075882)');
      return;
    }
  }
  if (g.b(0x134e88) !== 0) { immediateCommand(g); return; }
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x46ab1, 'multiplayer command queue');
    return;
  }
  if (g.b(0xf3f39) !== 0) {
    if (g.b(0x1436c4) !== 0) { immediateCommand(g); return; }
    if (s8(g.b(0xff210)) > -1 && (g.m.u8((g.d(0xf4048) + 0x31) >>> 0) & 3) === 1) {
      g.unsupported(0x46bcd, 'command for a team-1 unit (FUN_000965f4)');
      return;
    }
  }
  executeCommand(g);
  g.setb(0x1d5abb, 1);
}

// 0x46bd3: release the CPU-queue entry of the unit's group, then execute at once (0x1d5abb
// stays 0)
function immediateCommand(g) {
  const ebp = g.d(0xf4048);
  const ebx = S(GROUP0) + ((0x48 * g.m.u8((ebp + 0x5d) >>> 0)) & 0xffff);
  releaseCpuQueue(g, ebx);
  executeCommand(g);
}

// FUN_00096779: free the first CPU-queue entry (0xd6a68, 240 x 16) whose +4 = EBX
export function releaseCpuQueue(g, ebx) {
  const m = g.m;
  let esi = S(0xd6a68);
  for (let n = 0; n < 0xf0; n++, esi += 0x10) {
    if (m.u8(esi + 0xe) === 0xff) continue;
    if (m.u32(esi + 4) !== ebx) continue;
    m.w8(esi + 0xe, 0xff);
    return;
  }
}

// FUN_00046e55: execute command [0xff210]
export function executeCommand(g) {
  if (g.b(0x1a4709) === 1 && g.b(0xff210) !== 0xfa && g.b(0xff210) !== 0xf9) {
    g.unsupported(0x46e70, 'command recording (replay 0x1a4705)');
    return;
  }
  const al = g.b(0xff210);
  if (al === 0xf8) {
    // 0x471d0: select acknowledgement of unit [0xf4048] (8-bit MUL)
    const ebp = S(UNIT0) + ((g.b(0xf4048) * 0xb8) & 0xffff);
    selectAck(g, ebp);
    return;
  }
  if (al >= 0xf1) {
    g.unsupported(0x46ed6, `command 0x${al.toString(16)}`);
    return;
  }
  unitCommand(g, g.d(0xf4048), al);
}

// 0x46f59: unit command AL (1 = move, ...) for the unit at EBP = [0xf4048]; arguments
// 0xf3e0f/0xf3e11/0xf3e13 (x, y, extra)
function unitCommand(g, ebp, al) {
  const m = g.m;
  if (g.b(0x134e88) === 0 && (al === 5 || al === 3 || al === 2 || al === 1)) {
    leaderSelectionList(g, ebp); // FUN_0006d967
    const saved = g.d(0xf3e0f);
    groupsInSelection(g); // FUN_0006d55e
    g.setd(0xf3e0f, saved);
  }
  // 0x46f8c: FUN_0007586c
  if (m.u8(ebp + 0x79) === 2 && (al === 5 || al === 0xfb)) {
    g.unsupported(0x7587c, 'command for a boarded unit (FUN_00075882)');
    return;
  }
  m.w8(ebp + 0x5a, al);
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 0x20);
  if (!(al === 8 || al === 9 || al === 0xb || al === 0xc)) {
    if (g.b(0xff210) === 1) spreadInSelection(g, ebp); // FUN_0006d29b
    if (m.u8(ebp + 0x5c) !== 0) {
      const edx = groupOf(g, ebp);
      m.w8(edx + 0x3a, al);
      m.w16(edx + 0x2c, g.w(0xf3e0f));
      m.w16(edx + 0x2e, g.w(0xf3e11));
      m.w16(edx + 0x30, g.w(0xf3e13));
    }
  }
  // 0x46ff7
  if (al === 8 || al === 9) return;
  if (al === 5) m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
  m.w8(ebp + 0xad, 0xff);
  if (g.b(0xff210) === 5 || g.b(0xff210) === 2) {
    g.unsupported(0x4703a, 'attack command target test FUN_00049557');
    return;
  }
  // 0x47069
  m.w16(ebp + 0x50, g.w(0xf3e0f));
  m.w16(ebp + 0x52, g.w(0xf3e11));
  m.w16(ebp + 0x54, g.w(0xf3e13));
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xf7);
  if (g.b(0xff210) !== 0xc) m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xdf);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(ebp + 0x6c, 0);
}

// FUN_0006d967: a leader whose group is in a selection list makes it the list's first entry
function leaderSelectionList(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  if (!inSelectionList(g, m.u8(ebp + 0x5d))) return;
  g.unsupported(0x6d977, 'selection list reorder (FUN_0006d967)');
}

// FUN_0006d55e: the same command for the other groups of the unit's selection list
function groupsInSelection(g) {
  const m = g.m;
  const ebp = g.d(0xf4048);
  g.setd(0xf4154, ebp);
  if (m.u8(ebp + 0x5c) === 0) return;
  if (!inSelectionList(g, m.u8(ebp + 0x5d))) return;
  g.unsupported(0x6d57f, 'command for every group of a selection list');
}

// FUN_0006d29b: a move outside the fort spreads the groups of a selection list
function spreadInSelection(g, ebp) {
  const m = g.m;
  const sx = g.w(0xf3e0f), sy = g.w(0xf3e11);
  const ax = g.w(0xf3d1b), bx = g.w(0xf3d1d);
  if (sx >= ax && sx <= ax + 0xa0 && sy >= bx && sy <= bx + 0xa0) return;
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x6d2e5, 'multiplayer fort areas');
    return;
  }
  if (!inSelectionList(g, m.u8(ebp + 0x5d))) return;
  g.unsupported(0x6d3a7, 'spread target for a selection list group');
}

// FUN_000693f1: a selected group stops what it does (0x139891 = progress code + 0x100 per
// member reset); unit +0x35 states listed in 0x139837 are interruptible
function selectAck(g, ebp) {
  const m = g.m;
  const state = (code) => g.setd(0x139891, code);
  state(1);
  if (m.u8(ebp + 0x79) === 1) return;
  state(2);
  if (m.u8(ebp + 0x79) === 2) return;
  state(3);
  if (m.u8(S(0x139837) + m.u8(ebp + 0x35)) === 0) return;
  state(4);
  const grp = groupOf(g, ebp);
  g.setd(0xf4138, grp);
  if (m.u8(grp + 0x3a) !== 0) return;
  state(5);
  if (m.u8(grp + 0x10) !== 0) return;
  state(6);
  if (m.u8(ebp + 0x35) === 0x40) return;
  state(7);
  if (m.u8(ebp + 0x35) === 0x3d) return;
  state(8);
  salute(g, ebp); // FUN_000628b1
  const saved = g.d(0xf3f84);
  let esi = g.d(0xf4138);
  g.setd(0xf3f84, esi);
  esi += 0x14;
  for (let cl = 0x14; cl > 0; cl--, esi++) {
    const u = m.u8(esi);
    if (u === 0xff) continue;
    const e = S(UNIT0) + ((0xb8 * u) & 0xffff);
    if (m.u8(S(0x139837) + m.u8(e + 0x35)) === 0) continue;
    g.setd(0x139891, g.d(0x139891) + 0x100);
    stopUnit(g, e); // FUN_000775fd
  }
  g.setd(0xf3f84, saved);
}

// FUN_000628b1: state 0x2a (acknowledge animation) unless standing in water/bridge cells
function salute(g, ebp) {
  const m = g.m;
  if (feetOnWater(g, ebp)) return; // FUN_000622c6
  m.w8(ebp + 0x85, 0x25);
  m.w8(ebp + 0x35, 0x2a);
  m.w8(ebp + 0x86, 4);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7f, 0);
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x7d, 7);
}

// FUN_000775fd: unit stops and stands (state 1) with a random look-around timer; a pending
// order (+0x5a < 0) is re-examined. [0xf3f84] = the group.
export function stopUnit(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xf7);
  const ebx = g.d(0xf3f84);
  if (m.u8(ebp + 0x5c) === 0xff) m.w8(ebx + 0x3b, 0xff);
  if (m.u8(ebp + 0x79) === 2) return;
  if (m.u8(ebp + 0x79) !== 1) {
    m.w8(ebp + 0x35, 1);
    m.w16(ebp + 0x32, 1);
    m.w8(ebp + 0x3d, 8);
    m.w8(ebp + 0x3c, rand(g, 0x77637) & 3);
    m.w8(ebp + 0x40, m.u8(ebp + 0x39));
    m.w8(ebp + 0x41, 0);
    m.w8(ebp + 0x7a, randRange(g, 0xc, 0x40) & 0xff);
  }
  if (m.s8(ebp + 0x5a) >= 0) return;
  // 0x7765c: a pending move order continues its path (FUN_0007a2d3, the next waypoint
  // FUN_0007a395); an attack order (-5) engages an enemy in range of the group target, else
  // the order becomes active again (NEG); without a group target it is dropped
  if (m.u8(ebp + 0x5a) !== 0xfb) {
    if (m.u32(ebp + 0x14) === 0) return;
    if (!followPath(g, ebp)) return;
    if (advancePath(g, ebp).al === 0) return;
    followPath(g, ebp);
  }
  if (m.u8(g.d(0xf3f84) + 0x3b) === 0xff) {
    m.w8(ebp + 0x5a, 0);
    return;
  }
  const r = findEnemyUnit(g, ebp, 0, g.d(0xf3f84)); // FUN_00077515
  if (r.dh !== 0xff && ((r.dl * 2) & 0xff) <= m.u8(ebp + 4) && isLiveEnemy(g, ebp, r.dh)) {
    engage(g, ebp, r.dh); // FUN_00073e07
    return;
  }
  m.w8(ebp + 0x5a, (-m.u8(ebp + 0x5a)) & 0xff);
}

// FUN_0006d947 / FUN_0006d97d: multi-selection lists (0x18e804, 240 x 0xf4) for a shift
// click; a plain click resets 0xff370
function multiSelect(g) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) return;
  if (g.b(0x13994c) !== 0) return;
  const ebp = selectedUnit(g);
  if (m.u8(ebp + 0x79) === 2) return;
  if (m.u8(ebp + 0x30) === 0x24) return;
  // FUN_0007a6aa with [0xf3f84] = the group: CF when its members are mixed in +0x87 bit 5
  const grp = groupOf(g, ebp);
  if (mixedBit5(g, grp)) return;
  const al = m.u8(ebp + 0x5d);
  if (inSelectionList(g, al)) {
    g.unsupported(0x6db20, 'group already in a selection list (FUN_0006db17)');
    return;
  }
  if (g.b(0x1396e6) === 0 && !shiftHeld(g)) {
    g.setb(0xff370, 0xff);
    return;
  }
  g.unsupported(0x6d9ec, 'shift-click multi-selection list');
}

// FUN_0007a6aa: STC iff the group has members with and without +0x87 bit 5
export function mixedBit5(g, grp) {
  const m = g.m;
  const scan = (want) => {
    for (let i = 0; i < 0x15; i++) {
      const u = m.u8(grp + 0x13 + i);
      if (u === 0xff) continue;
      const set = (m.u8(S(UNIT0) + ((0xb8 * u) & 0xffff) + 0x87) & 0x20) !== 0;
      if (set === want) return true;
    }
    return false;
  };
  if (!scan(true)) return false; // FUN_00063c0d: CF -> CLC
  return scan(false); // FUN_00063c5f found -> STC
}

// FUN_0006dae1: is group AL in a selection list?
function inSelectionList(g, al) {
  const m = g.m;
  if (al === 0xff) return false;
  let esi = S(0x18e804);
  for (let dl = 0xf0; dl > 0; dl--, esi += 0xf4) {
    if (m.u8(esi) === 0xff) continue;
    if (m.u8(esi) === al) return true;
    for (let i = 1; i <= 0xf0; i++) if (m.u8(esi + i) === al) return true;
  }
  return false;
}

// 0x68032: click on the ground (or on a unit that cannot be selected)
function orderClick(g) {
  const m = g.m;
  if (g.b(0x10d43d + g.b(0xfe91d)) !== 0) {
    if (!shiftHeld(g) && g.d(0x11eab8) !== 0) {
      g.unsupported(0x6806e, 'click while a building is being placed (0x11eab8)');
      return;
    }
  }
  // 0x681a2
  if (g.w(0xf3ce1) === 0) {
    g.unsupported(0x685a4, 'click on the ground without a selection (building select / drag box)');
    return;
  }
  const ebp = selectedUnit(g);
  const cl0 = (((m.u8(ebp + 0x62) & 3) << 4) + 0x14) & 0xff; // CL of FUN_000676b2
  if (m.u8(ebp + 0x79) === 2) {
    g.unsupported(0x68420, 'order for a boarded unit (FUN_00072cbb)');
    return;
  }
  const type = m.u8(ebp + 0x30);
  if ((type === 0x20 && m.u8(ebp + 0x8b) !== 3 && m.u8(ebp + 0x8b) !== 0xf) || type === 0x22) {
    g.unsupported(0x6827b, 'order for unit type 0x20/0x22 (AX/BX of FUN_000676b2 reach FUN_00028cce)');
    return;
  }
  if (type === 0x24) {
    g.unsupported(0x68434, 'order for unit type 0x24');
    return;
  }
  if (type === 0x26) {
    g.unsupported(0x682fe, 'order for unit type 0x26');
    return;
  }
  if (nearOwnFort(g, ebp, g.w(0x1396c8), g.w(0x1396ca))) return; // FUN_00029090 CF: 0x682fd
  if (m.u8(ebp + 0x79) === 1) {
    g.unsupported(0x68221, 'order for a vehicle (+0x79 = 1)');
    return;
  }
  const t = cursorTerrain(g, ebp); // FUN_00068f0f: ZF from OR AL,AL
  if (t.al !== 0 || g.w(0xf3db7) === 4) {
    g.unsupported(0x68258, 'order on special terrain / cursor type 4 (FUN_0002acb0, FUN_000726b1)');
    return;
  }
  // 0x6827b
  if (g.w(0xf3db7) === 0 || g.w(0xf3db7) === 0xae4) return;
  // FUN_00028cce with the registers left by FUN_00019e97: AX = the class value, BX = the
  // cursor y & 0xfff0 (PUSHAD: only the memory effects of FUN_00028e6e remain)
  const b = buildingAt(g, t.al, t.bx);
  if (b !== null && m.u8(g.d(0xf4154) + 4) === 0) {
    if (g.b(0xfe91d) !== cl0) return;
  }
  if (g.b(0xf3d5d) === 2) {
    g.unsupported(0x682aa, 'order with cursor type 2 (attack move)');
    return;
  }
  g.setb(0x11567c, 0);
  const sel = moveOrder(g); // FUN_00073008
  if (sel === null) return;
  setOrderCursor(g, sel, 0xabb); // FUN_00069dbe with EBP from FUN_00073008
}

// FUN_00067d3c: cursor map position
function mapCursor(g) {
  const [ax, bx] = cursor(g);
  return [(ax + g.w(0xf3f60)) & 0xffff, (bx + g.w(0xf3f64)) & 0xffff];
}

// FUN_00028e6e: alive building at (ax, bx) (stores 0xf3e93/0xf3e95, 0xf4154 on a hit)
function buildingAt(g, ax, bx) {
  return buildingAtUS(g, ax, bx, false);
}

// FUN_00029090: is the map point (esi, edi) inside the own fort area (0xa0 square from the
// team's fort corner 0xf3d1b..) on a cell the unit cannot stand on? CF
export function nearOwnFort(g, ebp, esi, edi) {
  const t = g.b(0xfe91d);
  const corner = t === 0 ? 0xf3d1f : t === 2 ? 0xf3d23 : t === 3 ? 0xf3d27 : 0xf3d1b;
  const ax = g.w(corner), bx = g.w(corner + 2);
  if (!(esi >= ax && esi <= ax + 0xa0 && edi >= bx && edi <= bx + 0xa0)) return false;
  g.unsupported(0x290fd, 'order target inside the own fort area');
  return false;
}

// FUN_00068f0f -> FUN_00019e97: terrain class under the cursor for the unit's movement
// (0xf3e93/0xf3e95 = map position; 0x11d6ba / 0x1d59c5 = plane 0 / plane 1 cells,
// 0x11d64c = plane-1 class) -> AL (0 = plain ground)
function cursorTerrain(g, ebp) {
  const m = g.m;
  const [ax, bx] = mapCursor(g);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  const esi = S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8;
  g.setb(0x11d6ba, m.u8(esi));
  const c1 = m.u8(esi + 0x4000);
  g.setb(0x1d59c5, c1);
  const eax = c1 & 0x7f;
  g.setd(0x11d64c, eax);
  if (m.u8(ebp + 0x79) === 0xf || m.u8(ebp + 0x30) === 0x26 ||
    (m.u8(ebp + 0x30) === 0x20 && m.u8(ebp + 0x8b) === 0xf)) {
    g.unsupported(0x19eda, 'terrain class table for vehicles / types 0x20, 0x26');
    return { al: 0, bx: bx & 0xfff0 };
  }
  return { al: m.u8(S(0x1071d1) + eax), bx: bx & 0xfff0 };
}

// FUN_00069dbe: order cursor word +0xa3 of the unit, and of all members for a leader
export function setOrderCursor(g, ebp, bx) {
  const m = g.m;
  m.w16(ebp + 0xa3, bx);
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  const esi = S(0x1857b7) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  for (let i = 0; i < 0x15; i++) {
    const u = m.u8(esi + i);
    if (u === 0xff) continue;
    m.w16(S(0x162ef7) + ((0xb8 * u) & 0xffff), bx);
  }
}

// FUN_00073008: move order for the selected unit's group to the cursor
function moveOrder(g) {
  const m = g.m;
  g.setd(0xf4154, selectedUnit(g)); // 0x73008: EBP (the selected unit) on entry
  const bp = (((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff;
  let [ax, bx] = mapCursor(g);
  const sel = S(UNIT0) + bp;
  if (m.u8(sel + 0x79) === 1) {
    g.unsupported(0x730cf, 'move order for a vehicle');
    return null;
  }
  if (g.b(0x11567c) !== 0) {
    g.unsupported(0x73041, 'move order with 0x11567c (marker target FUN_0002b70a)');
    return null;
  }
  // 0x73060: object under the target (FUN_000291d1 with 0x11d769 = 1)
  g.setb(0x11d769, 1);
  const obj = objectAt(g, ax, bx);
  if (obj) {
    g.unsupported(0x7307c, 'move order onto an object (0xd5974 records)');
    return null;
  }
  // 0x730cf
  const b = buildingAtUS(g, ax, bx, false);
  if (b) {
    g.unsupported(0x730e5, 'move order onto a building');
    return null;
  }
  const f = fortEntrance(g, ax, bx);
  if (f) {
    g.unsupported(0x730dc, 'move order onto a fort entrance cell');
    return null;
  }
  if (targetBlocked(g, ax, bx)) {
    g.setb(0x11567c, 0); // 0x73113
    // the caller then runs FUN_00069dbe with EBP = 0x36xxxx | 16-bit offset (garbage)
    g.unsupported(0x73113, 'blocked move target: order cursor written through a partial EBP');
    return null;
  }
  // 0x730e5
  g.setw(0x19ccc4, ax);
  g.setw(0x19ccc6, bx);
  g.setd(0x19ccc8, 0xffffffff);
  g.setw(0x1b37ec, (ax - 1) & 0xffff);
  g.setw(0x1b37ee, bx);
  g.setw(0xf3e13, 0);
  const ebp = sel;
  if (m.u8(ebp + 0x30) === 0x24 && m.u32(ebp + 0x28) !== 0x2084) {
    const r = m.u32(ebp + 0x28);
    if (m.u8(ebp + 0x87) & 0x40) m.w8(r + 0xf, m.u8(r + 0xf) & 0xfb);
    else m.w8(r + 6, m.u8(r + 6) & 0xfb);
    m.w32(ebp + 0x28, 0x2084);
  }
  g.setd(0xf4048, ebp);
  setOrderCursor(g, ebp, g.b(0x11567c) !== 0 ? 0xac3 : 0xabb);
  g.setb(0xff210, 1);
  g.setd(0xf3e0f, g.d(0x19ccc4));
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  g.setw(0xf3d09, g.w(0xf3ce1));
  g.setb(0xfe928, 0x17);
  orderMarker(g); // FUN_000732a5
  g.setb(0xff331, 0);
  g.setb(0xff304, 3);
  orderSpeech(g); // FUN_00045f7d
  unlock(g);
  g.setb(0xff370, 0xff);
  // FUN_00072ff7: RET
  g.setb(0x11567c, 0);
  return ebp;
}

// FUN_000291d1: object (200 records of 0x28 at 0x1b188c) whose box contains (ax, bx); the
// last examined record pointer is left in 0xf4134 (EDI) and the end of the table in 0xf40c0
function objectAt(g, ax, bx) {
  const m = g.m;
  let esi = S(0x1b188c);
  let edi = null; // the caller's EDI until a record passes the first two tests
  let hit = null;
  for (let n = 0; n < 0xc8; n++, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    if (g.b(0x11d6f0) === 0 && !(m.u8(esi + 0xd) & 0x50)) continue;
    if (s16(ax) < m.s16(esi)) continue;
    if (s16(bx) < m.s16(esi + 2)) continue;
    edi = m.u32(esi + 4);
    let edx;
    if (g.b(0x11d769) === 0) edx = (((m.u8(edi + 0x12) + 1) & 3) << 3) & 0xff;
    else edx = m.u8(edi + 0x14);
    if (s16((ax - edx) & 0xffff) > m.s16(esi)) continue;
    if (s16((bx - edx) & 0xffff) > m.s16(esi + 2)) continue;
    hit = esi;
    break;
  }
  g.setb(0x11d769, 0);
  if (edi === null) {
    g.unsupported(0x7306d, 'FUN_000291d1 examined no record: 0xf4134 gets the caller EDI');
    return hit;
  }
  g.setd(0xf4134, edi);
  g.setd(0xf40c0, hit === null ? esi : hit);
  return hit;
}

// FUN_00069141: fort entrance cells (plane-1 classes 0x14/0x15/0x3c/0x3d) -> CF; else
// 0x1396e0 = 0xff
function fortEntrance(g, ax, bx) {
  const esi = S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8;
  const c = g.m.u8(esi + 0x4000) & 0x7f;
  if (c === 0x14 || c === 0x15 || c === 0x3c || c === 0x3d) return true;
  g.setb(0x1396e0, 0xff);
  return false;
}

// FUN_00068fff: is any corner (+-7) of the target blocked for the selected unit's terrain
// table +0x18 (0xf415c)? CF
export function targetBlocked(g, ax, bx) {
  const m = g.m;
  const ebp = selectedUnit(g);
  g.setd(0xf415c, m.u32(ebp + 0x18));
  for (const [dx, dy] of [[-7, -7], [7, -7], [-7, 7], [7, 7]]) {
    // FUN_0006911b
    const x = (ax + dx) & 0xffff, y = (bx + dy) & 0xffff;
    const esi = S(0xf6910) + (x >>> 4) + (y & 0xfff0) * 8;
    const c = m.u8(esi + 0x4000) & 0x7f;
    if (m.u8((c + g.d(0xf415c)) >>> 0) === 0xff) return true;
  }
  return false;
}

// FUN_000732a5: order marker position 0xfe958/0xfe95a (unless 0xfe962) and kind 0xfe95c
function orderMarker(g) {
  g.setd(0xfe963, 0xffffffff);
  let [ax, bx] = cursor(g);
  ax = (ax + g.w(0xf3d5f) + g.w(0xf3f60)) & 0xffff;
  bx = (bx + g.w(0xf3d61) + g.w(0xf3f64)) & 0xffff;
  if (g.b(0xfe962) === 0) {
    g.setw(0xfe958, ax);
    g.setw(0xfe95a, bx);
  }
  g.setw(0xfe95c, g.w(0xf3db7));
  g.setb(0xfe962, 0);
}

// FUN_00045f7d: spoken order acknowledgement (speech request 4, phrase from 0x1157c7)
function orderSpeech(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [eax, mask] = randomUnusedBit(g, 0xff, g.w(0x10d2a9));
  g.setw(0x10d2a9, mask);
  const ebx = g.m.u16(S(0x1157c7) + ((eax + eax) >>> 0));
  g.setd(0xf4174, 0);
  speechRequest(g, 4, ebx);
}
