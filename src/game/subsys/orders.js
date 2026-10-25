// Selection and orders from a left click in the playfield: FUN_00067d9a and what it reaches
// in the select (click on a unit) and move (click on open ground) cases, including the command
// layer FUN_00046a75 / FUN_00046e55. Static addresses in comments; every original branch that
// is not translated stops with g.unsupported.
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { feetOnWater } from './idle.js';
import { rand } from '../core.js';
import { randAltEax, randAltRange, randRange } from './fxcommon.js';
import { speechRequest } from './speech.js';
import { buildingAt as buildingAtUS } from './unitsprites.js';
import { unitsInBox } from './dragbox.js';
import { fn68feb, removeOrder, queueOrder } from '../territory.js';
import { centreOnBuilding, buildingAtMap, selectBuilding, panelClick, panelDrag, productionCommandExec } from './building.js';
import { takeQueuedGun, placeGun, placementClick } from './gunplace.js';
import { followPath, advancePath } from './movement.js';
import { findEnemyUnit } from './targeting.js';
import { isLiveEnemy } from './vehicles.js';
import { engage } from './engage.js';
import { objectBox, boxRecordPlain, terrainClass } from './ordercheck.js';
import { enemyClick, soldierAttack, vehicleClick } from './attackclick.js';
import { boxRecordAt, buildingDoorAt, objectNear } from './probe.js';
import { groupSum78d2a } from './control.js';
import { markerNear } from './walk.js';
const m0 = (g, a) => g.m.u8(a);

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
    placementClick(g, issueCommand); // 0x6872b: the held gun is placed
    return;
  }
  if (g.b(0xff37c) !== 0) {
    // FUN_00068881: the drag box end follows the cursor
    g.setb(0xfe97d, 0);
    const [x, y] = cursor(g);
    g.setd(0xf41dc, x);
    g.setd(0xf41e0, y);
    return;
  }
  if (g.b(0x11ed81) !== 0) {
    panelDrag(g); // FUN_00026708: the building panel is being dragged
    return;
  }
  if (buildingHotspotAt(g) !== null) {
    g.unsupported(0x67ea1, 'click on a building hotspot (0x1e5108 list)');
    return;
  }
  // 0x67eea: FUN_0004357f is a CLC return in single player
  if (g.d(0x11eab4) !== 0 && panelClick(g)) return; // FUN_00068831 (always STC)
  if (g.b(0xf3d5d) === 2) {
    // 0x67f1f: the marker pointer: a marker record (FUN_0002b70a) near the point makes the click an order (0x6827b)
    const [mx, my] = mapCursor(g);
    if (markerNear(g, mx, my) !== null) {
      const ebp = selectedUnit(g);
      orderTail(g, (((m0(g, ebp + 0x62) & 3) << 4) + 0x14) & 0xff, mx, my);
      return;
    }
  }
  if (g.b(0xf3d5d) === 5) {
    // 0x67f3a: the cursor over the selected own gun / unit: its order 0xd (FUN_0006867f), the order word -1 (FUN_00069dbe)
    const ebp = selectedUnit(g);
    if (!(m0(g, ebp + 0x67) & 0x40) && (m0(g, ebp + 0x31) & 4)) {
      selfOrder(g, ebp);
      return;
    }
  }
  let cx = unitAt(g, true);
  if (cx === null) cx = unitAt(g, false);
  if (cx === null) {
    orderClick(g); // 0x68032
    return;
  }
  clickOnUnit(g, cx);
}

// 0x683d9: FUN_0006867f (order 0xd for the selected unit with the order word 0xabb, the speech FUN_00045f7d while the unit's
// class is its +0x8b, then deselect unless it is a gun) and FUN_00069dbe with EAX = -1
function selfOrder(g, ebp) {
  const m = g.m;
  g.setb(0xff210, 0xd);
  g.setd(0xf4048, ebp);
  setOrderCursor(g, ebp, 0xabb);
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  const cls = m.u8(ebp + 0x79);
  m.w8(ebp + 0x79, m.u8(ebp + 0x8b));
  orderSpeech(g); // FUN_00045f7d
  m.w8(ebp + 0x79, cls);
  if (cls !== 2) {
    unlock(g); // FUN_00067945
    g.setw(0xf3deb, 0);
  }
  setOrderCursor(g, ebp, 0xffff);
}

// 0x67f62: click on unit CX (1-based, from the LOOP counter of FUN_00078e69)
function clickOnUnit(g, cx) {
  const m = g.m;
  const ebp = S(UNIT0) + (((cx - 1) & 0xff) * 0xb8);
  if (m.u8(ebp + 0xa5) !== 0) { orderClick(g); return; }
  if (m.u8(ebp + 0x67) & 0x40) { orderClick(g); return; }
  if (!(g.b(0xff371) !== 0 && g.w(0xf3ce1) === 0)) {
    if (enteringVehicle(g, ebp) || (m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) {
      enemyClick(g); // 0x683eb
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
export function unitAtCursor(g, skipBoarded) { return unitAt(g, skipBoarded); }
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
  if (off > 0xffff || Math.floor(off / 0xb8) > 0xff) return g.divideError(0x69335, 'selected unit index (DIV CL 0xb8)');
  g.setw(0xf4048, Math.floor((off & 0xffff) / 0xb8) & 0xff);
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  multiSelect(g); // FUN_0006d947
}

// FUN_00069a31: deselect (Space or a short right click with a selection): release the unit,
// reset the current selection list, then the speech request 2 with the caller's EBX
// (FUN_00043e70 stores it in 0xf4168 / 0xf41bc)
export function deselect(g, ebx) {
  if (g.w(0xf3ce1) === 0) return;
  unlock(g);
  g.setb(0xff370, 0xff);
  // FUN_000699d1: RET
  g.setd(0xf4174, 0);
  speechRequest(g, 2, ebx);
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
  // 0x46a7c: command 5 for a boarded unit (class +0x79 = 2: a gun) goes to 0x46b88: FUN_00075882 is NOP / RET, then 0x46b8d: the checks of
  // [0x134e88] (the immediate command, 0x46a97) and of the multiplayer queue (0x46aab) are skipped [static; oracle: poke boarded-issue-*]
  let boarded = false;
  if (g.b(0xff210) === 5 && g.m.u8((g.d(0xf4048) + 0x79) >>> 0) === 2) { cover('boarded:issue'); boarded = true; }
  if (!boarded) {
    if (g.b(0x134e88) !== 0) { immediateCommand(g); return; }
    if (g.b(0xfe91e) !== 0) {
      g.unsupported(0x46ab1, 'multiplayer command queue');
      return;
    }
  }
  if (g.b(0xf3f39) !== 0) {
    if (g.b(0x1436c4) !== 0) { immediateCommand(g); return; }
    // 0x46b9f..0x46bbe: a command byte above -1 (signed), no multiplayer, a team-1 unit
    if (s8(g.b(0xff210)) > -1 && g.b(0xfe91e) === 0 && (g.m.u8((g.d(0xf4048) + 0x31) >>> 0) & 3) === 1) {
      // 0x46bcd: FUN_000965f4 for a team-1 unit (the computer player's command queue): the group's old entry goes, the command is queued
      // (src/game/territory.js, as the computer player's own orders FUN_00046a75); [0x1d5abb] stays 0
      const ebp = g.d(0xf4048);
      removeOrder(g, S(GROUP0) + ((0x48 * g.m.u8((ebp + 0x5d) >>> 0)) & 0xffff)); // FUN_00096768 / FUN_00096779
      g.cmdQueued = queueOrder(g); // FUN_0009661f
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
  if (al === 0xff) {
    productionCommandExec(g); // 0x470a1
    return;
  }
  if (al === 0xfe) {
    boxSelectCommand(g); // 0x4712c
    return;
  }
  if (al === 0xfb) {
    disbandList(g, g.b(0xf3e0f)); // 0x471c5
    return;
  }
  if (al === 0xf7) { takeQueuedGun(g); return; } // 0x471bf FUN_00047383
  if (al === 0xfc) { placeGun(g); return; } // 0x471b9 FUN_000472f8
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
  // 0x46f8c: FUN_0007586c: for class 2 and AL = 5 / 0xfb it calls FUN_00075882 = NOP / RET: nothing changes (AX and the registers are as for other units)
  if (m.u8(ebp + 0x79) === 2 && (al === 5 || al === 0xfb)) cover('boarded:command');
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
  if (g.b(0xff210) === 5) {
    // 0x4704a: an attack on a position (+0xd80 = the unit word, the point 0xf3e11 / 0xf3e13) inside an
    // object box (FUN_00049557) marks +0xad = 1
    if (objectBox(g, g.w(0xf3e11), g.w(0xf3e13))) m.w8(ebp + 0xad, 1);
  } else if (g.b(0xff210) === 2) {
    if (objectBox(g, g.w(0xf3e0f), g.w(0xf3e11))) m.w8(ebp + 0xad, 1);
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

// FUN_0006d967: a squad leader (+0x5c = 0xff) whose group is in a selection list becomes the
// list's leader ([ESI] = [ESI + ECX], ECX = the index FUN_0006dae1 found it at)
function leaderSelectionList(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  const al = m.u8(ebp + 0x5d);
  const esi = findSelectionList(g, al);
  if (esi === null) return;
  m.w8(esi, al);
}

// FUN_0006d55e: the same command for the other squads of the unit's selection list (command
// layer with [0x134e88] = 1: at once), each as FUN_0006d5fc adapts it to its unit kind
function groupsInSelection(g) {
  const m = g.m;
  const ebp = g.d(0xf4048);
  g.setd(0xf4154, ebp);
  if (m.u8(ebp + 0x5c) === 0) return;
  let esi = findSelectionList(g, m.u8(ebp + 0x5d));
  if (esi === null) return;
  m.fill(S(0x13994e), 0xf0, 0); // FUN_0006d4ce
  esi += 1;
  for (let cl = 0xf0; cl > 0; cl--, esi++) {
    if (m.u8(esi) === 0xff) continue;
    const ebx = S(GROUP0) + ((0x48 * m.u8(esi)) & 0xffff);
    if (m.u8(ebx + 0x13) === 0xff) continue;
    const e = S(UNIT0) + ((0xb8 * m.u8(ebx + 0x13)) & 0xffff);
    if (e === g.d(0xf4154)) continue;
    g.setd(0xf4048, e);
    if (m.u8(e + 0x79) === 2 || m.u8(e + 0x30) === 0x24) continue;
    const saved = g.d(0xf4154);
    const savedCmd = [g.b(0xff210), g.d(0xf3e0f), g.d(0xf3e13)]; // PUSHAD/POPAD keep registers only
    if (!adaptCommand(g)) { // FUN_0006d5fc: CF = not for this squad
      g.setb(0x134e88, 1);
      issueCommand(g);
      g.setb(0x134e88, 0);
    }
    void savedCmd;
    g.setd(0xf4154, saved);
  }
}

// FUN_0006d5fc: adapt command [0xff210] for the squad of unit [0xf4048] (a leader of the selected unit's selection
// list); CF = skip it. Command 1 (move) takes the selected squad's order marker kind. Commands 2 and 5 look up a case in
// the class tables 0x139f10.. (by the unit's class CL: kind 4 by its +0x79 through 0x115860, else 0x115839 by kind; the
// ground attack 0xd80 by the squad's grenades DH) and run it: 0 = as given, 1 / 2 = command 2 on the group at [0xf3e11],
// 3 = a move to the point, 5 = command 5 on the group's leader, 6 = copy +0x28 [static; vehicle classes 0xf / 0x26 gated]
function adaptCommand(g) {
  const m = g.m;
  const dl = g.b(0xff210);
  const ebp = g.d(0xf4048);
  const marker = () => { // 0x6d78a: caseD_0
    let ax = m.u16(g.d(0xf4154) + 0xa3);
    if (ax === 0xacb || ax === 0xffff || ax === 0xac3) ax = 0xabb;
    setOrderCursor(g, ebp, ax);
    return false;
  };
  if (dl === 1) return marker();
  let cl, dh = 0;
  if (m.u8(ebp + 0x30) === 4) {
    const sum = groupSum78d2a(g, ebp);
    dh = sum & 0xff;
    cl = g.b(0x115860 + (((sum & 0xffffff00) | m.u8(ebp + 0x79)) >>> 0));
  } else cl = g.b(0x115839 + m.u8(ebp + 0x30));
  let esi = 0x139f10;
  if (dl === 5) {
    esi = 0x139f1e;
    if (g.w(0xf3e0f) === 0xd80) {
      esi = 0x139f48;
      const sel = g.d(0xf4154);
      if (m.u8(sel + 0x30) !== 0x26) {
        esi = 0x139f56; // 0x6d676
        // 0x6d67b: the selected unit is of class 0xf and the target point's cell (plane 1) is class 0x3b / 0x33: the table 0x139f56
        const cell = S(0xf6910) + (g.w(0xf3e11) >>> 4) + (g.w(0xf3e13) & 0xfff0) * 8 + 0x4000;
        const c1 = m.u8(sel + 0x79) === 0xf ? m.u8(cell) & 0x7f : 0;
        if (!(m.u8(sel + 0x79) === 0xf && (c1 === 0x3b || c1 === 0x33))) {
          let ebpX = sel; // EBP at 0x6d6b0 (FUN_0006d6b0 on)
          if (dh === 0) {
            ebpX = ebp;
            if (m.u8(ebp + 0x79) === 0xf) dh = groundAttackProbe(g, dh); // 0x6d6c1
          }
          if (cl === 0xd) { // 0x6d739: the class the unit had before (+0x8b) decides again
            cl = g.b(0x115860 + m.u8(ebpX + 0x8b));
            dh = 0;
            if (cl === 5) dh = groundAttackProbe(g, dh); // JZ 0x6d6c1
          }
          esi = dh === 0 ? 0x139f3a : 0x139f2c; // 0x6d752
        }
      }
    }
  } else if (dl !== 2) return g.divideError(0x6d772, `command 0x${dl.toString(16)} in FUN_0006d5fc: XOR EAX, EAX / XOR EDX, EDX / DIV EAX (0x6d76e)`);
  const c = g.b(esi + cl);
  const saved = [g.b(0xff210), g.w(0xf3e0f), g.w(0xf3e11), g.w(0xf3e13)];
  const restore = () => { g.setb(0xff210, saved[0]); g.setw(0xf3e0f, saved[1]); g.setw(0xf3e11, saved[2]); g.setw(0xf3e13, saved[3]); };
  const nested = (cursor) => { // CALL FUN_00046a75 with 0x134e88 = 1, then the marker kind on the leader
    g.setb(0x134e88, 1);
    issueCommand(g);
    g.setb(0x134e88, 0);
    setOrderCursor(g, g.d(0xf4048), cursor);
  };
  if (c === 0 || c === 4) return marker(); // 0x6d78a
  if (c === 1 || c === 2) { // 0x6d7ba: command 2 on the group [0xf3e0f] ('~' of it) by its record offset
    const grp = (~g.w(0xf3e0f)) & 0xff;
    g.setw(0xf3e11, (0x48 * grp) & 0xffff);
    g.setw(0xf3e0f, 0xfb2e);
    g.setb(0xff210, 2);
    nested(0xadf);
    restore();
    return true;
  }
  if (c === 3) { // 0x6d83e: a move to (0xf3e11, 0xf3e13)
    g.setw(0xf3e0f, saved[2]);
    g.setw(0xf3e11, saved[3]);
    g.setw(0xf3e13, 2);
    g.setb(0xff210, 1);
    nested(0xabb);
    restore();
    return true;
  }
  if (c === 5) { // 0x6d8b7: command 5 on the leader of the group at record offset [0xf3e11]
    const grp = S(GROUP0) + g.w(0xf3e11);
    if (m.u8(grp + 0x13) !== 0xff) {
      g.setw(0xf3e0f, m.u8(grp + 0x13));
      g.setw(0xf3e13, 0);
      g.setb(0xff210, 5);
      nested(0xadf);
    }
    restore();
    return true;
  }
  if (c === 6) { // 0x6d776
    m.w32(ebp + 0x28, m.u32(g.d(0xf4154) + 0x28));
    return false;
  }
  g.unsupported(0x6d767, `FUN_0006d5fc case ${c}`);
  return true;
}

// 0x6d6c1: the ground attack's point (0xf3e11, 0xf3e13) lies in a plain box record or on an alive building (FUN_0002ac6c,
// FUN_00028e6e with 0x13ad0c = 1): DH becomes 1; the registers FUN_00028e6e stores (0xf3e93 / 0xf3e95 / 0xf4154) come back [static]
function groundAttackProbe(g, dh) {
  const save = [g.d(0xf3e93), g.d(0xf3e95), g.d(0xf4154)];
  let hit = boxRecordPlain(g, g.w(0xf3e11), g.w(0xf3e13));
  if (!hit) {
    g.setb(0x13ad0c, 1);
    hit = buildingAtUS(g, g.w(0xf3e11), g.w(0xf3e13), false) !== null;
    g.setb(0x13ad0c, 0);
  }
  g.setd(0xf3e93, save[0]);
  g.setd(0xf3e95, save[1]);
  g.setd(0xf4154, save[2]);
  return hit ? 1 : dh;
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
  const r = findSelectionListAt(g, m.u8(ebp + 0x5d));
  if (r === null || r.idx === 0) return; // the list's leader keeps the target
  // 0x6d3af: the first free place of the spread table 0x139a3e (offsets, doubled for a vehicle)
  // from entry 0 (a vehicle: 9; XOR CX,CX clears the list index), not taken yet (0x13994e) and
  // passable (FUN_0006d4df), within 0x4b0 tries; the order target moves by its offset (for the
  // squads after it too: the target is shared)
  const veh = m.u8(ebp + 0x79) === 1;
  g.setd(0xf4154, ebp);
  let ecx = veh ? 9 : 0; // 0x6d3bb: a vehicle squad takes the places from 9 on, its offsets doubled
  for (let n = 0x4b0; n > 0; n--) {
    if (m.u8(S(0x13994e) + ecx) === 0) {
      let ox = m.u16(S(0x139a3e) + ecx * 4), oy = m.u16(S(0x139a40) + ecx * 4);
      if (m.u8(g.d(0xf4154) + 0x79) === 1) { ox = (ox + ox) & 0xffff; oy = (oy + oy) & 0xffff; }
      g.setd(0xf4140, ox);
      g.setd(0xf4144, oy);
      const ax = (ox + g.w(0xf3e0f)) & 0xffff;
      const bx = (oy + g.w(0xf3e11)) & 0xffff;
      let ok = !(ax & 0x8000) && !(bx & 0x8000);
      if (ok && g.b(0xff210) === 1) {
        const saved = g.d(0xf4154);
        if (buildingAt(g, ax, bx) !== null && m.u8(g.d(0xf4154) + 4) === 0) ok = false; // FUN_00028e6e
        g.setd(0xf4154, saved);
      }
      if (ok && !spreadBlocked(g, ax, bx, g.d(0xf4154))) {
        m.w8(S(0x13994e) + ecx, 1);
        g.setw(0xf3e0f, g.w(0xf3e0f) + g.d(0xf4140));
        g.setw(0xf3e11, g.w(0xf3e11) + g.d(0xf4144));
        return;
      }
    }
    ecx = (ecx & ~0xff) | ((ecx + 1) & 0xff);
    if ((ecx & 0xff) === 0xf0) {
      m.fill(S(0x13994e), 0xf0, 0); // FUN_0006d4ce
      ecx = m.u8(g.d(0xf4154) + 0x79) === 1 ? 9 : 0;
    }
  }
}

// FUN_0006d4df: CF = (AX, BX) is no place for unit EBP: outside the map (0xf3d17/0xf3d19),
// within 8 px of its top or left edge, on an object of kind 0x1f, or impassable (FUN_00068feb)
function spreadBlocked(g, ax, bx, ebp) {
  const m = g.m;
  if (ax > g.w(0xf3d17) || bx > g.w(0xf3d19)) return true;
  const eax = ax - 8, ebx = bx - 8;
  if (eax < 0 || ebx < 0) return true;
  if (m.u8(ebp + 0x79) === 1) {
    // 0x6d503: a vehicle needs 8 more pixels left and 7 more up inside the map; then FUN_00068feb at the point itself
    const ex = ax - 16, ey = bx - 15;
    if (ex < 0 || ey < 0 || ex > g.w(0xf3d17) || ey > g.w(0xf3d19)) return true;
    return fn68feb(g, ax, bx, ebp);
  }
  g.setb(0x11d769, 1);
  const obj = objectAt(g, (eax + 8) & 0xffff, (ebx + 8) & 0xffff, null, false); // FUN_000291d1; EDI = the record's type pointer
  if (obj !== null) {
    const off = (m.u32(obj + 4) - S(0xd5974)) & 0xffff; // DIV BL
    if ((Math.floor(off / 0x19) & 0xff) === 0x1f) return true;
  }
  return fn68feb(g, ax, bx, ebp); // FUN_00068feb at the slot's own position (the pushed AX / BX, 0x6d552)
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
  stopPending(g, ebp);
}

// 0x77656: after the stop, a pending order (+0x5a < 0, see below)
export function stopPending(g, ebp) {
  const m = g.m;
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

// FUN_0006d947: after a selection, the selected unit's squad joins or starts a selection list
function multiSelect(g) {
  if (g.b(0xfe91e) !== 0) return;
  if (g.b(0x13994c) !== 0) return;
  selectionListAdd(g, selectedUnit(g));
}

// FUN_0006dae1: the selection list (0xf0 records of 0xf4 bytes at 0x18e804: +0 leader group,
// +1.. the groups, 0xff = free) holding group AL, or null (CF)
function findSelectionList(g, al) {
  const r = findSelectionListAt(g, al);
  return r === null ? null : r.esi;
}
// the same with the index CL it was found at (0: the list's leader byte)
function findSelectionListAt(g, al) {
  const m = g.m;
  if (al === 0xff) return null;
  let esi = S(0x18e804);
  for (let dl = 0xf0; dl > 0; dl--, esi += 0xf4) {
    if (m.u8(esi) === 0xff) continue;
    if (m.u8(esi) === al) return { esi, idx: 0 };
    for (let i = 1; i <= 0xf0; i++) if (m.u8(esi + i) === al) return { esi, idx: i };
  }
  return null;
}

// FUN_0006d97d: put the squad of unit EBP into the current selection list [0xff370] (a new
// one when it is 0xff), or (plain click) only reset the current list. CF = refused.
function selectionListAdd(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x79) === 2 || m.u8(ebp + 0x30) === 0x24) return true;
  const grp = groupOf(g, ebp);
  if (mixedBit5(g, grp)) return true; // FUN_0007a6aa with [0xf3f84] = the group (restored)
  const al = m.u8(ebp + 0x5d);
  if (inListCheck(g, al)) return false; // FUN_0006db17 STC -> 0x6da1d
  if (g.b(0x1396e6) === 0 && !shiftHeld(g)) {
    g.setb(0xff370, 0xff);
    return false;
  }
  if (g.b(0xff370) !== 0xff) {
    const esi = S(0x18e804) + ((0xf4 * g.b(0xff370)) & 0xffff);
    for (let i = 1; i <= 0xf0; i++) {
      if (m.u8(esi + i) !== 0xff) continue;
      m.w8(esi + i, al);
      m.w8(esi, al);
      return false;
    }
    return true;
  }
  if (g.b(0x1396e6) === 0 && g.b(0xfe91e) === 0 && g.w(0xf3d77) === g.w(0xf3ce1)) return true;
  // 0x6da41: the first free list
  let esi = S(0x18e804);
  for (let cl = 0xf0; ; esi += 0xf4) {
    g.setb(0xff370, g.b(0xff370) + 1);
    if (m.u8(esi) === 0xff) break;
    if (--cl === 0) return true;
  }
  m.w8(esi, al);
  m.w8(esi + 1, al);
  let lead = 0xff;
  if (g.b(0xfe91e) === 0 && g.b(0x1396e6) === 0) {
    const bx = g.w(0xf3d77);
    if (bx !== 0) {
      const saved = g.w(0xf3ce1);
      g.setw(0xf3ce1, bx);
      const e = selectedUnit(g);
      g.setw(0xf3ce1, saved);
      if (m.u8(e + 0x5c) !== 0) lead = m.u8(e + 0x5d);
    }
  }
  m.w8(esi + 2, lead);
  m.fill(esi + 3, 0xee, 0xff);
  return false;
}

// FUN_0006db17: group AL already in a list? (CF clear: no.) Then it becomes that list's
// leader (from the box selection or a plain click); a shift click (0x6db43) takes it out of
// the list (FUN_0006db89): the list's leader group's leader unit is selected (FUN_00069200
// with [0x13994c] = 1); a list left empty: unlock (FUN_00067945, CF clear on its paths) and no
// current list ([0xff370] = 0xff)
function inListCheck(g, al) {
  const m = g.m;
  const esi = findSelectionList(g, al);
  if (esi === null) return false;
  if (g.b(0x1396e6) !== 0 || !shiftHeld(g)) {
    m.w8(esi, al);
    return true;
  }
  if (selectionListRemove(g, esi, al)) return true;
  if (m.u8(esi) === 0xff) {
    unlock(g);
    g.setb(0xff370, 0xff);
    return false;
  }
  const lead = m.u8(S(GROUP0) + ((0x48 * m.u8(esi)) & 0xffff) + 0x13);
  if (lead === 0xff) return true;
  g.setb(0x13994c, 1);
  selectUnit(g, lead + 1); // SUB AH,AH; INC EAX
  g.setb(0x13994c, 0);
  return true;
}

// FUN_0006dae1 + FUN_0006db89 (takeover.js): group AL leaves the selection list that holds it
export function groupDropsFromList(g, al) {
  const esi = findSelectionList(g, al);
  if (esi !== null) selectionListRemove(g, esi, al);
}

// FUN_0006db89: remove group AL from list ESI (the list is freed when one group or none is
// left; DH = the remaining group); CF = not in the list
function selectionListRemove(g, esi, al) {
  const m = g.m;
  let i = 1;
  for (; i <= 0xf0; i++) if (m.u8(esi + i) === al) break;
  if (i > 0xf0) return true;
  m.w8(esi + i, 0xff);
  if (m.u8(esi) === al) {
    m.w8(esi, 0xff);
    for (let j = 1; j <= 0xf0; j++) {
      if (m.u8(esi + j) !== 0xff) { m.w8(esi, m.u8(esi + j)); break; }
    }
  }
  let n = 0;
  for (let j = 1; j <= 0xf0; j++) if (m.u8(esi + j) !== 0xff) n++;
  if (n > 1) return false;
  m.w8(esi, 0xff);
  m.fill(esi + 1, 0xf0, 0xff);
  return false;
}

// FUN_0006db89 as FUN_00075f1c uses it: remove group AL from list ESI; DH = the one group left when the
// list dissolves, else 0xff (also when it is emptied). Returns DH (0xff when AL was not in the list)
function selectionListRemoveDH(g, esi, al) {
  const m = g.m;
  const before = [];
  for (let j = 1; j <= 0xf0; j++) before.push(m.u8(esi + j));
  if (selectionListRemove(g, esi, al)) return 0xff;
  const left = before.filter((b, i) => b !== 0xff && !(b === al && i === before.indexOf(al)));
  if (left.length === 1 && m.u8(esi) === 0xff) return left[0];
  return 0xff;
}

// FUN_00075f1c (a group ended while its squad is in a selection list; ebp = its last unit, dl the unit
// index, gi the group): the group leaves the list; if the dying unit is the selected one, the next squad's
// leader (the one left, or the nearest of the list) is selected [oracle: poke list-death-next / -nearest / -unselected]
export function groupLeavesList(g, ebp, gi, dl) {
  const m = g.m;
  const esi = findSelectionList(g, gi);
  if (esi === null) return;
  cover('listDeath');
  const dh = selectionListRemoveDH(g, esi, gi);
  if (((dl + 1) & 0xffff) !== g.w(0xf3ce1)) return;
  let leader;
  if (dh !== 0xff) leader = m.u8(S(GROUP0) + ((0x48 * dh) & 0xffff) + 0x13);
  else {
    g.setb(0x10d4c1, 0xff);
    g.setd(0x10d4c2, 0xffffffff);
    const sq = (v) => Math.imul((v << 16) >> 16, (v << 16) >> 16) >>> 0;
    for (let i = 1; i <= 0xf0; i++) {
      const gr = m.u8(esi + i);
      if (gr === 0xff) continue;
      const l = m.u8(S(GROUP0) + ((0x48 * gr) & 0xffff) + 0x13);
      if (l === 0xff) continue;
      const u = S(UNIT0) + ((0xb8 * l) & 0xffff);
      const d = (sq((m.u16(u + 0x2c) - m.u16(ebp + 0x2c)) & 0xffff) + sq((m.u16(u + 0x2e) - m.u16(ebp + 0x2e)) & 0xffff)) >>> 0;
      if (d >= g.d(0x10d4c2)) continue;
      g.setd(0x10d4c2, d);
      g.setb(0x10d4c1, l);
    }
    leader = g.b(0x10d4c1);
    cover('listDeathNearest');
  }
  if (leader === 0xff) return;
  g.setb(0x10d4c0, 1);
  selectUnit(g, leader + 1);
  g.setb(0x10d4c0, 0);
  leaderSelectionList(g, S(UNIT0) + ((0xb8 * leader) & 0xffff)); // FUN_0006d967
}

// FUN_0006dabc (command 0xfb): every group leaves the selection list of group AL
function disbandList(g, al) {
  const m = g.m;
  const esi = findSelectionList(g, al);
  if (esi === null) return;
  for (let i = 1; i <= 0xf0; i++) {
    const b = m.u8(esi + i);
    if (b === 0xff) continue;
    selectionListRemove(g, esi, b);
  }
}

// 0x1875d (Delete): with a selected squad leader in a list (+0x5c < 0), command 0xfb for its
// group
export function deleteKey(g) {
  if (g.w(0xf3ce1) === 0) return;
  const ebp = selectedUnit(g);
  if (g.m.s8(ebp + 0x5c) >= 0) return;
  g.setb(0xf3e0f, g.m.u8(ebp + 0x5d));
  g.setb(0xff210, 0xfb);
  issueCommand(g);
}

// ---- the drag box selection (src/game/subsys/dragbox.js) -----------------------------------

// FUN_000688ee: select the squads in the drag box: command 0xfe with the 256-bit group mask
// (FUN_00068cf0 into 0x1ef11e..0x1ef13d) as its arguments (word [0xf4048] and 0xf3e0f..)
export function dragSelect(g) {
  const m = g.m;
  unitsInBox(g);
  if (g.b(0x1ef16f) === 0) return;
  groupMask(g);
  g.setb(0xff210, 0xfe);
  g.setw(0xf4048, g.w(0x1ef11e));
  g.setw(0xf3e0f, g.w(0x1ef120));
  g.setw(0xf3e11, g.w(0x1ef122));
  g.setw(0xf3e13, g.w(0x1ef124));
  for (let k = 0; k < 6; k++) g.setd(0xf3e15 + 4 * k, g.d(0x1ef126 + 4 * k));
  issueCommand(g);
}

// FUN_00068cf0: OR 1 << group into the mask 0x1ef11e (8 dwords, little endian) for every
// squad in the list 0x1eed5c; 0x1ef146.. keeps the last 1 << group
function groupMask(g) {
  const m = g.m;
  for (let k = 0; k < 8; k++) g.setd(0x1ef11e + 4 * k, 0);
  for (let i = 0, esi = S(0x1eed5c); i < g.b(0x1ef16f); i++, esi += 4) {
    const off = (m.u32(esi) - S(0x1857a4)) & 0xffff; // DIV BL divides AX
    const q = Math.floor(off / 0x48);
    if (q > 0xff) return g.divideError(0x68d56, 'selection group mask: group index (DIV BL 0x48)');
    for (let k = 0; k < 8; k++) g.setd(0x1ef146 + 4 * k, 0);
    g.setb(0x1ef146 + (q >> 3), 1 << (q & 7));
    for (let k = 0; k < 8; k++) g.setd(0x1ef11e + 4 * k, g.d(0x1ef11e + 4 * k) | g.d(0x1ef146 + 4 * k));
  }
}

// 0x4712c command 0xfe: the mask back into 0x1ef11e.., then FUN_00068e46 (the squads of the
// mask) and FUN_0006897a (select them)
function boxSelectCommand(g) {
  g.setw(0x1ef11e, g.w(0xf4048));
  g.setw(0x1ef120, g.w(0xf3e0f));
  g.setw(0x1ef122, g.w(0xf3e11));
  g.setw(0x1ef124, g.w(0xf3e13));
  for (let k = 0; k < 6; k++) g.setd(0x1ef126 + 4 * k, g.d(0xf3e15 + 4 * k));
  const eax = g.d(0xf3e29); // EAX of the last copy, read by FUN_00068e46
  squadsOfMask(g, eax);
  selectSquads(g);
}

// FUN_00068e46: shift the mask right 0xf0 times; a squad (+0x12 != 0) whose bit falls out goes
// to the list 0x1eed5c. Quirk: the "has a leader" test reads [EAX + 0x13] with EAX = the
// caller's register (the last mask dword copied), not the group record.
function squadsOfMask(g, eax) {
  const m = g.m;
  const quirk = (eax + 0x13) >>> 0;
  if (quirk >= m.u8a.length) { g.unsupported(0x68e94, `[EAX + 0x13] outside memory (EAX 0x${eax.toString(16)})`); return; }
  let edi = S(0x1eed5c);
  g.setb(0x1ef16f, 0);
  let ebp = S(0x1857a4);
  for (let n = 0; n < 0xf0; n++, ebp += 0x48) {
    let cf = 0;
    for (let k = 7; k >= 0; k--) { // SHR [0x1ef13a] then RCR down to [0x1ef11e]
      const a = 0x1ef11e + 4 * k;
      const v = g.d(a);
      g.setd(a, ((v >>> 1) | (cf << 31)) >>> 0);
      cf = v & 1;
    }
    if (!cf) continue;
    if (m.u8(ebp + 0x12) === 0) continue;
    if (m.u8(quirk) === 0xff) continue;
    m.w32(edi, ebp);
    edi += 4;
    g.setb(0x1ef16f, g.b(0x1ef16f) + 1);
  }
}

// FUN_0006897a: the listed squads leave their selection lists, form a new one ([0xff370] =
// 0xff, FUN_0006d97d with [0x1396e6] = 1) and the last one's leader is selected
function selectSquads(g) {
  const m = g.m;
  const n = g.b(0x1ef16f);
  if (n === 0) return;
  for (let i = 0, esi = S(0x1eed5c); i < n; i++, esi += 4) {
    const off = (m.u32(esi) - S(0x1857a4)) & 0xffff;
    const al = Math.floor(off / 0x48) & 0xff;
    const list = findSelectionList(g, al);
    if (list !== null) selectionListRemove(g, list, al);
  }
  g.setb(0xff370, 0xff);
  for (let i = 0, esi = S(0x1eed5c); i < n; i++, esi += 4) {
    const ebx = m.u32(esi);
    const ebp = S(UNIT0) + ((0xb8 * m.u8(ebx + 0x13)) & 0xffff);
    g.setd(0xf4154, ebp);
    g.setb(0x1396e6, 1);
    selectionListAdd(g, ebp);
    g.setb(0x1396e6, 0);
  }
  if (g.sb(0x1a4709) >= 2) return;
  const eax = g.d(0xf4154);
  if ((m.u8(eax + 0x31) & 3) !== g.b(0xfe91d)) return;
  const off = (eax - S(UNIT0)) & 0xffff; // DIV BL
  selectUnit(g, (Math.floor(off / 0xb8) & 0xff) + 1);
  if (g.b(0xfe91e) !== 0) g.setw(0xf3de9, 0);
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

// FUN_00012d99: the view target [0xf3ce3] / [0xf3ce5] is the own fort's corner (the team's record at 0xf3d1b + 4 * team; team 0:
// 0xf3d1f / 0xf3d21) less (0x40, 0x20), SVGA less (0xa0, 0x64) more; the current view is remembered in [0xf3ce7] / [0xf3ce9] [static]
function fortCamera(g) {
  g.setw(0xf3ce7, g.w(0xf3f60));
  g.setw(0xf3ce9, g.w(0xf3f64));
  const team = g.b(0xfe91d);
  const base = team === 0 ? 0xf3d1f : team === 2 ? 0xf3d23 : team === 3 ? 0xf3d27 : 0xf3d1b;
  let ax = (g.w(base) - 0x40) & 0xffff, bx = (g.w(base + 2) - 0x20) & 0xffff;
  if (g.b(0xff352) !== 0) { ax = (ax - 0xa0) & 0xffff; bx = (bx - 0x64) & 0xffff; }
  g.setw(0xf3ce3, ax);
  g.setw(0xf3ce5, bx);
}

// 0x6806e: a click on the "manufactured" banner (print_hardware_manufactured: SVGA 0xe0..0x188
// x 8..0x15): the new squad [0x10cc0e] is selected and the view centres on the building
// [0x11eac0] (0x4d2: the fort camera instead); a building without a queue opens its panel
function bannerClick(g) {
  const m = g.m;
  const [ax, bx] = cursor(g); // FUN_00067d72
  const svga = g.b(0xff352) !== 0;
  g.setw(0x11ed8b, svga ? 0xe0 : 0x40);
  g.setw(0x11ed8d, svga ? 0x188 : 0xe8);
  g.setw(0x11ed8f, 8);
  g.setw(0x11ed91, 0x15);
  if (!(s16(ax) >= s16(g.w(0x11ed8b)) && s16(ax) <= s16(g.w(0x11ed8d)) && s16(bx) >= s16(g.w(0x11ed8f)) && s16(bx) <= s16(g.w(0x11ed91)))) return false;
  if (g.w(0xf3ce1) !== 0) unlock(g);
  if (g.d(0x11eac0) === 0x4d2) {
    fortCamera(g); // 0x68113
    g.setd(0x11eab8, 0);
    return true;
  }
  let dl = 0;
  const grp = g.d(0x10cc0e);
  if (grp !== 0 && m.s8(grp + 0x12) > 0) {
    selectUnit(g, (m.u8(grp + 0x13) + 1) & 0xffff);
    dl = 1;
  }
  const ebp = g.d(0x11eac0);
  centreOnBuilding(g, ebp); // FUN_000686d4
  g.setd(0x11eab8, 0);
  g.setd(0x10cc0e, 0);
  if (dl === 1 || m.u8(ebp + 0x4b) === 0xff) return true;
  g.unsupported(0x68173, 'banner of a building with a queue: its panel');
  return true;
}

// 0x685a4: click on the ground without a selection: an own building opens its panel
// (src/game/subsys/building.js); otherwise a drag box starts at the cursor
function groundClickNoSelection(g) {
  const m = g.m;
  const [ax, bx] = cursor(g); // FUN_00067d3c: + scroll
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x685b4, 'multiplayer ground click');
    return;
  }
  if (g.d(0xf3f68) === 0) {
    const ebp = buildingAtMap(g, (ax + g.w(0xf3f60)) & 0xffff, (bx + g.w(0xf3f64)) & 0xffff);
    if (ebp !== null) {
      if (m.u8(ebp + 4) === 8) g.setd(0x10cbed, 0x1f4);
      if (m.u8(m.u32(ebp + 0x1e) + 8) === g.b(0xfe91d)) {
        selectBuilding(g, ebp);
        return;
      }
    }
  }
  // 0x6862a
  if (g.d(0xf3f68) !== 0) return;
  g.setb(0xff37c, 1);
  g.setb(0xfe97d, 0);
  const [x, y] = cursor(g);
  g.setd(0xf41d4, x);
  g.setd(0xf41d8, y);
  g.setd(0xf41dc, x);
  g.setd(0xf41e0, y);
}

// 0x68032: click on the ground (or on a unit that cannot be selected)
function orderClick(g) {
  const m = g.m;
  if (g.b(0x10d43d + g.b(0xfe91d)) !== 0) {
    if (!shiftHeld(g) && g.d(0x11eab8) !== 0 && bannerClick(g)) return;
  }
  // 0x681a2
  if (g.w(0xf3ce1) === 0) {
    groundClickNoSelection(g); // 0x685a4
    return;
  }
  const ebp = selectedUnit(g);
  const cl0 = (((m.u8(ebp + 0x62) & 3) << 4) + 0x14) & 0xff; // CL of FUN_000676b2
  if (m.u8(ebp + 0x79) === 2) {
    vehicleClick(g); // 0x68420: FUN_00072cbb (guns; vehicles take 0x68221 below)
    return;
  }
  const type = m.u8(ebp + 0x30);
  if ((type === 0x20 && m.u8(ebp + 0x8b) !== 3 && m.u8(ebp + 0x8b) !== 0xf) || type === 0x22) {
    // 0x6827b with the registers FUN_000676b2 left: AX = the low word of the unit's address, BX = the
    // screen cursor row of the click handler (FUN_00067d9a) [static; BX checked against the oracle]
    orderTail(g, cl0, (ebp & 0xffff), g.w(0xf3cdd));
    return;
  }
  if (type === 0x24) { click24(g, ebp, cl0); return; } // 0x68434
  if (type === 0x26) { click26(g, ebp, cl0); return; } // 0x682fe
  if (nearOwnFort(g, ebp, g.w(0x1396c8), g.w(0x1396ca))) return; // FUN_00029090 CF: 0x682fd
  if (m.u8(ebp + 0x79) === 1) {
    // 0x6821b: a damaged vehicle (+0x8 != +0xa of its record) over a repair facility's door goes there
    const rec = m.u32(ebp + 8);
    if (m.u16(rec + 8) !== m.u16(rec + 0xa)) {
      const [ax, bx] = mapCursor(g);
      const door = buildingDoorAt(g, ax, bx); // FUN_00028baf
      if (door) {
        if (door.cl === g.b(0xfe91d)) { // 0x682e5
          cover('click:repair');
          g.setb(0x11567c, 0);
          const sel = moveOrder(g);
          if (sel !== null) setOrderCursor(g, sel, 0xacb);
          return;
        }
        // 0x68261: the attack on the point (see below)
        if (boxRecordAt(g, ax, bx) !== null) return;
        if (!soldierAttack(g)) return;
        orderTail(g, cl0, ax, bx);
        return;
      }
    }
  }
  const t = cursorTerrain(g, ebp); // FUN_00068f0f: ZF from OR AL,AL
  if (t.al !== 0 || g.w(0xf3db7) === 4) {
    // 0x68258: a box record (FUN_0002acb0) at the cursor ends the click; else the attack on the point
    // (FUN_000726b1; CF = nothing ordered: the click goes on as a move order from 0x6827b)
    const [ax, bx] = mapCursor(g);
    if (boxRecordAt(g, ax, bx) !== null) return;
    if (!soldierAttack(g)) return;
  }
  orderTail(g, cl0, t.al, t.bx);
}

// FUN_000731f2: the selected unit gets a move order (command 1) to (ax, bx) with the order word 0xacb; the marker position is pinned
// there ([0xfe962] = 1 for FUN_000732a5) [static]
function repairOrder(g, ax, bx) {
  const ebp = selectedUnit(g);
  g.setw(0xf3e13, 0);
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 1);
  g.setw(0xf3e0f, ax);
  g.setw(0xf3e11, bx);
  g.setw(0xfe958, ax);
  g.setw(0xfe95a, bx);
  g.setb(0xfe962, 1);
  setOrderCursor(g, ebp, 0xacb);
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  g.setw(0xf3d09, g.w(0xf3ce1));
  g.setb(0xfe928, 0x17);
  orderMarker(g);
  g.setb(0xff331, 0);
  g.setb(0xff304, 3);
  orderSpeech(g); // FUN_00045f7d
  unlock(g);
  g.setb(0xff370, 0xff);
  // FUN_00072ff7: RET
}

// 0x68434: a click with the selected unit of kind 0x24 (it repairs): a wrecked building of its team: repair order to its door side
// (0x68537; +0x84 / +0x7f = the damage / (the vehicle's +6 >> 4) >> 3); a box record other than the one the unit stands in: the
// box order (0x684ea; +0x28 = the record, +0x87 bit 6); anything else lets go of the box / building it was assigned to and goes
// on as a move order (0x684a3) [static]
export function click24(g, ebp, cl0) {
  const m = g.m;
  if (enteringVehicle(g, ebp)) return; // FUN_00068cae CF
  const [ax, bx] = mapCursor(g);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  const release = () => { // 0x684a3
    if (m.u32(ebp + 0x28) !== 0x2084) {
      const e = m.u32(ebp + 0x28);
      if (m.u8(ebp + 0x87) & 0x40) m.w8(e + 0xf, m.u8(e + 0xf) & 0xfb);
      else m.w8(e + 6, m.u8(e + 6) & 0xfb);
      m.w32(ebp + 0x28, 0x2084);
    }
    m.w8(ebp + 0x96, 0);
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xbf);
    orderTail(g, cl0, ax, bx); // 0x6827b
  };
  if (buildingAtUS(g, ax, bx, true) !== null) { // FUN_00028f3f
    const rec = g.d(0xf4154);
    if ((m.u8(m.u32(rec + 0x1e) + 8) & 3) !== g.b(0xfe91d)) { release(); return; }
    // 0x68537
    const damage = (m.u16(rec + 0x1a) - m.u16(rec + 0x1c)) & 0xffff;
    let bxd = m.u8(m.u32(ebp + 8) + 6) >>> 4;
    if (bxd === 0) bxd = 1;
    const al = (Math.floor(damage / bxd) >>> 3) & 0xff;
    m.w8(ebp + 0x84, al);
    m.w8(ebp + 0x7f, al);
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xbf);
    m.w32(ebp + 0x28, rec);
    m.w8(ebp + 0x96, 0xff);
    const te = S(0xd6120) + ((0x4a * m.u8(rec + 4)) & 0xffff);
    repairOrder(g, (m.s8(te + 0x34) + m.u16(rec)) & 0xffff, (m.s8(te + 0x35) + m.u16(rec + 2)) & 0xffff);
    return;
  }
  const r = boxRecordAt(g, ax, bx); // FUN_0002acb0
  if (r !== null) {
    g.setd(0x1c51ae, r);
    if (boxRecordAt(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e)) !== r) {
      // 0x684ea
      m.w32(ebp + 0x28, r);
      m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x40);
      m.w8(ebp + 0x96, 0xff);
      let tx = ((m.u16(r + 4) >>> 1) + m.u16(r)) & 0xffff;
      let ty = (((m.u16(r + 6) >>> 1) + m.u16(r + 2)) - 8) & 0xffff;
      if (m.u16(r + 0xc) === 0) { ty = (ty + 8) & 0xffff; tx = (tx - 8) & 0xffff; }
      repairOrder(g, tx, ty);
      return;
    }
  }
  release();
}

// 0x682fe: a click with the selected unit of kind 0x26: a building of its team with damage left (+0x1a above +0x1c): it is the
// unit's target (+0x28) and the door side the attack point (the point order word 0xfe95e / 0xfe960 with 0xfe967 = 1: the attack
// FUN_000726b1); an object near the point (FUN_000754da, size 4): the target 0x2084 and the point itself; else a move order [static]
export function click26(g, ebp, cl0) {
  const m = g.m;
  const [ax, bx] = mapCursor(g);
  let px = ax, py = bx;
  const attack = () => { // 0x68398
    g.setw(0xfe95e, px);
    g.setw(0xfe960, py);
    g.setb(0xfe967, 1);
    const go = soldierAttack(g); // FUN_000726b1 CF
    g.setb(0xfe967, 0);
    if (go) orderTail(g, cl0, ax, bx);
  };
  if (buildingAtUS(g, ax, bx, false) === null) { // FUN_00028e6e
    objectAt(g, ax, bx, null, false); // FUN_000291d1 (only the 0x11d769 reset)
    g.setb(0x1078be, 4);
    const near = objectNear(g, g.w(0xf3e93), g.w(0xf3e95)); // FUN_000754da
    g.setb(0x1078be, 0);
    if (near === null) { cover('click26:ground'); orderTail(g, cl0, ax, bx); return; } // 0x6833b: 0x6827b
    g.setd(0x1eed58, near);
    m.w32(ebp + 0x28, 0x2084);
    cover('click26:object');
    attack();
    return;
  }
  const rec = g.d(0xf4154); // 0x68341
  const moveOn = () => { // 0x683bf
    g.setb(0x11567c, 0);
    const sel = moveOrder(g);
    if (sel !== null) setOrderCursor(g, sel, 0xabb);
  };
  if ((m.u8(m.u32(rec + 0x1e) + 8) & 3) !== g.b(0xfe91d)) { moveOn(); return; }
  if (m.s16(rec + 0x1a) <= m.s16(rec + 0x1c)) { moveOn(); return; }
  m.w32(ebp + 0x28, rec);
  cover('click26:building');
  const te = S(0xd6120) + ((0x4a * m.u8(rec + 4)) & 0xffff);
  px = (((m.u8(te + 0x30) << 3) - 8) + m.u16(rec)) & 0xffff;
  py = (((m.u8(te + 0x31) << 3) - 8) + m.u16(rec + 2)) & 0xffff;
  attack();
}

// 0x6827b: the move order of the click unless the pointer is the "no" / blank one; (ax, bx) are the
// registers FUN_00028cce sees
function orderTail(g, cl0, ax, bx) {
  const m = g.m;
  if (g.w(0xf3db7) === 0 || g.w(0xf3db7) === 0xae4) return;
  // FUN_00028cce (PUSHAD: only the memory effects of FUN_00028e6e remain)
  const b = buildingAt(g, ax, bx);
  if (b !== null && m.u8(g.d(0xf4154) + 4) === 0) {
    if (g.b(0xfe91d) !== cl0) return;
  }
  if (g.b(0xf3d5d) === 2) { // 0x682a1: an order onto a marker record: FUN_00073008 with 0x11567c = 1, the marker kind 0xac3
    g.setb(0x11567c, 1);
    const sel2 = moveOrder(g);
    if (sel2 !== null) setOrderCursor(g, sel2, 0xac3);
    return;
  }
  g.setb(0x11567c, 0);
  const sel = moveOrder(g); // FUN_00073008
  if (sel === null) return;
  setOrderCursor(g, sel, 0xabb); // FUN_00069dbe with EBP from FUN_00073008
}

// FUN_00067d3c: cursor map position
export function mapCursor(g) {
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
  // 0x290fd: FUN_000676b2 (EBP = the selected unit); the team's class byte DL = [0x11597d + team * 4]; the plane-1 cell under the
  // point (FUN_0005f36d): its class equal to DL, or 0xff in the unit's terrain table [EBP + 0x18], blocks (CF)
  return fortCellBlocks(g, selectedUnit(g), esi, edi);
}

function fortCellBlocks(g, unit, esi, edi) {
  const m = g.m;
  const team = m.u8(unit + 0x31) & 3;
  const dl = g.b(0x11597d + team * 4);
  const cell = S(0xf6910) + ((esi & 0xffff) >>> 4) + (edi & 0xfff0) * 8;
  const al = m.u8(cell + 0x4000) & 0x7f;
  if (al === dl) return true;
  return m.u8((al + m.u32(unit + 0x18)) >>> 0) === 0xff;
}

// FUN_00068f0f -> FUN_00019e97: terrain class under the cursor for the unit's movement
// (0xf3e93/0xf3e95 = map position; 0x11d6ba / 0x1d59c5 = plane 0 / plane 1 cells,
// 0x11d64c = plane-1 class) -> AL (0 = plain ground)
function cursorTerrain(g, ebp) {
  const [ax, bx] = mapCursor(g);
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  return { al: terrainClass(g, ebp, ax, bx), bx: bx & 0xfff0 }; // FUN_00019e97 (ordercheck.js): the class tables of 0xf / 0x26 / 0x20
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
  let reached = false; // 0x730e5 reached with the position (ax, bx)
  if (m.u8(sel + 0x79) !== 1) {
    const mk = g.b(0x11567c) !== 0 ? markerNear(g, ax, bx) : null; // 0x73041: FUN_0002b70a
    if (mk !== null) {
      const rec = g.d(0xd6a48); // the record it found: the order goes to its position
      ax = m.u16(rec);
      bx = m.u16(rec + 2);
      reached = true;
    }
  }
  if (!reached && m.u8(sel + 0x79) !== 1) {
    // 0x73060: object under the target (FUN_000291d1 with 0x11d769 = 1); only the object type 0x1f
    // (its position, +8 / +8 more when the unit stands on it) changes the target
    g.setb(0x11d769, 1);
    // the caller's EDI when no record is examined: the click's EDI is the DS-relative [0xf4158] (0x68046 loads it in the order click;
    // the main loop's EDI before) [oracle: scenario norec, EDI = 0xffe70ad0 = [0xf4158]]
    const obj = objectAt(g, ax, bx, g.d(0xf4158));
    if (obj !== null) cover((Math.floor((m.u32(obj + 4) - S(0xd5974)) / 0x19) & 0xff) === 0x1f ? 'move:hulk' : 'move:object');
    if (obj !== null && (Math.floor((m.u32(obj + 4) - S(0xd5974)) / 0x19) & 0xff) === 0x1f) {
      ax = m.u16(obj);
      bx = m.u16(obj + 2);
      if (m.u16(sel + 0x2c) === ax && m.u16(sel + 0x2e) === bx) { ax += 8; bx += 8; }
      ax = (ax + 8) & 0xffff;
      bx = (bx + 8) & 0xffff;
      reached = true;
    }
  }
  if (!reached) {
    // 0x730cf: a building (FUN_00028e6e: its entrance), a fort entrance cell (FUN_00069141: the fort's
    // door), else the target must not be blocked (FUN_00068fff; the caller then writes the order cursor
    // through EBP = the unit pointer's high word + the 16-bit offset, the original's leftover)
    const b = buildingAtUS(g, ax, bx, false);
    const f = b ? null : fortEntrance(g, ax, bx);
    if (b) { ax = b.ax; bx = b.bx; }
    else if (f) { ax = f.ax; bx = f.bx; }
    else if (targetBlocked(g, ax, bx)) {
      cover('move:blocked');
      g.setb(0x11567c, 0); // 0x73113
      return ((sel & 0xffff0000) | bp) >>> 0;
    }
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
// store = false: the caller keeps its registers (FUN_0006d4df: PUSHAD / POPAD around the call) and stores nothing, so the
// registers a failed search leaves do not matter [static]
export function objectAt(g, ax, bx, callerEdi = null, store = true) {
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
  if (!store) return hit;
  if (edi === null) {
    if (callerEdi === null) {
      g.unsupported(0x7306d, 'FUN_000291d1 examined no record: 0xf4134 gets the caller EDI');
      return hit;
    }
    edi = callerEdi;
  }
  g.setd(0xf4134, edi);
  g.setd(0xf40c0, hit === null ? esi : hit);
  return hit;
}

// FUN_00069141 (called with 0x10cc47 = 0 from the move order): a fort entrance cell (plane-1 class 0x14 / 0x15 /
// 0x3c / 0x3d, the four forts' doors) stores its class in 0x1396e0 and returns the door position
// (the fort corner + 0x50, + 0x40; class 0x15 also [0x10cc23] = [0xd6a5c] + 0x3c, FUN_00045481); else 0x1396e0 = 0xff
function fortEntrance(g, ax, bx) {
  const esi = S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8;
  const c = g.m.u8(esi + 0x4000) & 0x7f;
  const corner = c === 0x14 ? 0xf3d1f : c === 0x15 ? 0xf3d1b : c === 0x3c ? 0xf3d23 : c === 0x3d ? 0xf3d27 : 0;
  if (!corner) {
    g.setb(0x1396e0, 0xff);
    return null;
  }
  g.setb(0x1396e0, c);
  if (c === 0x15 && g.b(0x10cc47) === 0) g.setd(0x10cc23, (g.d(0xd6a5c) + 0x3c) >>> 0);
  return { ax: (g.w(corner) + 0x50) & 0xffff, bx: (g.w(corner + 2) + 0x40) & 0xffff };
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
export function orderMarker(g) {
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
export function orderSpeech(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [eax, mask] = randomUnusedBit(g, 0xff, g.w(0x10d2a9));
  g.setw(0x10d2a9, mask);
  const ebx = g.m.u16(S(0x1157c7) + ((eax + eax) >>> 0));
  g.setd(0xf4174, 0);
  speechRequest(g, 4, ebx);
}
