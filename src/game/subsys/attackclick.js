// The player's attack order: a left click on an enemy unit with a selection (FUN_000683eb, from
// orders.js clickOnUnit): soldiers FUN_000726b1 (an attack order on the clicked unit, or on the
// clicked ground / building for groups with +0x95 units), guns and vehicles FUN_00072cbb (not
// translated). Static addresses in comments; untranslated branches stop with g.unsupported. [static]
import { S } from '../memory.js';
import { selectedUnit, unitAtCursor, setOrderCursor, issueCommand, unlock, orderMarker, orderSpeech, randomUnusedBit, mapCursor } from './orders.js';
import { terrainClass, objectBox } from './ordercheck.js';
import { buildingAt } from './unitsprites.js';
import { groupSum78d2a } from './control.js';
import { groupStrength } from '../territory.js';
import { speechRequest } from './speech.js';
import { beyondRange } from './engage.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);

// 0x683eb
export function enemyClick(g) {
  const m = g.m;
  if (g.w(0xf3ce1) === 0) return;
  const ebp = selectedUnit(g);
  if (m.u8(ebp + 0x30) === 0x26) { g.unsupported(0x682fe, 'attack click with a selected unit of type 0x26'); return; }
  if (m.u8(ebp + 0x30) === 0x24) { g.unsupported(0x68434, 'attack click with a selected unit of type 0x24'); return; }
  if (m.u8(ebp + 0x79) === 1 || m.u8(ebp + 0x79) === 2) {
    vehicleAttack(g); // FUN_00072cbb
    return;
  }
  soldierAttack(g); // FUN_000726b1
}

// FUN_00072cbb: the attack click of a selected vehicle (+0x79 = 1) or gun (2) [static]: on a unit (command 2 with its group or
// unit as the target), else on terrain / an object / (guns) in range: command 2 / 4. The carry is not used by the caller.
export function vehicleAttack(g) {
  const m = g.m;
  const ebp = selectedUnit(g);
  let [ax, bx] = mapCursor(g);
  g.setw(0xf3cfd, ax);
  g.setw(0xf3cff, bx);
  const cx = unitAtCursor(g, false); // FUN_00078db3
  const kind = m.u8(ebp + 0x79);
  const speech = () => (kind === 2 ? gunSpeech(g) : attackSpeech(g));
  if (cx !== null) {
    // 0x72f20: the pointed unit is the target: its group (+0x5c != 0: 0x48 * +0x5d, word 0xfb2e) or itself (0xef1f)
    const esi = UNITS + (((cx - 1) * 0xb8) & 0xffff);
    g.setw(0xf3e0f, 0xfb2e);
    let w;
    if (m.u8(esi + 0x5c) !== 0) w = (0x48 * m.u8(esi + 0x5d)) & 0xffff;
    else { w = (esi - UNITS) & 0xffff; g.setw(0xf3e0f, 0xef1f); }
    g.setd(0xf4048, ebp);
    g.setb(0xff210, 2);
    g.setw(0xf3e11, w);
    g.setw(0xf3e13, 0);
    g.setd(0xf4060, esi);
    g.setw(0xf3d09, g.w(0xf3ce1));
    g.setb(0xfe928, 0x17);
    orderMarker(g); // FUN_000732a5
    g.setd(0xfe963, esi);
    g.setb(0xff331, 0);
    g.setb(0xff304, 4);
    g.setw(0xf3d0f, g.w(0xf3e0f));
    g.setw(0xf3d11, g.w(0xf3e11));
    g.setb(0x1436c4, 1);
    setOrderCursor(g, ebp, 0xadf); // FUN_00069dbe
    issueCommand(g); // FUN_00046a75
    g.setb(0x1436c4, 0);
    speech();
    unlock(g); // FUN_00067945
    g.setb(0xff370, 0xff);
    return;
  }
  // 0x72ce8: no unit under the pointer
  [ax, bx] = mapCursor(g);
  let toTerrain = true; // 0x72d81 on, else 0x72d51 / 0x72e00
  if (kind === 2) {
    if (g.w(0xf3db7) === 0xaec || m.u8(ebp + 0x30) === 0x16) {
      toTerrain = false;
    } else {
      g.setw(0xf3e93, ax);
      g.setw(0xf3e95, bx);
      if (beyondRange(g, ebp)) return; // FUN_0005885a CF: 0x72e00 STC
      ax = g.w(0xf3e93);
      bx = g.w(0xf3e95);
      const al = terrainClass(g, ebp, ax, bx); // FUN_00019e97
      if (al === 0 && !objectBox(g, ax, bx)) toTerrain = false; // falls to 0x72d51
    }
    if (!toTerrain) {
      // 0x72d51: command 4 for the gun
      g.setd(0xf4048, ebp);
      g.setb(0xff210, 4);
      g.setb(0x1436c4, 1);
      issueCommand(g);
      g.setb(0x1436c4, 0);
      g.setb(0xfe928, 0);
      g.setb(0xff331, 0);
      return;
    }
  }
  // 0x72d81: FUN_00028e6e (no effect on the flow) and the class of the point
  [ax, bx] = mapCursor(g);
  buildingAt(g, ax, bx, false);
  const al = terrainClass(g, ebp, ax, bx);
  const esi = g.d(0x11d64c);
  let go = al !== 0;
  if (!go) go = objectBox(g, ax, bx); // FUN_00049557 CF
  if (!go) {
    if (kind !== 2) return; // 0x72e00 STC
    // a gun on plain ground: the attack on the point (0x72daf): command 2 at the point
    setOrderCursor(g, ebp, 0xadf);
    g.setd(0xf4048, ebp);
    g.setb(0xff210, 2);
    g.setw(0xf3e0f, ax);
    g.setw(0xf3e11, bx);
    g.setb(0x1436c4, 1);
    issueCommand(g);
    g.setb(0x1436c4, 0);
    g.setb(0xfe928, 0);
    g.setb(0xff331, 0);
    return;
  }
  // 0x72e02
  boxMarker(g, ebp, esi, ax, bx); // FUN_0002a233
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 2);
  setOrderCursor(g, ebp, 0xadf);
  g.setw(0xf3e0f, ax);
  g.setw(0xf3e11, bx);
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  g.setb(0xfe928, 0x17);
  orderMarker(g);
  g.setb(0xff331, 1);
  g.setb(0xff304, 0);
  g.setw(0xf3d4d, ax);
  g.setw(0xf3d4f, bx);
  g.setw(0xf3d09, g.w(0xf3ce1));
  speech();
  unlock(g);
  g.setb(0xff370, 0xff);
}

// FUN_00045f24: the gun's attack acknowledgement: a random unused phrase of 0x3f (bits 0x10d2bd, phrases 0x1157d9)
function gunSpeech(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 0x3f, g.w(0x10d2bd));
  g.setw(0x10d2bd, used);
  const phrase = g.m.u16(S(0x1157d9) + ((bit * 2) >>> 0));
  g.setd(0xf4174, 0);
  speechRequest(g, 4, phrase);
}

// FUN_000726b1: returns 0 = CLC (an order was given, or a unit of the own team under the pointer), 1 = STC with
// EAX = 0 and EBX = the pointer's map y - 0xe (a plain soldier group, no unit under the pointer: 0x7283b),
// 2 = another STC (the caller 0x68273 reads the carry, the registers are not tracked). enemyClick ignores the result.
export function soldierAttack(g) {
  const m = g.m;
  const cx = unitAtCursor(g, false); // FUN_00078db3
  if (cx === null) return groundAttack(g);
  const esi = UNITS + (((cx - 1) * 0xb8) & 0xffff);
  const ebp = selectedUnit(g);
  if (esi === ebp) return 2; // STC
  if ((m.u8(ebp + 0x31) & 3) === (m.u8(esi + 0x31) & 3)) return 0; // CLC
  let eax;
  if (m.u8(esi + 0x5c) !== 0) eax = (-(m.u8(esi + 0x5d) + 1)) & 0xffff; // the unit's group
  else eax = (cx - 1) & 0xffff; // a lone unit by its index
  g.setd(0xf4048, ebp);
  setOrderCursor(g, ebp, 0xadf); // FUN_00069dbe
  g.setb(0xff210, 5);
  g.setw(0xf3e0f, eax);
  g.setw(0xf3e13, 0);
  g.setb(0x1436c4, 1);
  issueCommand(g); // FUN_00046a75
  g.setb(0x1436c4, 0);
  g.setb(0xfe928, 0x17);
  orderMarker(g); // FUN_000732a5
  g.setd(0xfe963, esi); // (FUN_000732a5 set it to -1)
  g.setb(0xff331, 0);
  g.setb(0xff304, 0);
  g.setd(0xf4060, esi);
  g.setw(0xf3d09, g.w(0xf3ce1));
  g.setw(0xf3d4d, 0xfc18);
  if (!outnumbered(g)) attackSpeech(g); // 0x72788: FUN_000728e9 CF skips FUN_00045fd6
  unlock(g); // FUN_00067945
  g.setb(0xff370, 0xff);
  // FUN_00072ff7: RET
  return 0;
}

// 0x727ab: a click on the ground (or an enemy building): groups with +0x95 units (or kinds other than 0 /
// 0x10) order an attack on a point: an enemy building (FUN_00028baf), a point whose terrain class is not 0
// (FUN_00019e97), the marker position [0xfe95e] of a type 0x26 unit, or a building / object box
function groundAttack(g) {
  const m = g.m;
  const ebp = selectedUnit(g);
  if (groupSum78d2a(g, ebp) === 0 && (m.u8(ebp + 0x79) === 0 || m.u8(ebp + 0x79) === 0x10)) return 1; // 0x7283b STC
  let [ax, bx] = mapCursor(g); // FUN_00067d3c
  const b = enemyBuildingAt(g, ax, bx); // FUN_00028baf
  let go = false;
  if (b !== null) {
    ax = b.ax;
    bx = b.bx;
    if (b.cl !== g.b(0xfe91d)) go = true; // 0x7283d
  } else {
    ax = g.w(0xf3e93);
    bx = g.w(0xf3e95);
  }
  let esi = 0;
  if (!go) {
    const al = terrainClass(g, ebp, ax, bx); // FUN_00019e97 (AX / BX preserved)
    esi = g.d(0x11d64c);
    if (al !== 0) go = true;
    else {
      ax = (g.w(0xf3cdb) + g.w(0xf3f60)) & 0xffff;
      bx = (g.w(0xf3cdd) + g.w(0xf3f64)) & 0xffff;
      if (m.u8(ebp + 0x30) === 0x26 && m.u32(ebp + 0x28) === 0x2084) {
        ax = g.w(0xfe95e);
        bx = g.w(0xfe960);
        go = true;
      } else if (buildingAtAlive(g, ax, bx)) go = true; // FUN_00028e6e CF
      else if (objectBox(g, ax, bx)) go = true; // FUN_00049557 CF
    }
  }
  if (!go) return 2; // 0x7283b STC
  // 0x7283d
  boxMarker(g, ebp, esi, ax, bx); // FUN_0002a233
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 5);
  g.setw(0xf3e0f, 0xd80);
  if (g.b(0xfe967) !== 0) {
    ax = g.w(0xfe95e);
    bx = g.w(0xfe960);
  }
  g.setw(0xf3e11, ax);
  g.setw(0xf3e13, bx);
  setOrderCursor(g, ebp, 0xadf);
  g.setb(0x1436c4, 1);
  issueCommand(g);
  g.setb(0x1436c4, 0);
  g.setb(0xfe928, 0x17);
  orderMarker(g);
  g.setb(0xff331, 0);
  g.setb(0xff304, 0);
  g.setw(0xf3d4d, ax);
  g.setw(0xf3d4f, bx);
  g.setw(0xf3d09, g.w(0xf3ce1));
  orderSpeech(g); // FUN_00045f7d
  unlock(g);
  g.setb(0xff370, 0xff);
  return 0; // 0x728e7 CLC
}

// FUN_00028baf: a building of type 0 (alive: +0x1c, +0x22 clear) whose footprint (top-left + the type 0 table's
// extent + the building's +0x38 rows) holds (ax, bx); {ax, bx, cl = the fort's team +8 & 7}; [0xf4154] =
// the type record; [0xf3e93 / 95 / 97] as the original leaves them. Signed 16-bit compares.
export function enemyBuildingAt(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  for (let i = 0; i < 0x23; i++) {
    const e = S(0x17c0d8) + i * 0x50;
    if (m.u8(e + 4) !== 0) continue;
    if (m.u16(e + 0x1c) === 0) continue;
    if (m.u32(e + 0x22) !== 0) continue;
    g.setw(0xf3e97, m.u8(e + 0x38));
    const si = m.u16(e);
    if (s16(si) > s16(g.w(0xf3e93))) continue;
    const di = (m.u16(e + 2) + g.w(0xf3e97)) & 0xffff;
    if (s16(di) > s16(g.w(0xf3e95))) continue;
    const t0 = S(0xd6120);
    const x2 = ((m.u8(t0 + 0x30) << 4) + si) & 0xffff;
    const y2 = (g.w(0xf3e97) + 0x20 + m.u16(e + 2)) & 0xffff;
    if (s16(x2) < s16(g.w(0xf3e93))) continue;
    if (s16(y2) < s16(g.w(0xf3e95))) continue;
    g.setd(0xf4154, e);
    const cl = m.u8(m.u32(e + 0x1e) + 8) & 7;
    g.setw(0xf3e97, cl);
    const tr = S(0xd6120) + ((0x4a * m.u8(e + 4)) & 0xffff);
    const rx = (((m.u8(tr + 0x30) << 3) - 8) + m.u16(e)) & 0xffff;
    const ry = (((m.u8(tr + 0x31) << 3) - 8) + m.u16(e + 2)) & 0xffff;
    g.setd(0xf4154, tr);
    return { ax: rx, bx: ry, cl };
  }
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  return null;
}

// FUN_00028e6e (alive buildings): CF at a hit
function buildingAtAlive(g, ax, bx) {
  return buildingAt(g, ax, bx, false) !== null;
}

// FUN_0002a233 (ESI = the terrain class word): the class 0x2b (a bridge construction box): the order marker at
// the middle of the box record holding (ax, bx) ([0xfe962] = 1)
function boxMarker(g, ebp, esi, ax, bx) {
  const m = g.m;
  if (esi !== 0x2b) return;
  for (let i = 0, e = S(0xff3d4); i < 0xc; i++, e += 0x1a) {
    if (ax < m.u16(e)) continue;
    if (bx < m.u16(e + 2)) continue;
    if (ax > (((m.u16(e + 4) + m.u16(e)) << 16) >> 16)) continue;
    if (bx > (((m.u16(e + 6) + m.u16(e + 2)) << 16) >> 16)) continue;
    let mx, my;
    if (m.u8(ebp + 0x79) === 2) {
      mx = ax;
      my = bx;
      if (m.u8(e + 0xc) !== 0) mx = ((m.u16(e + 4) >> 1) + m.u16(e)) & 0xffff;
      else my = ((m.u16(e + 6) >> 1) + m.u16(e + 2)) & 0xffff;
    } else {
      mx = ((m.u16(e + 4) >> 1) + m.u16(e)) & 0xffff;
      my = ((m.u16(e + 6) >> 1) + m.u16(e + 2)) & 0xffff;
    }
    g.setw(0xfe958, mx - 8);
    g.setw(0xfe95a, my - 8);
    g.setb(0xfe962, 1);
    return;
  }
}

// FUN_000728e9: CF = the selected squad (alone in its selection list) is more than twice as weak
// as the squad it attacks: "outnumbered" speech FUN_000464e8
function outnumbered(g) {
  const m = g.m;
  const ebp = g.d(0xf4048);
  const al = m.u8(ebp + 0x5d);
  const list = findList(g, al);
  if (list !== null) {
    if (al !== m.u8(list)) return false;
    for (let i = 1; i <= 0xf0; i++) {
      const v = m.u8(list + i);
      if (v !== 0xff && al !== v) return false;
    }
  }
  const mine = groupStrength(g, GROUPS + ((0x48 * al) & 0xffff));
  g.setd(0xf4138, (mine * 2) >>> 0);
  const target = g.d(0xf4060);
  const theirs = groupStrength(g, GROUPS + ((0x48 * m.u8(target + 0x5d)) & 0xffff));
  if (!(theirs > (g.d(0xf4138) >>> 0))) return false;
  speech464e8(g, ebp);
  return true;
}

// FUN_0006dae1 (EBX / ESI): the selection list holding group al, or null
function findList(g, al) {
  const m = g.m;
  if (al === 0xff) return null;
  let esi = S(0x18e804);
  for (let dl = 0xf0; dl > 0; dl--, esi += 0xf4) {
    if (m.u8(esi) === 0xff) continue;
    if (m.u8(esi) === al) return esi;
    for (let i = 1; i <= 0xf0; i++) if (m.u8(esi + i) === al) return esi;
  }
  return null;
}

// FUN_000464e8: "outnumbered" speech: a random unused phrase of 15 (bits 0x10d2ad, phrases 0x1157eb) said by the
// selected unit
function speech464e8(g, ebp) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 0xf, g.w(0x10d2ad));
  g.setw(0x10d2ad, used);
  const phrase = g.m.u16(S(0x1157eb) + ((bit * 2) >>> 0));
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, phrase);
}

// FUN_00045fd6: the attack acknowledgement: a random unused phrase of 7 (bits 0x10d2ab, phrases 0x1157e5)
function attackSpeech(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 7, g.w(0x10d2ab));
  g.setw(0x10d2ab, used);
  const phrase = g.m.u16(S(0x1157e5) + ((bit * 2) >>> 0));
  g.setd(0xf4174, 0);
  speechRequest(g, 4, phrase);
}

