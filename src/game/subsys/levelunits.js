// Unit states that levels 2..20 reach (table 0x1391f4 entries; static addresses): the wrappers of
// the vehicle update FUN_00057466 and of the gun body FUN_0007674c for the vehicle and gun types
// level 1 does not have (the bodies are src/game/subsys/vehicles.js), and the idle animation
// states of the group types other than level 1's.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { STATE_HANDLERS } from './robots.js';
import { vehicleGuard, vehicleUpdate } from './vehicles.js';
import { idleBlocked, feetOnWater, stateGather } from './idle.js';
import { stopUnit } from './orders.js';
import { findEnemyUnit } from './targeting.js';
import { directionTo } from './movement.js';
import { freeParticle } from './particles.js';
import { ducksTileset1 } from './random.js';
import { stateKind24 } from './kind24.js';
import { nearView, playSample } from './sound.js';
import { unitDies } from './damage.js';
import { TERRAIN_HANDLERS } from '../units.js';

function addState(st, f) {
  if (STATE_HANDLERS.has(st)) throw new Error(`unit state 0x${st.toString(16)} registered twice`);
  STATE_HANDLERS.set(st, f);
}

// entries 9 and 0xa: FUN_00057466 itself (vehicles of +0x30 = 6 start in state 9)
addState(9, vehicleUpdate);
addState(0xa, vehicleUpdate);

// FUN_00027b4f: state 0x34 (guns of +0x30 = 0x17), as FUN_00027b24 (0x33) with 0x34
addState(0x34, (g, ebp) => {
  const m = g.m;
  m.w8(ebp + 0x35, 4);
  vehicleGuard(g, ebp);
  if (m.u8(ebp + 0x35) !== 4) return;
  m.w8(ebp + 0x35, 0x34);
  const dl = (0x64 - m.u8(m.u32(ebp + 8) + 0x20)) & 0xff;
  m.w8(ebp + 0x32, m.u8(ebp + 0x78) === dl ? 1 : 0);
});

// FUN_00027b10: state 0x32 (FUN_0007674c in state 4, then 0x32 again if it is still 4)
addState(0x32, (g, ebp) => {
  const m = g.m;
  m.w8(ebp + 0x35, 4);
  vehicleGuard(g, ebp);
  if (m.u8(ebp + 0x35) === 4) m.w8(ebp + 0x35, 0x32);
});

// 0x25143 / 0x25151 / 0x25135: states 0x35 / 0x36 / 0x37 (vehicles of +0x30 = 0x19, 0x1e, ...):
// state 9 during FUN_00057466, then the state again (also over what the update set)
for (const st of [0x35, 0x36, 0x37]) {
  addState(st, (g, ebp) => {
    g.m.w8(ebp + 0x35, 9);
    vehicleUpdate(g, ebp);
    g.m.w8(ebp + 0x35, st);
  });
}

// ---- idle animation states of the group types 1..4 (rows of the starter table 0x1395eb,
// src/game/subsys/idle.js); each ends with FUN_000775fd (stand) when FUN_0006149e objects or
// its repeat count +0x7b bits 0..2 runs out

// repeat count +0x7b bits 0..2: false (stand) when 0, else counted down
function repeat(m, ebp) {
  const c = m.u8(ebp + 0x7b) & 7;
  if (c === 0) return false;
  m.w8(ebp + 0x7b, (m.u8(ebp + 0x7b) & 0xf8) | ((c - 1) & 0xff));
  return true;
}

// FUN_0006154b: state 0x1a. While +0x7f runs (1..7) an overlay sprite 0x164 + n is listed at
// (x - 1, y + 1 - 2n) in the object list [0xf4010] (full: [0x1c4c6c] = 1); on 0xfe91b = 0 passes
// the frame +0x32 runs to 0xa (at 6 the overlay starts), then +0x7d counts down, reloaded with
// (rand & 0xf) + 0x19, and the animation repeats
addState(0x1a, (g, ebp) => {
  const m = g.m;
  const n = m.u16(ebp + 0x7f);
  if (n !== 0) {
    const ax = (m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60)) & 0xffff;
    const bx = (m.u16(ebp + 0x2e) + 1 - n - n - g.w(0xf3f64)) & 0xffff;
    const cx = (n + 0x164) & 0xffff;
    if (g.b(0x1c4c6c) !== 0 || (g.d(0xf4010) | 0) >= S(0xf55f8) || !((g.d(0xf401c) | 0) < S(0xf68ba))) {
      g.setb(0x1c4c6c, 1);
    } else {
      const edi = g.d(0xf4010);
      m.w16(edi, ax);
      m.w16(edi + 2, bx);
      m.w16(edi + 4, cx);
      m.w16(edi + 6, 0);
      g.setd(0xf4010, edi + 8);
      const v = (n + 1) & 0xffff;
      m.w16(ebp + 0x7f, v === 8 ? 0 : v);
    }
  }
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  if (m.u8(ebp + 0x32) === 6 && m.u16(ebp + 0x7f) === 0) m.w16(ebp + 0x7f, 1);
  if (m.u8(ebp + 0x32) !== 0xa) { m.w8(ebp + 0x32, m.u8(ebp + 0x32) + 1); return; }
  m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
  if (m.u8(ebp + 0x7d) !== 0) return;
  m.w8(ebp + 0x7d, ((rand(g, 0x61621) & 0xf) + 0x19) & 0xff);
  if (!repeat(m, ebp)) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x32, 0);
});

// FUN_0006164c: state 0x1b (frames to 9, then +0x7d from (rand & 0xf) + 0x14; repeats from 6)
addState(0x1b, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  if (m.u8(ebp + 0x7d) === 0) {
    m.w8(ebp + 0x32, m.u8(ebp + 0x32) + 1);
    if (m.u8(ebp + 0x32) !== 9) return;
    m.w8(ebp + 0x7d, ((rand(g, 0x61670) & 0xf) + 0x14) & 0xff);
  }
  m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
  if (m.u8(ebp + 0x7d) !== 0) return;
  if (!repeat(m, ebp)) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x32, 6);
});

// FUN_0006169c: state 0x1c (frames 0/1 wait +0x7d, reloaded (rand & 0xf) + 0xa; up to 5)
addState(0x1c, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  const f = m.u8(ebp + 0x32);
  if (f === 0 || f === 1) {
    m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
    if (m.u8(ebp + 0x7d) !== 0) return;
    m.w8(ebp + 0x7d, ((rand(g, 0x616c4) & 0xf) + 0xa) & 0xff);
  }
  m.w8(ebp + 0x32, m.u8(ebp + 0x32) + 1);
  if (m.s8(ebp + 0x32) < 5) return;
  if (!repeat(m, ebp)) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x7d, 0xa);
});

// FUN_00061959: state 0x1d (frames to 3, then +0x7d from (rand & 0xf) + 0xa; repeats from 2)
addState(0x1d, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  if (m.u8(ebp + 0x32) !== 3) { m.w8(ebp + 0x32, m.u8(ebp + 0x32) + 1); return; }
  m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
  if (m.u8(ebp + 0x7d) !== 0) return;
  m.w8(ebp + 0x7d, ((rand(g, 0x6197e) & 0xf) + 0xa) & 0xff);
  if (!repeat(m, ebp)) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x32, 2);
});

// FUN_00061ea6: state 0x1f (looking around: +0x7f steps 0..3, the frame = facing & 6 times 1.5
// plus the step; with +0x7d <= 0xa an enemy unit in the looked-at direction within range +4 makes
// the unit turn to it, FUN_00062935)
addState(0x1f, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (m.u8(ebp + 0x7d) <= 0xa) {
    let al = m.u8(ebp + 0x7f);
    if (al === 3) al = 1;
    al = (al - 1) & 0xff;
    const cl = m.u8(ebp + 0x6f);
    m.w8(ebp + 0x6f, cl | 8);
    const r = findEnemyUnit(g, ebp, al);
    m.w8(ebp + 0x6f, cl);
    if (r.dh !== 0xff) {
      if (r.dl === null) { g.unsupported(0x61eda, 'DL of an early exit of FUN_00077515 compared (unknown)'); return; }
      if (!(r.dl > m.u8(ebp + 4))) {
        const esi = S(0x162e54) + ((0xb8 * r.dh) & 0xffff);
        const dir = directionTo(m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), m.u16(esi + 0x2c), m.u16(esi + 0x2e));
        turnToEnemy62935(g, ebp, dir);
        return;
      }
    }
  }
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  if (m.u8(ebp + 0x7d) !== 0) { m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1); return; }
  const f = m.u8(ebp + 0x39) & 6;
  m.w8(ebp + 0x39, f);
  let al = (f + (f >> 1)) & 0xff;
  const step = (m.u8(ebp + 0x7f) + 1) & 3;
  m.w8(ebp + 0x7f, step);
  if (step === 0 || step === 2) m.w8(ebp + 0x7d, 0x14);
  al = (al + (step === 3 ? 1 : step)) & 0xff;
  m.w8(ebp + 0x32, al);
  if (step !== 0) return;
  if (!repeat(m, ebp)) stopUnit(g, ebp);
});

// FUN_00062935: turn towards direction AL (state 0x2a to [0x139556 + AL], then 0x29), unless the
// unit stands on water or is a gun / vehicle (+0x79 = 2 / 1)
function turnToEnemy62935(g, ebp, eax) {
  const m = g.m;
  if (feetOnWater(g, ebp)) return;
  const k = m.u8(ebp + 0x79);
  if (k === 2 || k === 1) return;
  const al = eax & 7;
  m.w8(ebp + 0x7f, al);
  m.w8(ebp + 0x86, g.b(0x139556 + al));
  m.w8(ebp + 0x7c, 0);
  m.w8(ebp + 0x32, 0);
  m.w8(ebp + 0x85, 0x29);
  m.w8(ebp + 0x35, 0x2a);
  m.w8(ebp + 0x7d, 0x14);
}

// FUN_00062200: state 0x2b (frames up to (facing & 0xe) * 1.5 + 2, then +0x7d counts to 0)
addState(0x2b, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  const a = m.u8(ebp + 0x39) & 0xe;
  const bl = (a + (a >> 1) + 2) & 0xff;
  if (m.u8(ebp + 0x32) !== bl) { m.w8(ebp + 0x32, m.u8(ebp + 0x32) + 1); return; }
  if (m.u8(ebp + 0x7d) === 0) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x7d, m.u8(ebp + 0x7d) - 1);
});

// FUN_000621b3: state 0x2d (frame toggles 0/1; stands when (rand & 0xff) <= 0x10)
addState(0x2d, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  m.w8(ebp + 0x32, (m.u8(ebp + 0x32) + 1) & 1);
  if ((rand(g, 0x621cf) & 0xff) > 0x10) return;
  stopUnit(g, ebp);
});

// FUN_000618ee: state 0x45. With +0x7d = 0 the frame +0x32 counts up to 4, then a particle
// (FUN_0006bd38) at the unit and it stands (FUN_000775fd); else the frame toggles 0/1 while
// +0x7d counts down (at 6: FUN_00086179 at (x + 0x10, y + 0x38), ECX = 0; at 0: frame 2).
addState(0x45, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  if (idleBlocked(g, ebp)) { stopUnit(g, ebp); return; }
  if (m.u8(ebp + 0x7d) === 0) {
    const f = (m.u8(ebp + 0x32) + 1) & 0xff;
    m.w8(ebp + 0x32, f);
    if (f !== 4) return;
    particle6bd38(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    stopUnit(g, ebp);
    return;
  }
  m.w8(ebp + 0x32, (m.u8(ebp + 0x32) + 1) & 1);
  const c = (m.u8(ebp + 0x7d) - 1) & 0xff;
  m.w8(ebp + 0x7d, c);
  if (c === 0) { m.w8(ebp + 0x32, 2); return; }
  if (c !== 6) return;
  ducksTileset1(g, (m.u16(ebp + 0x2c) + 0x10) & 0xffff, (m.u16(ebp + 0x2e) + 0x38) & 0xffff, 0);
});

// FUN_0006bd38: one particle (FUN_0006c651) at (ax - 0xa0, bx - 0x5c): sprite set 0xc, image
// 0xdd1, +0x1a = 0xa, motion (0, 0xe, -1), steps 1 / 3, life 0x226, routine 0x6c05a, +0x20 =
// (rand & 0x3f) - 0x20
function particle6bd38(g, ax, bx) {
  const m = g.m;
  const ebp = freeParticle(g);
  if (ebp === null) return;
  m.w16(ebp, 0);
  m.w16(ebp + 2, 0);
  m.w16(ebp + 4, 0);
  m.w16(ebp + 6, ax - 0xa0);
  m.w16(ebp + 8, bx - 0x5c);
  m.w8(ebp + 0x18, 0xc);
  m.w8(ebp + 0x1b, 0);
  m.w16(ebp + 0x1c, 0xdd1);
  m.w8(ebp + 0x1a, 0xa);
  m.w8(ebp + 0xf, 0);
  m.w8(ebp + 0x23, 0);
  m.w8(ebp + 0x10, 0);
  m.w8(ebp + 0x11, 0);
  m.w16(ebp + 0x20, 0);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0x19, 0);
  m.w8(ebp + 0xa, 0);
  m.w8(ebp + 0xb, 0xe);
  m.w8(ebp + 0xc, 0xff);
  m.w8(ebp + 0xd, 1);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x12, 0x226);
  m.w16(ebp + 0x20, (rand(g, 0x6bdc0) & 0x3f) - 0x20);
  m.w16(ebp + 0x1e, 0);
}

// FUN_000619a9: state 0x19, the gathering (src/game/subsys/idle.js)
addState(0x19, stateGather);

// FUN_0002515f: state 0x3b, units of kind 0x24 (src/game/subsys/kind24.js)
addState(0x3b, stateKind24);

// FUN_00061818: state 0x44, a soldier going under in deep water (after the turn state 0x2a of
// the drowning start in the sprite producer): on even passes ([0xfe91b] = 0) the frame +0x32
// counts up; at frame 8 (jungle planet, LEVELS.DAT +0x6e = 4: 0xa) near the view (FUN_00082d00)
// [0x134471] = 0xff, or the channel of sample 0x67 with [0x13446b]; at frame 0xe (jungle 0x11)
// the unit dies (FUN_00060a52 with [0xff334] = 1: no remains)
addState(0x44, (g, ebp) => {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  m.w8(ebp + 0x32, m.u8(ebp + 0x32) + 1);
  const jungle = g.b(0xd2402 + ((0xf0 * g.b(0xf3d63)) & 0xffff)) === 4;
  const f = m.u8(ebp + 0x32);
  if (f === (jungle ? 0xa : 8) && nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x67) & 0xff);
  }
  if (f === (jungle ? 0x11 : 0xe)) {
    g.setb(0xff334, 1);
    unitDies(g, ebp); // FUN_00060a52 (EDI = EBP)
    g.setb(0xff334, 0);
  }
});

// Terrain handlers of table 0x13b624 that only mark or count (src/game/units.js
// TERRAIN_HANDLERS): 0x782da (class 0x67), 0x78327 (0x68), 0x7832a (0x69): SUB AL,AL; RET.
// 0x78381 (0x6e): +0x67 bit 2 and [0x1396ab] = 0. 0x78351 (0x6d, lava / deadly ground): +0x67 bit 2,
// the counter +0x8c (cleared by calcMapPosAndSpeed on any other class) goes up; above 0xc8 (signed)
// the unit dies (FUN_00060a52 with [0x1396ab] = 1). [static; 0x78381 reached by level 12 pass 2173]
for (const fn of [0x782da, 0x78327, 0x7832a]) TERRAIN_HANDLERS.set(fn, () => {});
TERRAIN_HANDLERS.set(0x78381, (g, ebp) => {
  g.m.w8(ebp + 0x67, g.m.u8(ebp + 0x67) | 4);
  g.setb(0x1396ab, 0);
});
TERRAIN_HANDLERS.set(0x78351, (g, ebp) => {
  const m = g.m;
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 4);
  m.w16(ebp + 0x8c, m.u16(ebp + 0x8c) + 1);
  if (((m.u16(ebp + 0x8c) << 16) >> 16) > 0xc8) {
    g.setb(0x1396ab, 1);
    unitDies(g, ebp);
    g.setb(0x1396ab, 0);
  }
});
// 0x7832d (class 0x6c): the scan FUN_00078659 of the 0x23 records at 0x17c0d8 compares only; its CF
// leads to FUN_0007838f (RET), so the handler just sets [0xf40c0] = 0x81 (not for the spare unit). [static]
TERRAIN_HANDLERS.set(0x7832d, (g, ebp) => {
  if (ebp !== S(0x16dad4)) g.setd(0xf40c0, 0x81);
});
