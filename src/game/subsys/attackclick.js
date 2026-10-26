// The player's attack order: a left click on an enemy unit with a selection (FUN_000683eb, from
// orders.js clickOnUnit): soldiers FUN_000726b1 (an attack order on the clicked unit, or on the
// clicked ground / building for groups with +0x95 units), guns and vehicles FUN_00072cbb (not
// translated). Static addresses in comments; untranslated branches stop with g.unsupported. [static]
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { selectedUnit, unitAtCursor, setOrderCursor, issueCommand, unlock, orderMarker, orderSpeech, randomUnusedBit, mapCursor, click24, click26 } from './orders.js';
import { terrainClass, objectBox } from './ordercheck.js';
import { buildingAt } from './unitsprites.js';
import { outOfRange } from './probe.js';
import { groupSum78d2a } from './control.js';
import { groupStrength } from '../territory.js';
import { speechRequest } from './speech.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);

// 0x683eb
export function enemyClick(g) {
  const m = g.m;
  if (g.w(0xf3ce1) === 0) return;
  const ebp = selectedUnit(g);
  const cl0 = (((m.u8(ebp + 0x62) & 3) << 4) + 0x14) & 0xff; // CL of FUN_000676b2
  if (m.u8(ebp + 0x30) === 0x26) { click26(g, ebp, cl0); return; } // 0x682fe
  if (m.u8(ebp + 0x30) === 0x24) { click24(g, ebp, cl0); return; } // 0x68434
  if (m.u8(ebp + 0x79) === 1 || m.u8(ebp + 0x79) === 2) {
    vehicleClick(g); // 0x68420
    return;
  }
  soldierAttack(g); // FUN_000726b1
}

// 0x68420: a click with a selected vehicle or gun: the order, unless the pointer is the "no" pointer
export function vehicleClick(g) {
  if (g.b(0xf3d5d) === 6) return; // 0x68425
  gunOrder(g); // FUN_00072cbb
}

// FUN_00045f24: the gun's speech (EBP = 0x3f: a random unused bit of mask [0x10d2bd])
function gunSpeech(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 0x3f, g.w(0x10d2bd));
  g.setw(0x10d2bd, used);
  const phrase = g.m.u16(S(0x1157d9) + ((bit * 2) >>> 0));
  g.setd(0xf4174, 0);
  speechRequest(g, 4, phrase);
}

// FUN_00072cbb: the order of a selected gun (+0x79 = 2) or vehicle on the point / unit under the pointer
// (CF results are not used by the callers). A unit: command 2 on its group (+0xfb2e, offset 0x48 * group) or
// the lone unit (+0xef1f, its record offset); a gun on a point in range: command 4 (0xaec pointer or a kind
// 0x16 gun) or, over ground with terrain class != 0 / an object, command 2 on the point [static]
function gunOrder(g) {
  const m = g.m;
  const cx = unitAtCursor(g, false); // FUN_00078db3
  let ebp = selectedUnit(g);
  let [ax, bx] = mapCursor(g);
  g.setw(0xf3cfd, ax);
  g.setw(0xf3cff, bx);
  if (cx !== null) { // 0x72f20
    const esi = UNITS + (((cx - 1) * 0xb8) & 0xffff);
    g.setw(0xf3e0f, 0xfb2e);
    let eax;
    if (m.u8(esi + 0x5c) !== 0) eax = (0x48 * m.u8(esi + 0x5d)) & 0xffff; // FUN_00072fda
    else { eax = (esi - UNITS) >>> 0; g.setw(0xf3e0f, 0xef1f); }
    g.setd(0xf4048, ebp);
    g.setb(0xff210, 2);
    g.setw(0xf3e11, eax);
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
    setOrderCursor(g, ebp, 0xadf);
    issueCommand(g);
    g.setb(0x1436c4, 0);
    if (m.u8(ebp + 0x79) === 2) gunSpeech(g); else attackSpeech(g);
    unlock(g);
    g.setb(0xff370, 0xff);
    return;
  }
  ebp = selectedUnit(g);
  [ax, bx] = mapCursor(g);
  if (m.u8(ebp + 0x79) === 2) {
    let fire = g.w(0xf3db7) === 0xaec || m.u8(ebp + 0x30) === 0x16;
    if (!fire) {
      g.setw(0xf3e93, ax);
      g.setw(0xf3e95, bx);
      if (outOfRange(g, ebp)) return; // 0x72e00 STC
      ax = g.w(0xf3e93);
      bx = g.w(0xf3e95);
      const t = terrainClass(g, ebp, ax, bx) !== 0; // FUN_00019e97
      fire = !t && !objectBox(g, ax, bx); // FUN_00049557 CF -> 0x72d81
    }
    if (fire) { // 0x72d51: command 4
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
  // 0x72d81: a building at the point (FUN_00028e6e: only its memory effects), then the terrain class
  [ax, bx] = mapCursor(g);
  buildingAtAlive(g, ax, bx);
  const al = terrainClass(g, ebp, ax, bx); // FUN_00019e97 (AX / BX preserved)
  const esi = g.d(0x11d64c);
  if (al === 0 && !objectBox(g, ax, bx)) {
    if (m.u8(ebp + 0x79) !== 2) return; // 0x72e00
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
  // 0x72e02: a command 2 on the point, the marker and the speech
  [ax, bx] = boxMarker(g, ebp, esi, ax, bx); // FUN_0002a233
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
  if (m.u8(ebp + 0x79) === 2) gunSpeech(g); else attackSpeech(g);
  unlock(g);
  g.setb(0xff370, 0xff);
}

// FUN_000726b1 (CF results are not used by the caller)
export function soldierAttack(g) { // returns CF (true = STC: nothing was ordered)
  const m = g.m;
  const cx = unitAtCursor(g, false); // FUN_00078db3
  if (cx === null) return groundAttack(g);
  const esi = UNITS + (((cx - 1) * 0xb8) & 0xffff);
  const ebp = selectedUnit(g);
  if (esi === ebp) return true; // STC
  if ((m.u8(ebp + 0x31) & 3) === (m.u8(esi + 0x31) & 3)) return false; // CLC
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
  return false;
}

// 0x727ab: a click on the ground (or an enemy building): groups with +0x95 units (or kinds other than 0 /
// 0x10) order an attack on a point: an enemy building (FUN_00028baf), a point whose terrain class is not 0
// (FUN_00019e97), the marker position [0xfe95e] of a type 0x26 unit, or a building / object box
function groundAttack(g) {
  const m = g.m;
  const ebp = selectedUnit(g);
  if (groupSum78d2a(g, ebp) === 0 && (m.u8(ebp + 0x79) === 0 || m.u8(ebp + 0x79) === 0x10)) return true; // 0x7283b STC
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
  if (!go) return true; // 0x7283b STC
  // 0x7283d
  [ax, bx] = boxMarker(g, ebp, esi, ax, bx); // FUN_0002a233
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
  return false;
}

// FUN_00028baf: a building of type 0 (alive: +0x1c, +0x22 clear) whose footprint (top-left + the type 0 table's
// extent + the building's +0x38 rows) holds (ax, bx); {ax, bx, cl = the fort's team +8 & 7}; [0xf4154] =
// the type record; [0xf3e93 / 95 / 97] as the original leaves them. Signed 16-bit compares.
function enemyBuildingAt(g, ax, bx) {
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
// Returns [AX, BX] as the routine leaves them (no PUSHAD): the box's centre or middle line for the terrain class 0x2b (a marked box record under the point), else the point itself
// [oracle: SVGA level 9 fuzz seed 18, a ground attack click on a class 0x2b box: the order target is the box's centre]
function boxMarker(g, ebp, esi, ax, bx) {
  const m = g.m;
  if (esi !== 0x2b) return [ax, bx];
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
    cover('attackclick:boxMarker');
    return [mx, my];
  }
  return [ax, bx];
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

