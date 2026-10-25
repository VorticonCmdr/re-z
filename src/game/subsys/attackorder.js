// Order handler 5 (FUN_0007ae1d, +0x5a = 5): attack a unit / a group / a position. The unit
// update calls it from the order step (unitorders.js ORDER_HANDLERS) with the state pushed
// by the caller; the return value is the state the update dispatches next (the original's
// EBX after POP EBX / MOV EBX, n; undefined = the state loaded before the step).
// Static addresses in comments; untranslated branches stop with g.unsupported. [static]
import { S } from '../memory.js';
import { rand } from '../core.js';
const s16 = (v) => (v << 16) >> 16;
import { leaveSlot, dropChains, clearMode89 } from './movement.js';
import { orderTarget } from './cpuorders.js';
import { approach, reactionDelay, distanceByteCF } from './engage.js';
import { takeGroupOrder } from './states.js';
import { orderDone } from './walk.js';
import { stopUnit } from './orders.js';
import { salute } from './flags.js';
import { buildingAt } from './unitsprites.js';
import { boxRecordPlain, objectBox, terrainClass } from './ordercheck.js';
import { groupSum78d2a } from './control.js';
import { losPoints } from './targeting.js';
import { speechRequest } from './speech.js';
import { objectNear } from './probe.js';

const w16 = (v) => v & 0xffff;

// 0x7af68: the vehicle's driving state by type (0x22 shares 0x38 with 0x20 here)
const VEHICLE_STATE = new Map([[0x18, 0x35], [0x19, 0x36], [0x1e, 0x37], [0x20, 0x38], [0x22, 0x38], [0x24, 0x3b], [0x26, 0x3c]]);

// The registers at the original's JMP 0x646f2 [oracle: tools/dev/crash scenarios crash-gun5 / -b]: reached through the order step's jump table (FUN_0007a5c4, 0x7a637) from the
// unit update loop (FUN_0005f92f, ECX = the loop counter 0xf0 - unit index; FUN_0007a6aa / 0x63cbd / 0x7a659 are PUSHAD ... POPAD), EBX = 2 * the order (BL, negated when
// negative; the order is +0x5a), ESP = the stack top [0xf4034] - 0x18; EAX, EDX, ESI and EDI are leftovers of the unit's earlier update steps and of the previous unit (not tracked)
export function orderStepRegs(g, ebp, order) {
  let bl = (order * 2) & 0xff;
  if (bl & 0x80) bl = (-bl) & 0xff;
  return { eax: null, ebx: bl, ecx: 0xf0 - (ebp - S(0x162e54)) / 0xb8, edx: null, esi: null, edi: null, ebp, esp: g.d(0xf4034) - 0x18 };
}
const UNKNOWN_REGS = (ebp) => ({ eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp, esp: null });

// via = 'dispatch' (the order step's jump table) or 'group' (0x7b467: the leader takes the group's order, regs not tracked)
export function orderAttack(g, ebp, orderMove, via = 'group') {
  const m = g.m;
  if (m.u8(ebp + 0x79) === 2) { // 0x7ae1d: a gun has no attack order: JMP 0x646f2, the fatal error "Gunner trying to wander off !" (code 0xf)
    return g.crash({ entry: 0x646f2, where: '0x7ae23', regs: via === 'dispatch' ? orderStepRegs(g, ebp, m.s8(ebp + 0x5a)) : UNKNOWN_REGS(ebp) });
  }
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xdf);
  leaveSlot(g, ebp); // FUN_000612c6
  const grp = g.d(0xf3f84);
  m.w8(grp + 9, m.u8(grp + 9) & 0xf7);
  m.w8(grp + 0x3d, 0);
  if (m.u16(ebp + 0x50) === 0xd80) return positionAttack(g, ebp, orderMove);
  const esi = orderTarget(g, ebp); // FUN_00073324
  if (esi === null) return targetGone(g, ebp, orderMove);
  dropChains(g, ebp); // FUN_0007a326
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xdf);
  if (m.u8(ebp + 0x54) !== 0) m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 0x20);
  return goAfter(g, ebp, m.u16(esi + 0x2c), m.u16(esi + 0x2e), orderMove);
}

// 0x7ae78: [0xf4138] / [0xf413c] = the point; within 0x400 (squared distance, signed) the unit
// steps to a random neighbour point (the loop 0x7aeb6 cannot repeat: ECX = EAX - 4 is never 0);
// farther away: the weapon-range tests, then the approach FUN_00073457 unless in range / seen
function goAfter(g, ebp, ax, bx, orderMove) {
  const m = g.m;
  g.setd(0xf4138, ax);
  g.setd(0xf413c, bx);
  const dx = s16(w16(ax - m.u16(ebp + 0x2c)));
  const dy = s16(w16(bx - m.u16(ebp + 0x2e)));
  const d2 = (dx * dx + dy * dy) | 0;
  if (d2 <= 0x400) {
    let ebx, eax, ecx;
    do {
      ebx = ((rand(g, 0x7aebb) & 7) - 4) | 0;
      eax = ((rand(g, 0x7aec6) & 7) - 4) | 0;
      ecx = (eax - 4) | 0;
    } while ((ecx | ebx) === 0);
    clearMode89(g, ebp); // FUN_00079fee
    if (m.u8(ebp + 0x35) === 8) {
      // 0x7b111: the approach keeps the unit's +0x32 / +0x3c
      const dl = m.u8(ebp + 0x32), dh = m.u8(ebp + 0x3c);
      m.w8(ebp + 0x66, 0);
      approach(g, ebp, null, w16(eax + m.u16(ebp + 0x2c)), w16(ebx + m.u16(ebp + 0x2e)));
      m.w8(ebp + 0x32, dl);
      m.w8(ebp + 0x3c, dh);
      return finish(g, ebp);
    }
    m.w8(ebp + 0x66, 0);
    approach(g, ebp, null, w16(eax + m.u16(ebp + 0x2c)), w16(ebx + m.u16(ebp + 0x2e))); // FUN_00073457
    return finish(g, ebp);
  }
  let go;
  if (m.u8(ebp + 0x79) === 0xf || m.u16(ebp + 0x50) !== 0xd80) {
    // 0x7af03: FUN_00073c4e CF = in weapon range and seen: no approach
    go = !inRangeSeen(g, ebp);
  } else {
    // 0x7af0c: the distance byte (FUN_00060098, CF beyond the table = approach) * 5 / 4 * 4
    const al = distanceByteCF(g, ebp, ax & 0xffff, bx & 0xffff);
    if (al === null) go = true;
    else {
      let v = (al * 4) & 0xff;
      v = (v + (v >> 2)) & 0xff;
      go = !(v < m.u8(ebp + 4));
    }
  }
  if (go) {
    m.w8(ebp + 0x66, 0);
    approach(g, ebp, null, g.w(0xf4138), g.w(0xf413c)); // 0x7af3b: FUN_00073457
  }
  return finish(g, ebp);
}

// 0x7af4f: the order becomes pending (+0x5a negated), the reaction delay (FUN_0007b224); robots
// go to state 8, vehicles to their driving state by type with the move point in the stat
// record (+0xe / +0x10) and +0x62 bit 3
function finish(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x5a, (-m.u8(ebp + 0x5a)) & 0xff);
  reactionDelay(g, ebp, null); // FUN_0007b224
  if (m.u8(ebp + 0x79) !== 1) {
    m.w8(ebp + 0x5f, 1);
    return 8;
  }
  const st = VEHICLE_STATE.get(m.u8(ebp + 0x30)) ?? 9;
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 8);
  const edi = m.u32(ebp + 8);
  m.w16(edi + 0xe, m.u16(ebp + 0x52));
  m.w16(edi + 0x10, m.u16(ebp + 0x54));
  return st;
}

// FUN_00073c4e: CF = the target (a unit, or a position order 0xd80) lies within 7 / 8 of the
// weapon range +0x71 (squared compare, unsigned) and nothing blocks the line (FUN_0006c902)
export function inRangeSeen(g, ebp) {
  const m = g.m;
  const range2 = () => {
    const r = s16(w16(m.u8(ebp + 0x71) * 7));
    return (r * r) >>> 0;
  };
  const sq = (a, b) => { const d = s16(w16(a - b)); return (d * d) | 0; };
  if (m.u16(ebp + 0x50) !== 0xd80) {
    const esi = orderTarget(g, ebp);
    if (esi === null) return false;
    const ecx = (sq(m.u16(esi + 0x2c), m.u16(ebp + 0x2c)) + sq(m.u16(esi + 0x2e), m.u16(ebp + 0x2e))) >>> 0;
    if (range2() <= ecx) return false;
    return !losPoints(g, m.u16(esi + 0x2c), m.u16(esi + 0x2e), m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
  }
  if (m.u8(ebp + 0x79) === 0xf) return false;
  const ecx = (sq(m.u16(ebp + 0x2c), m.u16(ebp + 0x52)) + sq(m.u16(ebp + 0x54), m.u16(ebp + 0x2e))) >>> 0;
  if (range2() <= ecx) return false;
  g.setb(0x13ad0c, 1);
  const hit = buildingAt(g, m.u16(ebp + 0x52), m.u16(ebp + 0x54), false); // FUN_00028e6e
  g.setb(0x13ad0c, 0);
  if (hit) g.setd(0x139904, S(0x10718e));
  const blocked = losPoints(g, w16(m.u16(ebp + 0x2c) + 8), w16(m.u16(ebp + 0x2e) + 8), w16(m.u16(ebp + 0x52) + 8), w16(m.u16(ebp + 0x54) + 8));
  g.setd(0x139904, S(0x10714b));
  return !blocked;
}

// 0x7b12d: a position target
function positionAttack(g, ebp, orderMove) {
  const m = g.m;
  dropChains(g, ebp); // FUN_0007a326
  const ax = m.u16(ebp + 0x52);
  const bx = m.u16(ebp + 0x54);
  g.setd(0xf4138, ax);
  g.setd(0xf413c, bx);
  if (m.u8(ebp + 0x30) === 0x26) { // 0x7b14b: a type 0x26 unit aims at an object of the near types at the point (FUN_000754da, EDI = [0xf4134]): goAfter (0x7ae78) [static: the type does not occur, docs/re/NOTES.md]
    if (objectNear(g, ax, bx) !== null) return goAfter(g, ebp, ax, bx, orderMove);
  }
  // 0x7b15c: a plain box record counts as class 1; else the terrain class (FUN_00019e97)
  let al;
  if (boxRecordPlain(g, ax, bx)) al = 1; // FUN_0002ac6c CF
  else {
    g.setw(0x1156a6, ax);
    g.setw(0x1156a8, bx);
    al = terrainClass(g, ebp, ax, bx);
  }
  if (al === 0 && !objectBox(g, ax, bx)) return targetGone(g, ebp, orderMove); // FUN_00049557
  // 0x7b18a
  if (groupSum78d2a(g, ebp) !== 0) return goAfter(g, ebp, ax, bx, orderMove);
  const k = m.u8(ebp + 0x79);
  if (k === 0x10 || k === 0) {
    // 0x7b1a9: a move order to the position
    m.w16(ebp + 0x50, ax);
    m.w16(ebp + 0x52, bx);
    m.w16(ebp + 0x54, 2);
    m.w8(ebp + 0x5a, 1);
    return orderMove(g, ebp);
  }
  return goAfter(g, ebp, ax, bx, orderMove);
}

// 0x7b082: no valid target (gone, dead or no enemy). The group's own order word equal to the
// unit's: the group stands at its own position (FUN_00057379, FUN_000775fd, the salute
// FUN_00062350, FUN_0007b1c0); a member just ends the order; a leader takes the group's order
function targetGone(g, ebp, orderMove) {
  const m = g.m;
  const grp = g.d(0xf3f84);
  if (m.u8(ebp + 0x5a) === m.u8(grp + 0x3a) && m.u16(ebp + 0x50) === m.u16(grp + 0x2c) &&
      m.u16(ebp + 0x52) === m.u16(grp + 0x2e) && m.u16(ebp + 0x54) === m.u16(grp + 0x30)) {
    // FUN_00057379 (EAX = the group): an order 1 at its own position + 8
    m.w8(ebp + 0x5a, 1);
    m.w8(grp + 0x3a, 1);
    const bx = w16(m.u16(ebp + 0x2c) + 8);
    m.w16(ebp + 0x50, bx);
    m.w16(grp + 0x2c, bx);
    const by = w16(m.u16(ebp + 0x2e) + 8);
    m.w16(ebp + 0x52, by);
    m.w16(grp + 0x2e, by);
    g.setd(0xf3f84, grp);
    orderDone(g, ebp); // FUN_0007b3b5
    dropChains(g, ebp);
    stopUnit(g, ebp);
    salute(g, ebp); // FUN_00062350
    markerSpeech(g, ebp); // FUN_0007b1c0
    return m.u8(ebp + 0x35);
  }
  if (s8(m.u8(ebp + 0x5c)) >= 0) {
    // 0x7b0d3
    m.w8(ebp + 0x5a, 0);
    dropChains(g, ebp);
    stopUnit(g, ebp);
    markerSpeech(g, ebp);
    return m.u8(ebp + 0x35);
  }
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
  m.w8(ebp + 0x5a, 0);
  takeGroupOrder(g, ebp); // FUN_0007b659
  if (m.u8(ebp + 0x5a) === 5) return orderAttack(g, ebp, orderMove); // JZ 0x7ae1d
  return m.u8(ebp + 0x35);
}

const s8 = (v) => (v << 24) >> 24;

// FUN_0007b1c0: at the order's position ([0x1156a6] / [0x1156a8]) unless it lies in a
// destroyed building (FUN_00028f3f) or a marked box record (FUN_0002acb0): the "unit goes to
// the marker" speech FUN_000461d8 (0x725 for the player's team)
export function markerSpeech(g, ebp) {
  const m = g.m;
  const ax = g.w(0x1156a6);
  const bx = g.w(0x1156a8);
  if (buildingAt(g, ax, bx, true)) return;
  if (markedBox(g, ax, bx)) return;
  goSpeech(g, ebp);
}

// FUN_000461d8: the player's unit "goes" speech 0x725 (not while one plays, not twice)
export function goSpeech(g, ebp) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0xf41bc) === 0x725) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  if ((m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) return;
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, 0x725);
}

// FUN_0002acb0: CF when (ax, bx) lies in a box record of 0xff3d4 whose +0xf bit 1 is SET
export function markedBox(g, ax, bx) {
  const m = g.m;
  for (let n = 0, esi = S(0xff3d4); n < 0xc; n++, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (!(m.u8(esi + 0xf) & 2)) continue;
    let dx = m.u16(esi);
    if (s16(ax) < s16(dx)) continue;
    dx = w16(dx + m.u16(esi + 4));
    if (s16(ax) > s16(dx)) continue;
    dx = m.u16(esi + 2);
    if (s16(bx) < s16(dx)) continue;
    dx = w16(dx + m.u16(esi + 6));
    if (s16(bx) > s16(dx)) continue;
    return true;
  }
  return false;
}
