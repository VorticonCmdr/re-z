// do_robots (FUN_0005f8ad) and the per-unit update (FUN_0005f92f) with its state handlers.
import { randomUnusedBit } from './orders.js';
import { membersUndo, membersDie } from './takeover.js';
import { cover } from '../cover.js';
import { speechRequest } from './speech.js';
import { S } from '../memory.js';
import { register } from '../pass.js';
import { calcMapPosAndSpeed } from '../units.js';
import { setAnimTables } from '../spawn.js';
import { appendUnitSprites, waterIdle626ae, waterIdle625ce, waterIdle62757 } from './unitsprites.js';
import { rand } from '../core.js';
import { stateIdle, stateArrived, stateWaitPath } from './states.js';
import { regroup } from './movement.js';
import { stateVehicleGuard33, stateVehicle3a, vehicleGuard } from './vehicles.js';
import { stateWalk, stateWalkBack } from './walk.js';
import { stateSalute } from './flags.js';
// order step and order-started states: src/game/subsys/unitorders.js
import { orderStep, stateTurn, stateAcknowledge } from './unitorders.js';
import { stateFire, stateRocket } from './combat.js';
import { stateGoingDown } from './damage.js';
import { stateAimedFire, stateRapidFire, stateGrenade, stateGrenadeAt } from './engage.js';
import { takeGroupOrder } from './states.js';
import { IDLE_ANIMS, stateIdleToggle, stateIdleHold } from './idle.js';

const UNITS = 0x162e54;
const UNIT = 0xb8;
const GROUPS = 0x1857a4;
const GROUP = 0x48;

// FUN_0005f880: drop waypoint links whose record was freed (record +4 == -1)
function dropDeadWaypoints(g) {
  const m = g.m;
  let ebp = S(UNITS);
  for (let n = 0xf0; n > 0; n--, ebp += UNIT) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    const p = m.u32(ebp + 0x14);
    if (m.u32((p + 4) >>> 0) === 0xffffffff) m.w32(ebp + 0x14, 0);
  }
}

// Shared shape of FUN_0006364c / 0004a0e0 / 00088875: bucket record indices by their
// 128-pixel sector byte. counts[256] are cleared; lists[sector*32 + count] = index (max 32).
function bucket(g, counts, lists, n, recAt, sectorOf, include) {
  const m = g.m;
  m.fill(counts, 0x100, 0);
  for (let i = 0; i < n; i++) {
    const r = recAt(i);
    if (!include(r)) continue;
    const sec = sectorOf(r);
    const c = m.u8(counts + sec);
    if (c === 0x20) continue;
    m.w8(counts + sec, c + 1);
    m.w8(lists + ((sec << 5) + c), i & 0xff);
  }
}

function bucketUnits(g) { // FUN_0006364c
  const m = g.m;
  bucket(g, S(0x1b5df0), S(0x1b3df0), 0xf0, (i) => S(UNITS) + i * UNIT, (r) => m.u8(r + 0x38), (r) => {
    if (!(m.u8(r + 0x31) & 4)) return false;
    const grp = m.u8(r + 0x5d);
    if (grp === 0xff) return false;
    return !(m.u8(S(0x1857ad) + grp * GROUP) & 0x20);
  });
}

function bucketShots(g) { // FUN_0004a0e0 (records 0x1b188c, 0xc8 x 0x28)
  const m = g.m;
  bucket(g, S(0x1b7ef0), S(0x1b5ef0), 0xc8, (i) => S(0x1b188c) + i * 0x28, (r) => m.u8(r + 0xc), (r) => m.u8(r + 1) !== 0xff);
}

function bucketCritters(g) { // FUN_00088875 (records 0x182f54, 0x64 x 0x40)
  const m = g.m;
  bucket(g, S(0x1b9ff0), S(0x1b7ff0), 0x64, (i) => S(0x182f54) + i * 0x40, (r) => m.u8(r + 0x2b), (r) => m.u8(r + 1) !== 0xff);
}

// FUN_00056c33: list of robots (class 1, not flagged 0x6f&2) with position and 0x20 extents
function listRobots(g) {
  const m = g.m;
  let edi = S(0x17cbc8);
  g.setb(0xff358, 0);
  let ebp = S(UNITS);
  for (let n = 0xf0; n > 0; n--, ebp += UNIT) {
    if (!(m.u8(ebp + 0x31) & 4) || m.u8(ebp + 0x79) !== 1 || (m.u8(ebp + 0x6f) & 2)) continue;
    m.w32(edi, ebp);
    m.w32(edi + 4, m.u16(ebp + 0x2c));
    m.w32(edi + 8, m.u16(ebp + 0x2e));
    m.w32(edi + 0xc, 0x20);
    m.w32(edi + 0x10, 0x20);
    edi += 0x14;
    g.setb(0xff358, g.b(0xff358) + 1);
  }
}

// FUN_00056bb0: per-team group counts by leader class (0xfe934.. bytes)
function countGroups(g) {
  const m = g.m;
  for (const a of [0xfe934, 0xfe938, 0xfe93c, 0xfe940]) g.setd(a, 0);
  let esi = S(GROUPS);
  for (let n = 0xf0; n > 0; n--, esi += GROUP) {
    if (m.u8(esi + 0x12) === 0 || m.u8(esi + 0x13) === 0xff) continue;
    const ebp = S(UNITS) + ((m.u8(esi + 0x13) * UNIT) & 0xffff);
    const t = m.u8(ebp + 0x31) & 3;
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    g.setb(0xfe934 + t, g.b(0xfe934 + t) + 1);
    const k = m.u8(ebp + 0x79);
    const base = k === 1 ? 0xfe938 : k === 2 ? 0xfe93c : 0xfe940;
    g.setb(base + t, g.b(base + t) + 1);
  }
}

// FUN_000425cd: per-team count of active producing buildings (0xfe944..)
function countBuildings(g) {
  const m = g.m;
  g.setd(0xfe944, 0);
  let esi = S(0x17c0d8);
  for (let n = 0x23; n > 0; n--, esi += 0x50) {
    if (m.u8(esi + 4) === 0xff) continue;
    const owner = m.u8(m.u32(esi + 0x1e) + 8);
    if (owner === 4) continue;
    if (m.u16(esi + 0x1c) === 0) continue;
    g.setb(0xfe944 + (owner & 3), g.b(0xfe944 + (owner & 3)) + 1);
  }
}

// FUN_00076665 (+ FUN_000766c0): group timers and member list compaction
function groupTimers(g) {
  const m = g.m;
  g.setw(0xd6a58, 0);
  let esi = S(GROUPS);
  for (let n = 0xf0; n > 0; n--, esi += GROUP) {
    if (m.u8(esi + 0x42) !== 0) m.w8(esi + 0x42, m.u8(esi + 0x42) - 1);
    let v = (m.u8(esi + 0x3d) - 1) & 0xff;
    if (v & 0x80) v = (v + 1) & 0xff; // DEC; JNS; INC
    m.w8(esi + 0x3d, v);
    let compact = false;
    let clear = false;
    if (m.u8(esi + 9) & 0x40) {
      if (m.u8(esi + 0x10) !== 0) {
        m.w8(esi + 0x10, m.u8(esi + 0x10) - 1);
        if (m.u8(esi + 0x10) === 0) compact = true;
      } else compact = true;
    } else if (m.u8(esi + 0x10) !== 0) {
      g.setw(0xd6a58, g.w(0xd6a58) + 1);
      m.w8(esi + 0x10, m.u8(esi + 0x10) - 1);
      if (m.u8(esi + 0x10) === 0) compact = true;
    } else clear = true;
    if (compact) {
      compactMembers(g, esi);
      m.w8(esi + 9, m.u8(esi + 9) & 0xbf);
      clear = true;
    }
    if (clear) {
      m.w8(esi + 0x3d, 0);
      m.w8(esi + 0x40, 0);
    }
  }
}

function compactMembers(g, grp) { // FUN_000766c0
  const m = g.m;
  const base = grp + 0x14;
  for (;;) {
    let ebx = -1;
    let moved = 0;
    for (let i = 0; i < 0x14; i++) {
      const p = base + i;
      const al = m.u8(p);
      if (al & 0x80) {
        if (ebx === -1) ebx = p;
        continue;
      }
      if (ebx === -1) continue;
      m.w8(ebx, al);
      m.w8(p, 0xff);
      const ebp = S(UNITS) + ((al * UNIT) & 0xffff);
      m.w8(ebp + 0x5c, (m.u8(ebp + 0x5c) - (p - ebx)) & 0xff);
      ebx = p;
      moved++;
    }
    if (!moved) return;
  }
}

// FUN_0009c15c
function clearBuildingMarks(g) {
  const m = g.m;
  let esi = S(0x17e734);
  for (let n = 0xf0; n > 0; n--, esi += 0x16) m.w8(esi + 0x10, m.u8(esi + 0x10) & 0xfe);
  g.setb(0x1fb3b0, 0xff);
  g.setd(0x1fb134, 0);
}

// FUN_0005f8ad do_robots
export function doRobots(g) {
  dropDeadWaypoints(g);
  g.setb(0x1396c1, 0);
  bucketUnits(g);
  bucketShots(g);
  bucketCritters(g);
  listRobots(g);
  countGroups(g);
  countBuildings(g);
  groupTimers(g);
  clearBuildingMarks(g);
  const m = g.m;
  let ebp = S(UNITS);
  g.setb(0xfe980, 0);
  for (let n = 0xf0; n > 0; n--, ebp += UNIT) {
    if (m.u8(ebp + 0x31) & 4) {
      updateUnit(g, ebp);
      if (m.s16(ebp + 0x32) >= 0xff) m.w16(ebp + 0x32, 0); // CMP word,0xff; JL (signed)
    }
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0x7f);
    g.setb(0xfe980, g.b(0xfe980) + 1);
  }
  g.setb(0x1f21bd, 0);
  g.setb(0xff377, 0);
}

// FUN_0005f92f: one unit's update (prologue, then the state handler table 0x1391f4, then
// the sprite-list tail 0x7b8cc).
export function updateUnit(g, ebp) {
  const m = g.m;
  g.setd(0xf3f84, 0xffffffff);
  if (m.u8(ebp + 0x35) === 0x3d) {
    const esi = S(0x1b188c) + 0x28 * m.u8(ebp + 0x36);
    if (m.u16(esi) === 0xffff) {
      m.w8(ebp + 0x35, 0);
      m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xe7);
      cover('state3dCleanup');
      membersUndo(g, ebp); // FUN_00063cbd
      membersDie(g, ebp); // FUN_00063c82
    }
  }
  if (m.u8(ebp + 0x79) === 3) setAnimTables(g, ebp);
  if (g.b(0x13bb44 + m.u8(ebp + 0x35)) < m.u16(ebp + 0x32)) m.w16(ebp + 0x32, 0); // CMP AX,[EBP+32]; JNC (unsigned)
  if (m.u8(ebp + 0xa5) !== 0) {
    m.w8(ebp + 0xa5, m.u8(ebp + 0xa5) - 1);
    g.setb(0x1396c1, 1);
    m.w8(ebp + 0x98, m.u8(ebp + 0x98) & 0xeb);
    const gr = S(0x1857ad) + m.u8(ebp + 0x5d) * GROUP;
    m.w8(gr, m.u8(gr) & 0xdf);
  }
  const c5c = m.u8(ebp + 0x5c);
  if (c5c !== 0) {
    const eax = S(GROUPS) + ((GROUP * m.u8(ebp + 0x5d)) & 0xffff);
    g.setd(0xf3f84, eax);
    if (c5c & 0x80) { // leader (0xff): JNS not taken
      let v = (m.u8(ebp + 0x6c) + 1) & 0xff;
      if (v === 0) v = 0xff;
      m.w8(ebp + 0x6c, v);
      if (m.u8(eax + 0x3f) !== 0) {
        m.w8(eax + 0x3f, m.u8(eax + 0x3f) - 1);
        if (m.u8(eax + 0x3f) === 0) groupRegroup(g, eax); // FUN_00076710
      }
      const v40 = m.u8(eax + 0x40);
      if (v40 !== 0 && !(v40 & 0x80)) {
        m.w8(eax + 0x40, v40 - 1);
        if (m.u8(eax + 0x40) === 0) groupTimer40(g, eax, ebp); // FUN_00046165 (ESI = EBP)
      }
      if (m.u8(eax + 0x3b) !== 0xff && m.u8(ebp + 0x35) !== 8 && m.u8(eax + 0x10) === 0 &&
          m.u8(ebp + 0x35) !== 5 && m.u8(ebp + 0x35) !== 0x13) {
        m.w8(eax + 0x3b, 0xff);
      }
    }
  }
  if (m.u8(ebp + 0x67) & 0x40) return;
  if (g.b(0xff374) !== 0) idleAnimation(g, ebp); // FUN_0005fa8e
  calcMapPosAndSpeed(g, ebp);
  let v78 = (m.u8(ebp + 0x78) - 1) & 0xff;
  if (v78 === 0xff) v78 = 0;
  m.w8(ebp + 0x78, v78);
  const st0 = m.u8(ebp + 0x35); // 0x5fa5f MOV BL,[EBP+0x35]
  const bl = orderStep(g, ebp); // FUN_0007a5c4
  const st = bl === undefined ? st0 : bl; // 0x5fa73 CALL [EBX*4 + 0x1391f4]
  const h = STATE_HANDLERS.get(st);
  if (!h) {
    // State 0x48 (FUN_00063f98: +0x32 + 1, at 9 FUN_0007979d with ESI = the object record) is never stored, and neither is a state above 0x4a (the table at 0x1391f4 has 0x4b entries;
    // the next dwords are the movement steppers' table) [static: tools/dev/state_writers.py, docs/re/NOTES.md "States 0x3c / 0x3f / 0x48 / 0x4b"]: only a corrupted saved game gives
    // a unit such a state. The ESI at the dispatch (0x5fa73) is not a fixed value: it is whatever the previous unit's sprite code left (oracle: --watch 0x7a5c4 shows another ESI
    // for every unit), so the handler's effect (FUN_0007979d's object record) is undefined.
    if (st >= 0x48) return g.crash({ undefined: { why: `Unit state 0x${st.toString(16)} is never stored by the game (state 0x48 would turn the unit into the vehicle of the object record that ESI points to).` },
      where: `unit state 0x${st.toString(16)} handler (0x${(g.d(0x1391f4 + st * 4) - 0x20f000).toString(16)})` });
    g.unsupported(g.d(0x1391f4 + st * 4) - 0x20f000, `unit state 0x${st.toString(16)} handler`);
    return;
  }
  h(g, ebp);
  if (m.u8(ebp + 0x67) & 0x20) {
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xdf);
    takeGroupOrder(g, ebp); // FUN_0007b659
  }
  appendUnitSprites(g, ebp);
}

// FUN_00046165 (EAX = the group, ESI = its leader): the "under attack" timer +0x40 ran out:
// +0x40 = 0x11; a leader with an attack order (+0x67 bit 7) speaks (FUN_00057a18 is a TEST of
// the non-zero EBP: ZF clear) a phrase of 0x115825 by a random unused bit of 7 ([0x10d2b9]);
// +0x40 = 0xff. Nothing while [0xf3f68] or a speech plays with [0x10cc12].
function groupTimer40(g, eax, esi) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  m.w8(eax + 0x40, 0x11);
  if (m.u8(esi + 0x67) & 0x80) {
    const [bit, used] = randomUnusedBit(g, 7, g.w(0x10d2b9)); // FUN_00046086
    g.setw(0x10d2b9, used);
    const phrase = m.u16(S(0x115825) + ((bit * 2) >>> 0));
    g.setd(0xf4174, esi);
    speechRequest(g, 4, phrase); // FUN_00043e70
  }
  m.w8(eax + 0x40, 0xff);
}

// state handlers (table at static 0x1391f4)
export const STATE_HANDLERS = new Map([
  [0, stateArrived], // FUN_00076e10
  [1, stateIdle], // FUN_00076eaf
  [0x33, stateVehicleGuard33], // FUN_00027b24
  [4, vehicleGuard], // FUN_0007674c (vehicles.js; table entry 4, guns placed in state 4 in levels 2+)
  [0x3a, stateVehicle3a], // FUN_00025124 (vehicles.js)
  [2, stateWalk], // FUN_00078f98
  [7, stateWalkBack], // FUN_000763c7
  [0x2a, stateTurn], // FUN_0006151b (unitorders.js)
  [0x25, stateAcknowledge], // FUN_000620eb (unitorders.js)
  [0x21, stateSalute], // FUN_00061fae (flags.js)
  [0x22, stateIdleToggle], // FUN_0006200e (idle.js)
  [0x23, stateIdleToggle], // FUN_00062047: the same bytes as FUN_0006200e
  [0x26, stateIdleHold], // FUN_00062116 (idle.js)
  [0x14, stateFire], // FUN_00075884 (combat.js)
  [0x15, stateRocket], // FUN_000759ec (combat.js)
  [0xf, stateWaitPath], // FUN_00076e64 (states.js)
  [5, stateAimedFire], // FUN_0007444c (engage.js)
  [0x39, stateRapidFire], // FUN_0007432f (engage.js)
  [0x31, stateGrenade], // FUN_00062b22 (engage.js)
  [0x42, stateGrenadeAt], // FUN_000758d0 (engage.js)
  [0x44, stateGoingDown], // FUN_00061818 (damage.js)
]);

register(0x5f8ad, doRobots);

// FUN_0005fa8e: idle soldiers (state 1) count +0x7a down and then pick an idle animation
const IDLE_TYPES = [0xf, 0x10, 0x12, 0x11, 3, 0];
function idleAnimation(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x35) !== 1) return;
  const k = m.u8(ebp + 0x79);
  if (k === 1 || k === 2) return;
  if (m.u8(ebp + 0x87) & 0x30) return;
  if (!IDLE_TYPES.includes(k)) return;
  if (m.u8(ebp + 0x7a) === 0 || g.w(0xf3d07) !== 0) return;
  m.w8(ebp + 0x7a, m.u8(ebp + 0x7a) - 1);
  if (m.u8(ebp + 0x7a) !== 0 || m.u8(ebp + 0x5c) === 0xff) return;
  m.w8(ebp + 0x7b, (rand(g, 0x5fb12) & 7) | 2);
  m.w8(ebp + 0x7c, 0);
  if (m.u8(ebp + 0x5c) === 0) return;
  const ax = rand(g, 0x5fb28) & 3; // the water starters preserve AX (PUSHAD)
  if (ax === 0 && waterIdle626ae(g, ebp)) return;
  if (ax !== 3 && waterIdle625ce(g, ebp)) return;
  if (ax !== 2 && waterIdle62757(g, ebp)) return;
  const grp = m.u8(ebp + 0x5d);
  if (grp === 0xff) return;
  let t = m.u8(S(GROUPS) + ((GROUP * grp) & 0xffff) + 0x41);
  if (t >= 5) t = 0;
  const fn = g.d(0x1395eb + t * 16 + (rand(g, 0x5fb85) & 3) * 4) - 0x20f000;
  const impl = IDLE_ANIMS.get(fn); // src/game/subsys/idle.js
  if (!impl) { g.unsupported(fn, 'idle animation (table 0x1395eb)'); return; }
  impl(g, ebp);
}

// FUN_00076710: the group's hold timer ran out: every member regroups (FUN_00077331) with
// group flag bit 0 set and bit 4 clear; the flags byte +9 is restored afterwards
function groupRegroup(g, grp) {
  const m = g.m;
  const saved = m.u8(grp + 9);
  m.w8(grp + 9, (saved | 1) & 0xef);
  for (let i = 0; i < 0x14; i++) {
    const idx = m.u8(grp + 0x14 + i);
    if (idx === 0xff) continue;
    regroup(g, S(UNITS) + ((idx * UNIT) & 0xffff));
  }
  m.w8(grp + 9, saved);
}
