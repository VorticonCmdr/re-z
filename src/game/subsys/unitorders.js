// Unit side of the player's orders: the per-unit order step FUN_0007a5c4 (run by the unit
// update before the state handler), the order handlers of table 0x13b994 and the unit states
// that a selection or an order starts (0x2a turn, 0x25 acknowledge, 0 stand up). Static
// addresses in comments; untranslated branches stop with g.unsupported.
import { membersUndo } from './takeover.js';
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { rand } from '../core.js';
import { randRange } from './fxcommon.js';
import { stopUnit } from './orders.js';
import { leaveSlot, followPath, newWaypoint, directionTo, startMove } from './movement.js';
import { stepOut, gunCrewBack } from './crew.js';
import { groupSum78d2a } from './control.js';
import { buildingAt } from './unitsprites.js';
import { setGroupOrderWord } from '../spawn.js';
import { planRoute } from './route.js';
import { takeGroupOrder } from './states.js';
import { orderAttack, orderStepRegs } from './attackorder.js';

// 0x7ad19: driving state of a vehicle by type (+0x30); others 0x35
const VEHICLE_STATE = new Map([[6, 9], [0x19, 0x36], [0x1e, 0x37], [0x20, 0x38], [0x22, 0x3a], [0x24, 0x3b], [0x26, 0x3c]]);
import { boarding, orderDone, walkBackDone } from './walk.js';

const UNIT0 = 0x162e54;
const s8 = (v) => (v << 24) >> 24;

// FUN_0007a366 / FUN_0007a326 (as in movement.js): free a waypoint chain
function freeChain(g, p) {
  const m = g.m;
  let ebx = m.u32(p);
  while (ebx !== 0 && ebx >= S(0xd7adb) && ebx < S(0xf3cdb)) {
    const next = m.u32(ebx + 4);
    m.w32(ebx + 4, 0xffffffff);
    ebx = next;
  }
  m.w32(p, 0);
}
function dropChains(g, ebp) {
  const m = g.m;
  if ((m.u8(ebp + 0x31) & 4) || m.u8(ebp + 0x5c) !== 0xff) {
    freeChain(g, ebp + 0x14);
    const r = m.u32(ebp + 8);
    m.w8((r + 0x17) >>> 0, m.u8((r + 0x17) >>> 0) & 0xfe);
  }
  freeChain(g, ebp + 0xc);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xdf);
}

// FUN_0007a5c4: order step for +0x5a > 0 (a new order: 1 = move, ...). Without a new order,
// in the pass the route graph was rebuilt ([0x1f21bd], cleared again at the end of do_robots)
// a leader takes over its group's order (FUN_0007b659) and, if that gives one, the whole step
// starts again (0x7a652 JG 0x7a5c4).
// Returns the state the unit update dispatches next: the caller loads BL = +0x35 before the
// step (0x5fa5f) and the handlers POP EBX before returning, except the paths that load BL
// themselves (move start: 2 / the vehicle state; order 0xc of a group: the new +0x35).
// undefined = the state loaded before the step.
let stepState = 0; // the state byte the caller loaded into BL (0x5fa5f) and the order step pushed (0x7a627): what a bare RET returns to
export function orderStep(g, ebp) {
  const m = g.m;
  stepState = m.u8(ebp + 0x35);
  for (;;) {
    if (m.s8(ebp + 0x5a) > 0) break;
    if (g.b(0x1f21bd) === 0) return;
    takeGroupOrder(g, ebp);
    if (m.s8(ebp + 0x5a) <= 0) return;
  }
  m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
  const f98 = m.u8(ebp + 0x98);
  if (f98 & 0x20) {
    if (f98 & 4) return;
    if (f98 & 0x10) {
      m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 4);
      m.w8(ebp + 0xa5, 0x22);
      m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xef);
      if (m.s8(ebp + 0x5c) < 0) {
        const grp = g.d(0xf3f84);
        m.w8(grp + 9, m.u8(grp + 9) | 0x20);
      }
    }
  }
  // FUN_0007a6aa with ESI = [0xf3f84]
  if (g.d(0xf3f84) === 0xffffffff) {
    g.unsupported(0x7a612, 'order step of a unit without a group ([0xf3f84] = -1)');
    return;
  }
  if (mixedBit5(g, g.d(0xf3f84))) return;
  membersUndo(g, ebp); // FUN_00063cbd
  cancelFetch(g, ebp); // FUN_0007a659
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
  const k = m.u8(ebp + 0x5a);
  const h = ORDER_HANDLERS.get(k);
  if (!h) {
    g.unsupported((g.d(0x13b994 + ((k * 4) & 0x3fc)) - 0x20f000) >>> 0, `order handler for +0x5a = ${k}`);
    return;
  }
  return h(g, ebp);
}

// FUN_0007a6aa: STC iff the group (ESI) has members with and without +0x87 bit 5
function mixedBit5(g, grp) {
  const m = g.m;
  const scan = (want) => {
    for (let i = 0; i < 0x15; i++) {
      const u = m.u8(grp + 0x13 + i);
      if (u === 0xff) continue;
      if (((m.u8(S(UNIT0) + ((0xb8 * u) & 0xffff) + 0x87) & 0x20) !== 0) === want) return true;
    }
    return false;
  };
  return scan(true) && scan(false);
}

// FUN_0007a659: a leader's members that fetch (+0x5a = 5 / -5 with +0x50 = 0xd80) stop
function cancelFetch(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return;
  let ebx = S(0x1857b8) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  const saved = g.d(0xf3f84);
  for (let cl = 0x14; cl > 0; cl--, ebx++) {
    const u = m.u8(ebx);
    if (u === 0xff) continue;
    const e = S(UNIT0) + ((0xb8 * u) & 0xffff);
    const v = m.u8(e + 0x5a);
    if (v !== 5 && v !== 0xfb) continue;
    if (m.u16(e + 0x50) !== 0xd80) continue;
    m.w8(e + 0x5a, 0);
    stopUnit(g, e);
  }
  g.setd(0xf3f84, saved);
}

// Order handler 1 (FUN_0007ab60): move to (+0x50, +0x52)
function orderMove(g, ebp) {
  const m = g.m;
  leaveSlot(g, ebp); // FUN_000612c6 (EDI = EBP)
  if (m.u8(ebp + 0x79) === 2) return;
  dropChains(g, ebp); // FUN_0007a326
  if ((m.u8(ebp + 0x31) & 0x40) && (m.u8(ebp + 0x6f) & 0x10)) return;
  m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xdf);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xbf);
  if (m.u8(ebp + 0x5c) === 0xff) {
    const ebx = g.d(0xf3f84);
    m.w8(ebx + 9, m.u8(ebx + 9) & 0xf7);
    if (m.u16(ebp + 0x54) !== 0) m.w8(ebx + 9, m.u8(ebx + 9) | 8);
  }
  if (m.u16(ebp + 0x54) === 3) {
    m.w8(ebp + 0x89, 0xc);
    m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 0x10);
    if (m.u8(ebp + 0xa5) === 0) m.w8(ebp + 0xa5, 0x20);
  }
  if (m.u16(ebp + 0x54) === 4 && m.u8(ebp + 0x79) === 1 && (m.u8(ebp + 0x30) === 0x18 || m.u8(ebp + 0x30) === 0x19)) {
    m.w8(ebp + 0x89, 2);
    m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 0x10);
    if (m.u8(ebp + 0xa5) === 0) m.w8(ebp + 0xa5, 0x20);
  }
  // 0x7ac06: a free waypoint record for the target
  let edi = S(0xd7adb);
  let n = 0x12c0;
  for (; n > 0; n--, edi += 8) if (m.u32(edi + 4) === 0xffffffff) break;
  if (n === 0) return;
  const rec = edi;
  m.w16(rec, m.u16(ebp + 0x50));
  m.w16(rec + 2, m.u16(ebp + 0x52));
  m.w32(rec + 4, 0);
  planRoute(g, ebp, rec); // FUN_0004b9a2 (EBX = &rec.next, ECX = 0x13)
  m.w32(ebp + 0x14, rec); // FUN_0001b130 (its duplicate check only executes a NOP)
  detourBuildingPath(g, ebp); // FUN_0007add3
  detourRuinPath(g, ebp); // FUN_0007adfb
  if (m.u8(ebp + 0x5c) === 0xff) leaderOrderStart(g, ebp); // 0x7ac64
  if (followPath(g, ebp)) { // FUN_0007a2d3 CF: nothing to follow
    // 0x7acfe: FUN_00079145 (a leader may board the vehicle at the group target); without
    // boarding the order may already be complete (JMP FUN_0007b3b5). +0x5a stays positive.
    if (!boarding(g, ebp)) orderDone(g, ebp);
    return;
  }
  // 0x7ad0b (AL = 0): XCHG [EBP+0x5f],AL
  const old5f = m.u8(ebp + 0x5f);
  m.w8(ebp + 0x5f, 0);
  let bl = 2;
  if (m.u8(ebp + 0x79) === 1) {
    // 0x7ad19: a vehicle's driving state by type (MOV BL: also the handler the unit update calls
    // next), +0x5f back, moving (stat slot +0x17)
    bl = VEHICLE_STATE.get(m.u8(ebp + 0x30)) ?? 0x35;
    m.w8(ebp + 0x35, bl);
    m.w8(ebp + 0x5f, old5f);
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xf7);
    if (!(m.u8(ebp + 0x6f) & 1)) {
      const edi = m.u32(ebp + 8);
      m.w8(edi + 0x17, (m.u8(edi + 0x17) | 1) & 0xfd);
    }
  }
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0x7f);
  m.w8(ebp + 0x5a, (-m.u8(ebp + 0x5a)) & 0xff); // pending
  return bl; // 0x7ad0b MOV EBX,2 (not popped), BL the vehicle's state at 0x7ad19 [oracle: level 7 pass 104]
}

// FUN_0007add3: a target inside a building of type 0 gets a waypoint in front of it
function detourBuildingPath(g, ebp) {
  const m = g.m;
  const ecx = m.u32(ebp + 0x14);
  const r = buildingAt(g, m.u16(ecx), m.u16(ecx + 2), false);
  if (!r) return;
  if (m.u8(g.d(0xf4154) + 4) !== 0) return;
  newWaypoint(g, ebp, r.ax, (r.bx + 0x40) & 0xffff, false); // 0x7adf1: FUN_00060829 at the entrance + 0x40 (the pool-full CF is not read)
}

// FUN_0007adfb: unit type 0x24 with a destroyed building at the target
function detourRuinPath(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x30) !== 0x24) return;
  const ecx = m.u32(ebp + 0x14);
  const r = buildingAt(g, m.u16(ecx), m.u16(ecx + 2), true);
  if (r) newWaypoint(g, ebp, r.ax, (r.bx + 0x40) & 0xffff, false); // 0x7ae13: FUN_00060829
}

// 0x7ac64: a leader starting a move: group bookkeeping
function leaderOrderStart(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
  const grp = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
  if (m.u8(grp + 0x3a) === 1) {
    // FUN_00028cce at the group target (PUSHAD: memory effects of FUN_00028e6e remain, but
    // 0xf4154 is saved and restored around it)
    const saved = g.d(0xf4154);
    const r = buildingAt(g, m.u16(grp + 0x2c), m.u16(grp + 0x2e), false);
    const hit = r && m.u8(g.d(0xf4154) + 4) === 0;
    g.setd(0xf4154, saved);
    if (hit) {
      // 0x7aca4: +0xb1 bit 0 set, f4154 restored, the order marker word (0xacb) of FUN_00069da3
      m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) | 1);
      setGroupOrderWord(g, ebp); // then the common tail 0x7acc0
    }
  }
  const ebx = g.d(0xf3f84);
  if (!(m.u8(ebp + 0x6f) & 0x10)) {
    m.w8(ebx + 0x3b, 0xff);
    if (m.u8(ebp + 0x98) & 0x20) {
      m.w8(ebx + 0x3d, 0x78);
      if (m.u8(ebx + 0x10) === 0) m.w8(ebx + 0x3d, m.u8(ebx + 0x3d) >> 2);
    }
  }
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xdf);
  m.w8(ebx + 8, m.u8(ebx + 0x3c));
}

// Order handler 0xc (FUN_0007ab06, set by FUN_00068f92 for a critter in range): soldiers of
// type 4 go to 0x7a95f (the group turns to the target and fires); other units set +0x67 bit 5
// (the unit update then runs FUN_0007b659 after the state handler) and FUN_0007b3b5 clears
// the order.
function orderCritter(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x30) === 4) return groupFire(g, ebp);
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 0x20);
  orderDone(g, ebp);
  return undefined; // 0x7ab1e POP EBX
}

// 0x7a95f: every listed group member (leader first) turns to the order target (+0x50/+0x52)
// and opens fire (FUN_0007a9f7) until one of them switches to the +0x95 weapon (state 0x42,
// [0x13b9d0] = 1). With +0x98 bit 3 (set by FUN_00068f92 for a critter target) the group's
// +0x95 sum is not consulted ([0x1396e5] = 1): every member goes to the rifle state 0x14.
// Ungrouped units (+0x5c = 0) skip the loop. The unit update then dispatches the unit's new
// state (0x7a9f3 MOV BL,[EBP+0x35]).
function groupFire(g, ebp) {
  const m = g.m;
  g.setb(0x13b9d0, 0);
  if (m.u8(ebp + 0x5c) !== 0) {
    m.w8(ebp + 0x5a, 0);
    let ebx = g.d(0xf3f84) + 0x13;
    const si = m.u16(ebp + 0x50);
    const di = m.u16(ebp + 0x52);
    const k = m.u8(ebp + 0x79);
    if (k === 3 || k === 0xf || k === 0x10) {
      // 0x7a8a6 / 0x7a834 / 0x7a86d: the same loop with FUN_0007a8df / 0x7a780 / 0x7a6cc;
      // these paths leave [0x1396e5] as it was (read, not reset)
      const f = k === 3 ? memberEngage3 : (u) => memberEngageF(g, u, si, di, k === 0xf ? 0x49 : 0x4a);
      for (let ecx = 0x15; ecx > 0; ecx--, ebx++) {
        const u = m.u8(ebx);
        if (u !== 0xff) f === memberEngage3 ? f(g, S(UNIT0) + ((0xb8 * u) & 0xffff), si, di) : f(S(UNIT0) + ((0xb8 * u) & 0xffff));
        if (g.b(0x13b9d0) !== 0) break;
      }
      return m.u8(ebp + 0x35);
    }
    g.setb(0x1396e5, 0);
    if (m.u8(ebp + 0x98) & 8) {
      g.setb(0x1396e5, 1);
      m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xf7);
    }
    for (let ecx = 0x15; ecx > 0; ecx--, ebx++) {
      const u = m.u8(ebx);
      if (u !== 0xff) memberEngage(g, S(UNIT0) + ((0xb8 * u) & 0xffff), si, di);
      if (g.b(0x13b9d0) !== 0) break;
    }
  }
  g.setb(0x1396e5, 0);
  return m.u8(ebp + 0x35);
}

// FUN_0007a9f7: an active member not busy with an idle animation, a salute or a fall (states
// 0x17 0x2e 0x19..0x1f 0x22 0x26 0x29) faces the target (+0x68/+0x6a); if the group holds
// +0x95 units (FUN_00078d2a, skipped with [0x1396e5]) FUN_0007aacb, else the rifle state 0x14
// (frame 3, +0x3c = 1, members with an odd +0x5c 2; combat.js stateFire shoots at frame 4).
const NO_ENGAGE = [0x17, 0x2e, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x22, 0x26, 0x29];
function memberEngage(g, ebp, si, di) {
  const m = g.m;
  if (!(m.u8(ebp + 0x31) & 4)) return;
  if (NO_ENGAGE.includes(m.u8(ebp + 0x35))) return;
  m.w16(ebp + 0x68, si);
  m.w16(ebp + 0x6a, di);
  const dl = m.u8(ebp + 0x39);
  m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), si, di));
  const eax = g.b(0x1396e5) !== 0 ? 0 : groupSum78d2a(g, ebp);
  if (eax !== 0) { memberSwitch42(g, ebp, dl); return; }
  if (m.u8(ebp + 0x35) === 0x14) return;
  m.w8(ebp + 0x35, 0x14);
  m.w8(ebp + 0x32, 3);
  m.w8(ebp + 0x3c, (m.u8(ebp + 0x5c) & 1) ? 2 : 1);
}

// FUN_0007a8df (order 0xc, +0x79 = 3): any listed member (no activity test) outside the
// NO_ENGAGE states faces the target (+0x68/+0x6a) and takes state 0x15 (frame 0, +0x3c = 1)
// unless already in it; the group loop stops after the first listed member ([0x13b9d0] = 1
// on every path)
function memberEngage3(g, ebp, si, di) {
  const m = g.m;
  if (!NO_ENGAGE.includes(m.u8(ebp + 0x35))) {
    m.w16(ebp + 0x68, si);
    m.w16(ebp + 0x6a, di);
    m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), si, di));
    if (m.u8(ebp + 0x35) !== 0x15) {
      m.w8(ebp + 0x35, 0x15);
      m.w8(ebp + 0x32, 0);
      m.w8(ebp + 0x3c, 1);
    }
  }
  g.setb(0x13b9d0, 1);
}

// 0x7a780 (+0x79 = 0xf, state 0x49) / FUN_0007a6cc (+0x79 = 0x10, state 0x4a): as
// FUN_0007a9f7 without the activity test, the fire state `st` (frame 0, +0x3c = 1)
function memberEngageF(g, ebp, si, di, st) {
  const m = g.m;
  if (NO_ENGAGE.includes(m.u8(ebp + 0x35))) return;
  m.w16(ebp + 0x68, si);
  m.w16(ebp + 0x6a, di);
  m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), si, di));
  const eax = g.b(0x1396e5) !== 0 ? 0 : groupSum78d2a(g, ebp);
  if (eax !== 0) {
    // FUN_0007aacb: without own +0x95 the facing becomes the caller's DL (no MOV DL,[+0x39]
    // on these paths: the order step's EDX, not modelled)
    if (m.u8(ebp + 0x95) === 0) { g.unsupported(0x7aad4, 'facing from the order step\'s DL (0x7a780 / 0x7a6cc)'); return; }
    memberSwitch42(g, ebp, 0);
    return;
  }
  if (m.u8(ebp + 0x35) === st) return;
  m.w8(ebp + 0x35, st);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x3c, 1);
}

// FUN_0007aacb: without own +0x95 units the member turns back to facing DL; else state 0x42
// (+0x32 = 0 word, +0x3c = 3), facing to +0x68/+0x6a, and the group loop stops
// ([0x13b9d0] = 1)
function memberSwitch42(g, ebp, dl) {
  const m = g.m;
  if (m.u8(ebp + 0x95) === 0) { m.w8(ebp + 0x39, dl); return; }
  m.w8(ebp + 0x35, 0x42);
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x3c, 3);
  m.w8(ebp + 0x39, directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), m.u16(ebp + 0x68), m.u16(ebp + 0x6a)));
  g.setb(0x13b9d0, 1);
}

// Order handler 2 (FUN_0007b2a3, from the player's attack / aim click on a gun): the target (+0x50 /
// +0x52, +0x54) goes into the gun's record [+8] +0xe / +0x10 (FUN_0007b361: +0x31 bit 4 = a turning gun,
// record +0x14 = 5, +0x5f = 3), the gun's state is 4. A vehicle (+0x79 = 1) takes 0x7b2e2 (vehicleAim) [static]
function orderAim(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xdf);
  const edi = m.u32(ebp + 8);
  if (edi !== 0xffffffff) {
    m.w8(ebp + 0x5a, 0);
    m.w8(g.d(0xf3f84) + 0x3d, 0);
    m.w16(edi + 0xe, m.u16(ebp + 0x50));
    m.w16(edi + 0x10, m.u16(ebp + 0x52));
    m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) & 0xdf);
    if (m.u8(ebp + 0x54) !== 0) m.w8(ebp + 0x6f, m.u8(ebp + 0x6f) | 0x20);
    m.w8(edi + 0x14, 5);
    m.w8(ebp + 0x31, m.u8(ebp + 0x31) | 0x10);
    m.w8(ebp + 0x5f, 3);
    if (m.u8(ebp + 0x79) === 1) return vehicleAim(g, ebp, edi);
    m.w8(ebp + 0x3d, 0); // FUN_00076aef
    const al = m.u8(ebp + 0x52); // AL as FUN_0007b361 leaves it
    m.w8(edi + 0x13, al);
    m.w8(edi + 0x14, al);
  }
  m.w8(ebp + 0x3c, 0);
  return 4; // 0x7b2d9 MOV BX,4
}

// 0x7b2e2: a vehicle's aim order: the turret record's +0x13 / +0x14 = (0x7f - the unit's +6) >> 1 (SAR; FUN_00060245), the
// chains dropped (FUN_0007a326), the driving state by kind (kind 6: 9, 0x18: 0x35, 0x19 and others: 0x36, 0x1e: 0x37, 0x20: 0x38,
// 0x22: 0x3a, 0x24: 0x3b, 0x26: 0x3c), +0x3c = 0, +0x62 bit 3 [static]
const AIM_STATE = new Map([[6, 9], [0x18, 0x35], [0x19, 0x36], [0x1e, 0x37], [0x20, 0x38], [0x22, 0x3a], [0x24, 0x3b], [0x26, 0x3c]]);
function vehicleAim(g, ebp, edi) {
  const m = g.m;
  const al = (((0x7f - m.u8(ebp + 6)) & 0xff) << 24 >> 24) >> 1;
  m.w8(edi + 0x13, al & 0xff);
  m.w8(edi + 0x14, al & 0xff);
  m.w8(ebp + 0x66, 0);
  dropChains(g, ebp); // FUN_0007a326
  const bl = AIM_STATE.get(m.u8(ebp + 0x30)) ?? 0x36;
  m.w8(ebp + 0x35, bl);
  m.w8(ebp + 0x3c, 0);
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 8);
  return bl;
}

// Order handler 4 (FUN_0007b38c): a gun is released (its turret record +0x12 = 0xff, no turning)
function orderGunRelease(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xdf);
  m.w8(m.u32(ebp + 8) + 0x12, 0xff);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(ebp + 0x5a, 0);
  m.w8(ebp + 0x3d, 0);
  m.w8(ebp + 0x5f, 2);
  return m.u8(ebp + 0x35);
}

// Order handler 3 (FUN_0007b1e1): walk to the position of the unit whose index is the order word +0x50 (the unit lets go of its vehicle
// slot first, FUN_000612c6); already there / cannot walk (CF): the order is complete (FUN_0007b3b5, the state is kept), else the order
// is pending (+0x5a negated) and the walking state 2 runs on
function orderGoToUnit(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xdf);
  const target = S(UNIT0) + ((0xb8 * m.u16(ebp + 0x50)) & 0xffff);
  const ax = m.u16(target + 0x2c), bx = m.u16(target + 0x2e);
  leaveSlot(g, ebp);
  if (startMove(g, ebp, ax, bx)) {
    cover('order3:there');
    orderDone(g, ebp);
    return undefined;
  }
  cover('order3:walk');
  m.w8(ebp + 0x5a, (-m.u8(ebp + 0x5a)) & 0xff);
  return 2;
}

// Order handler 0xd (FUN_0007b6a8, the click on the selected unit: its crew leaves): the group's move order is over (+0x3a = 0, order
// word 0xabb); a soldier-class unit that is a vehicle steps out (FUN_00063da5, state 0x40 for the whole group; CF = no free side: the
// state is kept); a gun (+0x79 = 2) gives the gun object back and its crew soldier stands (FUN_0007ad8a, FUN_000775fd), +0x99 = the
// object's index, state 1. No object record: the original divides by zero
function orderLeave(g, ebp) {
  const m = g.m;
  m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xdf);
  const grp = g.d(0xf3f84);
  m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
  setGroupOrderWord(g, ebp); // FUN_00069da3
  m.w8(grp + 0x3a, 0);
  m.w8(ebp + 0x5a, 0);
  if (m.u8(ebp + 0x79) !== 2) {
    if (stepOut(g, ebp)) return undefined;
    return 0x40;
  }
  g.setd(0x139390, 0);
  gunCrewBack(g, ebp);
  walkBackDone(g, ebp);
  const obj = g.d(0x139390);
  if (obj === 0) {
    // 0x7b712: XOR EAX, EAX; DIV AL: #DE at 0x7b714 [oracle: poke crash-gund: a gun on class-0x10 ground (the fort floor): FUN_0007ad8a returns at once (crew.js gunCrewBack), no
    // object record]. EAX = 0, EBX = the group record (0x7b6af), ECX = the unit loop counter, ESP = [0xf4034] - 0x18, EBP; EDX / ESI / EDI are leftovers (not tracked)
    return g.crash({ vector: 0, eip: S(0x7b714), where: 'order 0xd of a gun without a new object record (DIV AL by zero, 0x7b714)',
      regs: { ...orderStepRegs(g, ebp, 0xd), eax: 0, ebx: grp } });
  }
  m.w8(ebp + 0x99, Math.floor(((obj - S(0x1b188c)) & 0xffff) / 0x28) & 0xff);
  return 1;
}

// Handlers that only POP EBX / RET (orders 6, 7, 0xa, 0xe: FUN_0007ab5e, FUN_0007b3b2, FUN_0007ab5a, FUN_0007ab5c): nothing happens
const orderNone = () => undefined;
// Orders 8, 9 and 0xb end in a bare RET (0x7ab58, 0x7ab59, 0x7a6cb) without the POP EBX the order step pushed (0x7a627): the return goes to the pushed state byte as an
// address, a jump into the real-mode vector table [oracle: poke crash-order8 / -9 / -b, landing = the state byte]; no code gives a unit these orders [static: the stores
// into +0x5a are the orders 0..5, 0xc, 0xd, 0xfb and the saved games' bytes]. The registers: EBX = 2 * the order, ECX = the unit loop counter, ESP = [0xf4034] - 0x14 (the
// RET popped the pushed EBX), EBP; the others are leftovers (not tracked).
const orderCrash = (addr) => (g, ebp) => g.crash({ wild: { landing: stepState, why: `Unit order ${g.m.u8(ebp + 0x5a)} has a handler that is a bare RET (0x${addr.toString(16)}): the return goes to the pushed state byte.` },
  where: `unit order ${g.m.u8(ebp + 0x5a)}, RET at 0x${addr.toString(16)}`, regs: { ...orderStepRegs(g, ebp, g.m.s8(ebp + 0x5a)), esp: g.d(0xf4034) - 0x14 } });

const ORDER_HANDLERS = new Map([
  [1, orderMove],
  [2, orderAim],
  [3, orderGoToUnit],
  [4, orderGunRelease],
  [5, (g, ebp) => orderAttack(g, ebp, orderMove, 'dispatch')], // FUN_0007ae1d (attackorder.js)
  [6, orderNone],
  [7, orderNone],
  [8, orderCrash(0x7ab58)],
  [9, orderCrash(0x7ab59)],
  [0xa, orderNone],
  [0xb, orderCrash(0x7a6cb)],
  [0xc, orderCritter],
  [0xd, orderLeave],
  [0xe, orderNone],
]);

// ---- unit states started by selections and orders --------------------------------------

// FUN_0006151b, state 0x2a: turn one step towards facing +0x86 (0xff = none), then
// continue in state +0x85
export function stateTurn(g, ebp) {
  const m = g.m;
  const al = m.u8(ebp + 0x86);
  if (al !== 0xff && m.u8(ebp + 0x39) !== al) {
    const d = (al - m.u8(ebp + 0x39)) & 0xff;
    if (!(d & 4)) m.w8(ebp + 0x39, (m.u8(ebp + 0x39) + 1) & 7);
    else m.w8(ebp + 0x39, (m.u8(ebp + 0x39) - 1) & 7);
    return;
  }
  m.w8(ebp + 0x35, m.u8(ebp + 0x85));
}

// FUN_000620eb, state 0x25: acknowledge animation (frames +0x32 on even passes, +0x7d holds
// frame 2), then the unit stands (FUN_000775fd)
export function stateAcknowledge(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (m.u8(ebp + 0x32) === 2 && m.u8(ebp + 0x7d) !== 0) {
    m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
    return;
  }
  const v = (m.u8(ebp + 0x32) + 1) & 3;
  m.w8(ebp + 0x32, v);
  if (v === 0) stopUnit(g, ebp);
}

void s8;
void newWaypoint;
