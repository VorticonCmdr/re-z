// Level-start unit spawning: ZED.EXE FUN_0004f7c0 and callees (static addresses in comments).
// Translated close to the original control flow; register arguments become parameters and
// CF-signalled failure becomes a `null`/`false` return. Paths the start-of-level spawn never
// takes (reinforcements: 0xff37b != 0, multiplayer: 0xfe91e != 0) stop via g.unsupported().
import { newGroup } from './subsys/board.js';
import { S } from './memory.js';
import { rand } from './core.js';
import { updateMapPosition } from './units.js';
import { dropChains } from './subsys/movement.js';

const UNITS = 0x162e54; // unit table (static); records of 0xB8 bytes
const UNIT_SIZE = 0xb8;
const GROUPS = 0x1857a4; // squad/group table (static); records of 0x48 bytes

const b8 = (v) => v & 0xff;
// index of the roster entry being processed: (-[ff201] - 1 + [ff209]) & 0xff
const rosterIndex = (g) => b8(b8(-g.b(0xff201)) - 1 + g.b(0xff209));

// FUN_0004f7c0: spawn both teams' starting forces from the rosters at 0xfe98b/0xfea7b.
export function spawnStartingForces(g) {
  g.setb(0xff20d, 2);
  g.setb(0xff203, 1);
  g.setb(0xff206, 1);
  // CALL 0x4ff78 is a bare RET
  const level = g.b(0xf3d63);
  if (g.b(0xfe91e) !== 0 && g.b(0xf3d7f) > 2) {
    g.unsupported(0x4f8c4, 'multiplayer (3-4 player) start spawn');
    return;
  }
  // team 0
  g.setd(0x136350, g.d(0x13601c + level * 4) - 4);
  g.setb(0xff201, 0);
  g.setb(0xff202, 0);
  g.setb(0xff209, 0);
  g.setw(0xf3df1, g.w(0xf3d1f));
  g.setw(0xf3df3, g.w(0xf3d21));
  g.setb(0xff20a, 0);
  g.setd(0xf3f88, S(0x162e54));
  g.setd(0x136358, 0);
  spawnRoster(g, 0, 0x78);
  // team 1
  g.setd(0x136350, g.d(0x1360e8 + level * 4) - 4);
  g.setb(0xff201, 0);
  g.setb(0xff202, 0);
  g.setb(0xff209, 0x78);
  g.setw(0xf3df1, g.w(0xf3d1b));
  g.setw(0xf3df3, g.w(0xf3d1d));
  g.setb(0xff20a, 1);
  g.setd(0xf3f88, S(0x162f0c));
  g.setd(0x136358, 0);
  spawnRoster(g, 0x78, 0x78);
}

// FUN_0004fad4: walk `count` roster bytes starting at index `start`.
function spawnRoster(g, start, count) {
  g.setd(0x13634c, 0);
  let esi = start;
  for (let ecx = count; ecx > 0; ecx--, esi++) {
    if (g.b(0xfe98b + esi) === 0xff) continue;
    g.setb(0xff37b, 0);
    g.setb(0x1396e4, 0);
    spawnRosterEntry(g, esi, ecx);
  }
}

// FUN_0004fb02 for a produced item (FUN_00041aa6 with [0xff37b] = 1): ESI (the caller's: the
// building type record) is only stored; returns false on failure (CF)
export function spawnProduced(g, esi, eax) {
  g.setd(0x136354, esi);
  if (g.b(0x1396e4) !== 0) { // 0x4fb49: a placed gun (FUN_000472f8): FUN_0004ffdb, +0xa5 = 0
    selectRobotType(g, esi, 0, eax);
    const ebp = spawnVehicle(g);
    if (ebp === null) { g.unsupported(0x4fb53, 'placed gun: FUN_0004ffdb failed (EBP unset)'); return false; }
    g.m.w8(ebp + 0xa5, 0);
    return true;
  }
  selectRobotType(g, esi, 0, eax);
  return spawnSquad(g) !== false;
}

// FUN_0004fb02
function spawnRosterEntry(g, esi, ecx) {
  g.setd(0x136354, esi);
  let vehicle = false;
  if (g.b(0x1396e4) !== 0) vehicle = true;
  else if (g.b(0xff37b) === 0) {
    const cls = g.b(0xfea7b + esi);
    if (cls === 2 || cls === 4 || cls === 5 || cls === 6) vehicle = true;
  }
  selectRobotType(g, esi, ecx);
  if (vehicle) {
    const ebp = spawnVehicle(g);
    if (ebp !== null) g.m.w8(ebp + 0xa5, 0);
  } else {
    spawnSquad(g);
  }
}

// FUN_0004ff79: point 0xf4194 at the roster entry's 0x52-byte type record (ROBOTS.DAT
// at [0xf3f94] + 0x4650) and set the roster position bookkeeping 0xff201/0xff202.
function selectRobotType(g, esi, ecx, eax = 0) {
  if (g.b(0xff37b) !== 0) {
    // 0x4ff82: a produced item: the type record of item AL, 0xff201 = -(AL + 1)
    const al = eax & 0xff;
    g.setd(0xf4194, ((al * 0x52) + g.d(0xf3f94) + 0x4650) >>> 0);
    g.setb(0xff201, b8(-b8(al + 1)));
    g.setb(0xff202, 0);
    return;
  }
  let al = 0x78;
  if (g.b(0xfe91e) !== 0 && g.w(0xf3d7f) > 2) al = 0x3c;
  al = b8(al - ecx);
  const ax = (g.b(0xfe98b + esi) * 0x52) & 0xffff; // IMUL AX,AX,0x52 (AH = 0)
  g.setd(0xf4194, (ax + g.d(0xf3f94) + 0x4650) >>> 0);
  g.setb(0xff201, b8(-b8(al + 1)));
  g.setb(0xff202, 0);
}

// type record -> class descriptor: ROBOTS.DAT base + 0x55f0 + 0x2a * [base + 0x2c*t + 0x22]
function classDescriptor(g, typeRec, wordIndex) {
  const base = g.d(0xf3f94);
  const t = wordIndex ? g.m.u16(typeRec + 0x1c) : g.m.u8(typeRec + 0x1c);
  const e = (((t * 0x2c) & 0xffff) + base) >>> 0; // IMUL AX,AX,0x2c / MUL byte: 16-bit product
  return (g.m.u8(e + 0x22) * 0x2a + 0x55f0 + base) >>> 0;
}

// FUN_0004fb5b: spawn the members of a squad roster entry (leader first).
function spawnSquad(g) {
  for (;;) {
    const esi = g.d(0xf4194);
    const al = g.b(0xff202);
    if (al === 0x15) return finishRosterEntry(g);
    const ebx = (esi + al * 2) >>> 0;
    if (g.m.u16(ebx + 0x1c) === 0xffff) return finishRosterEntry(g);
    // in-place rename of the "Flamer" type to "Pyros" (original quirk, data patch)
    if (g.m.u32(ebx + 2) === 0x6d616c46 && g.m.u16(ebx + 6) === 0x7265) {
      g.m.w32(ebx + 2, 0x6f727950);
      g.m.w8(ebx + 6, 0x73);
      g.m.w8(ebx + 7, 0);
    }
    if (al === 0) {
      g.setd(0x136350, g.d(0x136350) + 4);
      const [x, y] = squadPosition(g);
      const r = createAndGroup(g, x, y);
      if (!r) return false;
      const { edi } = r;
      const v = g.m.u8(ebx + 1);
      g.m.w8(edi + 8, v);
      g.m.w8(edi + 0x3c, v);
      if (g.b(0xff37b) !== 0) g.m.w8(edi + 8, 0xff);
      g.m.w8(edi + 0x41, g.m.u8(ebx + 0x48));
      if (!initUnitClass(g, r.ebp)) return false;
      g.setb(0xff202, g.b(0xff202) + 1);
      continue;
    }
    // follower
    const dl = g.m.u8(classDescriptor(g, g.d(0xf4194), false) + 1);
    if (dl === 0xa || dl === 0xe) {
      // 0x4fc84 / 0x4fcca: gun emplacement members placed off-map at 10000,10000
      const r = spawnFollower(g);
      if (!r) return false;
      const ebp = r.ebp;
      g.m.w8(ebp + 0x35, 0x3e);
      g.m.w8(ebp + 0x87, g.m.u8(ebp + 0x87) | 0x20);
      g.m.w16(ebp + 0x2c, 0x2710);
      g.m.w16(ebp + 0x2e, 0x2710);
      g.m.w8(ebp + 0x30, 4);
      g.m.w8(ebp + 0x79, 0);
      const gun = firstFreeGunType(g);
      g.m.w32(S(GROUPS + 4) + 0x48 * g.m.u8(ebp + 0x5d), gun);
      g.setb(0xff202, g.b(0xff202) + 1);
      continue;
    }
    let [x, y] = squadPosition(g);
    if (g.b(0xff37b) === 0) [x, y] = followerOffset(g, x, y);
    const r = createAndGroup(g, x, y);
    if (!r) return false;
    if (!initUnitClass(g, r.ebp)) return false;
    g.setb(0xff202, g.b(0xff202) + 1);
  }
}

// position offset of squad member n: x += (n & 3) * 4, y += n & 0xfc (16-bit adds)
function followerOffset(g, x, y) {
  const n = g.b(0xff202);
  return [(x + ((n & 3) << 2)) & 0xffff, (y + (n & 0xfc)) & 0xffff];
}

// FUN_0004fd8b
function spawnFollower(g) {
  let [x, y] = squadPosition(g);
  if (g.b(0xff37b) === 0) [x, y] = followerOffset(g, x, y);
  const r = createAndGroup(g, x, y);
  if (!r) return null;
  if (!initUnitClass(g, r.ebp)) return null;
  return r;
}

// 0x4fd10: roster entry done
function finishRosterEntry(g) {
  if (g.b(0xff37b) === 0) {
    const al = g.b(0xff201);
    g.setb(0xff201, 1);
    g.setb(0xfe98b + b8(b8(-al) - 1 + g.b(0xff209)), 0xff);
  }
  return true;
}

// FUN_0004fd3d: first type record (of 32, from ROBOTS.DAT + 0x4650, stride 0x52) whose class
// descriptor byte +1 is zero; falls back to the first record.
function firstFreeGunType(g) {
  let esi = (g.d(0xf3f94) + 0x4650) >>> 0;
  for (let ecx = 0x20; ecx > 0; ecx--, esi += 0x52) {
    const base = g.d(0xf3f94);
    const e = (g.m.u8(esi + 0x1c) * 0x2c + base) >>> 0;
    const c = (g.m.u8(e + 0x22) * 0x2a + base + 0x55f0) >>> 0;
    if (g.m.u8(c + 1) === 0) return esi;
  }
  return (g.d(0xf3f94) + 0x4650) >>> 0;
}

// FUN_0004fdc2: spawn position for the current roster entry.
function squadPosition(g) {
  if (g.b(0xff37b) !== 0) return [g.w(0xf3f43), g.w(0xf3f45)];
  g.setw(0x136360, 0);
  g.setw(0x136362, 0);
  const bl0 = b8(b8(-g.b(0xff201)) - 1);
  const esi = b8(bl0 + g.b(0xff209));
  if (g.b(0xfe91e) === 0 && g.b(0xff209) === 0x78) {
    // 0x4ff15: team 1 in single player: position from the building table 0x17e61a
    g.setw(0x136360, 0);
    g.setw(0x136362, 0xfff8);
    const c = g.b(0xfea7b + esi);
    if (!(c === 4 || c === 5 || c === 6)) {
      g.setw(0x136360, 0);
      g.setw(0x136362, 0);
    }
    const bl = bl0 & 0xff; // MUL BL with BL = roster offset (not masked to 3 on this path)
    const rec = S(0x17e61a) + 0xa * bl;
    return [(g.m.u16(rec + 2) + g.w(0x136360)) & 0xffff, (g.m.u16(rec + 4) + g.w(0x136362)) & 0xffff];
  }
  const cls = g.b(0xfea7b + esi);
  if (cls === 2) return startSlotPosition(g);
  g.setw(0x136360, 0xfffe);
  g.setw(0x136362, 0xfff8);
  if (cls === 4 || cls === 5 || cls === 6) return startSlotPosition(g);
  g.setw(0x136360, 0);
  g.setw(0x136362, 0);
  const p = g.d(0x136350);
  return [(g.m.u16(p) + g.w(0xf3df1)) & 0xffff, (g.m.u16(p + 2) + g.w(0xf3df3)) & 0xffff];
}

// 0x4fe7e: vehicle/gun start slots from the per-level letter tables
function startSlotPosition(g) {
  const team = g.b(0xff20a);
  const table = (g.b(0xfe91e) !== 0 && team !== 0 && team !== 2) ? 0x10d29f : 0x10d299;
  if (table === 0x10d29f) g.unsupported(0x4fe99, 'multiplayer start slot table');
  const idx = (6 * g.b(0xf3d63) + g.d(0x13634c)) >>> 0;
  const letter = b8(g.b(0x10d0ad + idx) - 0x41);
  const al = (b8(g.b(table + letter) - 0x41) << 2) & 0xff;
  const eax = ((idx & ~0xff) | al) >>> 0; // only AL was replaced; upper EAX bits stay from 6*level+n
  let x = (g.w(0x135244 + eax) + g.w(0xf3df1) + g.w(0x136360)) & 0xffff;
  let y = (g.w(0x135246 + eax) + g.w(0xf3df3) + g.w(0x136362)) & 0xffff;
  g.setd(0x13634c, g.d(0x13634c) + 1);
  return [x, y];
}

// FUN_000504bf: create the unit and attach it to its squad (FUN_00076588).
function createAndGroup(g, x, y) {
  const ebp = createRobot(g, x, y);
  if (ebp === null) return null;
  g.m.w8(ebp + 0x30, 4);
  const unitIndex = ((ebp - S(UNITS)) / UNIT_SIZE) & 0xff; // DIV BL -> AL
  let edi;
  if (g.b(0xff37b) !== 0) {
    // 0x5053a: a produced squad: the first unit leads a new group (FUN_00076278, CF ignored),
    // the others join the group [0xf3f7c]
    if (g.b(0xff202) === 0) {
      if (!newGroup(g, ebp)) return null;
    } else {
      const grp = Math.floor(((g.d(0xf3f7c) - S(GROUPS)) & 0xffff) / 0x48) & 0xff; // DIV BL
      const r = joinGroup(g, unitIndex, grp);
      if (!r) {
        g.unsupported(0x5056c, 'produced unit: group join failed (stale ESI)');
        return null;
      }
      g.m.w8(r.esi + 0x3f, 4);
    }
    edi = g.d(0xf3f7c);
  } else {
    const r = joinGroup(g, unitIndex, rosterIndex(g));
    if (!r) {
      g.unsupported(0x504f3, 'group join failed (original ignores CF and writes through a stale ESI)');
      return null;
    }
    edi = r.edi;
    g.m.w8(r.esi + 0x3f, 4);
    g.setd(0xf3f7c, edi);
  }
  countUnit(g, ebp);
  g.m.w8(ebp + 0x6f, g.m.u8(ebp + 0x6f) & 0xef);
  if (g.b(0xff20a) === 0) {
    g.m.w8(ebp + 0x39, 0);
    g.m.w8(ebp + 0x6f, g.m.u8(ebp + 0x6f) & 0xef);
    return { ebp, edi };
  }
  if (g.b(0xfe91e) === 0 && g.b(0xf3f39) !== 0 && (g.m.u8(ebp + 0x31) & 3) === 1) {
    g.m.w8(ebp + 0x6f, g.m.u8(ebp + 0x6f) | 0x10);
  }
  return { ebp, edi };
}

// FUN_00050575: per-team unit counter at 0xfe920
function countUnit(g, ebp) {
  const t = g.m.u8(ebp + 0x31) & 3;
  g.setb(0xfe920 + t, g.b(0xfe920 + t) + 1);
}

// FUN_00076588: attach unit `unitIndex` to group `grp` (BL). Returns {edi, esi} or null (CF).
function joinGroup(g, unitIndex, grp) {
  if (grp === 0xff) return null;
  const edi = S(GROUPS) + 0x48 * grp;
  const ebp = S(UNITS) + UNIT_SIZE * unitIndex;
  g.m.w8(ebp + 0x5d, grp);
  if (g.m.u8(edi + 0x12) === 0) {
    g.m.w8(ebp + 0x5c, 0xff);
    g.m.w8(edi + 0x13, unitIndex);
    g.m.w8(edi + 0x12, g.m.u8(edi + 0x12) + 1);
    g.m.w16(edi + 0xa, 0);
    g.m.w8(edi + 0x11, 0);
    g.m.w8(edi + 0x3d, 0);
    g.m.w8(edi + 0x3b, 0xff);
    g.m.w32(edi + 0xc, 0xffffffff);
    g.m.w8(edi + 0x3a, 0);
    g.m.w8(ebp + 0xb1, g.m.u8(ebp + 0xb1) & 0xfe);
    setGroupOrderWord(g, ebp);
    g.m.w32(edi + 4, 0);
    g.m.w8(edi + 0x42, 0);
    g.m.w8(edi + 0x43, 0);
    g.m.w32(edi, g.d(0xf4194));
    return { edi, esi: edi };
  }
  if (g.m.u8(edi + 0x12) >= 0x15) return null; // JL on a byte compare (signed)
  // first free (0xff) member slot of 22 at +0x13
  let k = 0;
  while (k < 0x16 && g.m.u8(edi + 0x13 + k) !== 0xff) k++;
  if (k === 0x16) return null; // REPNE SCASB exhausted (JCXZ)
  const cl = 0x16 - (k + 1) - 1; // CX after the scan, then DEC CL
  g.m.w8(edi + 0x13 + k, unitIndex);
  g.m.w8(edi + 0x12, g.m.u8(edi + 0x12) + 1);
  g.m.w8(ebp + 0x5c, b8(0x14 - cl));
  return { edi, esi: edi };
}

// FUN_00069da3 + FUN_00069dbe: order word 0xabb/0xacb into +0xa3 of the unit and, for a
// leader, of every member listed in its group.
export function setGroupOrderWord(g, ebp) {
  const bx = (g.m.u8(ebp + 0xb1) & 1) ? 0xacb : 0xabb;
  g.m.w16(ebp + 0xa3, bx);
  if (g.m.u8(ebp + 0x5c) !== 0xff) return;
  const list = S(GROUPS) + 0x48 * g.m.u8(ebp + 0x5d) + 0x13;
  for (let i = 0; i < 0x15; i++) {
    const u = g.m.u8(list + i);
    if (u !== 0xff) g.m.w16(S(0x162ef7) + UNIT_SIZE * u, bx);
  }
}

// FUN_0004fab8: first inactive unit slot of 240
function freeUnitSlot(g) {
  let ebp = S(UNITS);
  for (let i = 0; i < 0xf0; i++, ebp += UNIT_SIZE) if ((g.m.u8(ebp + 0x31) & 4) === 0) return ebp;
  return null;
}

// FUN_00050582 create_robot: allocate and initialise a unit record at (x, y).
export function createRobot(g, x, y) {
  const r = createRobotRegs(g, x, y);
  return r ? r.ebp : null;
}

// create_robot returning EBP and the ESI it leaves behind (the robot class record), which
// FUN_00062f31 consumes on the vehicle path.
function createRobotRegs(g, x, y) {
  const m = g.m;
  const ebp = freeUnitSlot(g);
  if (ebp === null) return null;
  m.fill(ebp, UNIT_SIZE, 0);
  let esi = g.d(0xf4194);
  const t = m.u16(esi + 0x1c + 2 * g.b(0xff202));
  m.w8(ebp + 0x5e, t & 0xff);
  esi = (((t * 0x2c) & 0xffff) + g.d(0xf3f94)) >>> 0; // IMUL AX,AX,0x2c (16-bit)
  const v1d = m.u8(esi + 0x1d);
  m.w8(ebp + 3, v1d); m.w8(ebp + 2, v1d); m.w8(ebp + 0x3f, v1d); m.w8(ebp + 0x3e, v1d);
  const v1f = m.u8(esi + 0x1f);
  m.w8(ebp + 7, v1f); m.w8(ebp + 6, v1f);
  m.w16(ebp + 0xa1, m.u16(esi + 2));
  const v20 = m.u8(esi + 0x20);
  m.w8(ebp + 0x3b, v20); m.w8(ebp + 0x3a, v20);
  const v1c = m.u8(esi + 0x1c);
  m.w8(ebp + 1, v1c); m.w8(ebp, v1c);
  const v1e = m.u8(esi + 0x1e);
  m.w8(ebp + 5, v1e); m.w8(ebp + 4, v1e);
  m.w8(ebp + 0x77, m.u8(esi + 0x24));
  for (const o of [0x34, 0x30, 0x5d, 0x6d, 0xad, 0xaf]) m.w8(ebp + o, 0xff);
  for (const o of [0x7b, 0x7c, 0x96, 0x40, 0x41, 0x5b, 0x5a, 0x32, 0x5c, 0xb1]) m.w8(ebp + o, 0);
  m.w32(ebp + 0x28, 0);
  for (let o = 0x42; o <= 0x54; o += 2) m.w16(ebp + o, 0);
  m.w8(ebp + 0xb0, rand(g, 0x50678) & 0xf);
  for (const o of [0x7e, 0xae, 0x93, 0x74, 0x73, 0x3c, 0x3d, 0x97]) m.w8(ebp + o, 0);
  m.w16(ebp + 0x36, 0);
  m.w32(ebp + 0x14, 0);
  m.w32(ebp + 0xc, 0);
  m.w8(ebp + 0x5f, 0);
  m.w32(ebp + 0x8, 0xffffffff);
  m.w32(ebp + 0x18, S(0x106391));
  m.w32(ebp + 0x1c, S(0x1066b6));
  m.w8(ebp + 0x6f, 0);
  m.w8(ebp + 0x87, 0);
  m.w8(ebp + 0x88, 0xff);
  m.w8(ebp + 0x94, 7);
  m.w8(ebp + 0x95, 0);
  m.w8(ebp + 0x98, 0);
  m.w8(ebp + 0x99, 0xff);
  m.w8(ebp + 0x9b, 0);
  m.w8(ebp + 0x9a, 0);
  m.w8(ebp + 0x9e, 0xff);
  setGroupOrderWord(g, ebp);
  m.w8(ebp + 0xa5, 0);
  m.w8(ebp + 0x83, 0xff);
  m.w8(ebp + 0x96, 0);
  m.w32(ebp + 0x20, S(0x107f68));
  m.w32(ebp + 0xa6, S(0x107f68));
  m.w32(ebp + 0xb2, S(0x107f68));
  m.w32(ebp + 0x24, 0x12345678);
  m.w16(ebp + 0x2c, x);
  m.w16(ebp + 0x2e, y);
  // FUN_00078d78: coarse 128-pixel sector index
  m.w8(ebp + 0x38, ((x >> 7) + ((y >> 7) << 4)) & 0xff);
  m.w8(ebp + 0x35, 0);
  m.w8(ebp + 0x31, g.b(0xff20a) | 4);
  // FUN_00050781: team override for buildings that spawn units (0xff209 == 0x78 path)
  if (g.b(0xff37b) === 0 && g.b(0xfe91e) === 0 && g.b(0xff209) === 0x78) {
    const rec = S(0x17e61a) + 0xa * (g.d(0x136354) - 0x78);
    m.w8(ebp + 0x31, (m.u8(rec + 8) & 3) | 4);
  }
  m.w8(ebp + 0x62, g.b(0xfe950 + (m.u8(ebp + 0x31) & 3)) | 0x10);
  m.w8(ebp + 0x39, 4);
  updateMapPosition(g, ebp);
  return { ebp, esi };
}

// FUN_00050152: class-specific initialisation from the class descriptor byte +1.
function initUnitClass(g, ebp) {
  const m = g.m;
  const cls = g.b(0xfea7b + rosterIndex(g));
  const desc = classDescriptor(g, g.d(0xf4194), true);
  g.setd(0xf4198, desc);
  let dl = cls;
  if (g.b(0xff37b) !== 0) dl = m.u8(desc + 1);
  m.w8(ebp + 0x79, dl);
  m.w8(ebp + 0x9d, dl);
  const esi = desc;
  const withSlot = (finish) => {
    const edi = statSlot(g);
    if (edi === null) return false;
    m.w16(edi, 0);
    m.w32(ebp + 8, edi);
    if (dl !== 7) {
      m.w8(edi + 4, 0);
      m.w8(edi + 0x19, 0xff);
      m.w8(edi + 0x1a, 0);
      m.w8(edi + 0x22, 0);
    }
    copyStats(g, ebp, edi, esi);
    if (dl !== 7) {
      let ax = m.u16(edi + 8) >> 4;
      if (ax > 0x7f) ax = 0x7f;
      m.w8(edi + 0x18, ax);
      m.w8(ebp + 0x71, m.u8(edi + 5));
    }
    finish(edi);
    return true;
  };
  switch (dl) {
    case 7:
      return withSlot((edi) => classInitTank(g, ebp, edi));
    case 1:
      return withSlot((edi) => { m.w8(ebp + 6, m.u8(ebp + 7)); classInit62ccd(g, ebp, edi); });
    case 0xf:
      g.setb(0x134f57, m.u8(esi + 0x20));
      m.w8(ebp + 0x63, m.u8(esi + 0x20));
      m.w8(ebp + 0x71, (m.u16(esi + 2) >> 3) & 0xff);
      m.w8(ebp + 0x75, m.u8(esi + 0x22));
      m.w8(ebp + 0x76, m.u8(esi + 0x23));
      return true;
    case 0x10:
      robotClassInit(g, ebp, esi);
      return true;
    case 8:
      return withSlot((edi) => { m.w8(ebp + 6, m.u8(ebp + 7)); classInitSimple(g, ebp, edi, 0x36, 0x19, 8); });
    case 9:
      return withSlot((edi) => { m.w8(ebp + 6, m.u8(ebp + 7)); classInitSimple(g, ebp, edi, 0x37, 0x1e, 9); });
    case 0xb:
      return withSlot((edi) => {
        m.w8(ebp + 0x63, m.u8(edi + 6));
        m.w8(ebp + 6, m.u8(ebp + 7));
        classInitSimple(g, ebp, edi, 0x3a, 0x22, 0xb);
      });
    case 0xc:
      return withSlot((edi) => { m.w8(ebp + 6, m.u8(ebp + 7)); classInit62ed2(g, ebp, edi); });
    case 0xa:
      return withSlot((edi) => {
        g.setb(0x1396ac, m.u8(edi + 0x20));
        m.w8(ebp + 6, m.u8(ebp + 7));
        classInit62dc0(g, ebp, edi);
        m.w8(ebp + 0x63, m.u8(edi + 6));
        m.w8(ebp + 0x8a, 4);
        m.w8(ebp + 0x8b, 0);
        m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x20);
      });
    case 0x11:
    case 0x12:
      robotClassInit(g, ebp, esi);
      m.w8(ebp + 0x79, 0);
      return true;
    default:
      robotClassInit(g, ebp, esi);
      return true;
  }
}

// 0x502e7: plain robot (infantry) class init
function robotClassInit(g, ebp, esi) {
  const m = g.m;
  m.w8(ebp + 0x63, m.u8(esi + 0x20));
  const al = (m.u16(esi + 2) >> 3) & 0xff;
  m.w8(ebp + 0x71, al);
  m.w8(ebp + 4, (al << 1) & 0xff);
  m.w8(ebp + 0x75, m.u8(esi + 0x22));
  m.w8(ebp + 0x76, m.u8(esi + 0x23));
  setAnimTables(g, ebp);
}

// FUN_00059f22: free 0x2c-byte vehicle stat slot (first word 0xffff) in 0x177f74 (240 slots)
function statSlot(g) {
  let edi = S(0x177f74);
  let n = 0xf0;
  if (g.b(0xfe91e) !== 0 && g.b(0xff20d) === 0) g.unsupported(0x59f3e, 'multiplayer stat slot split');
  for (; n > 0; n--) {
    if (g.m.u16(edi) === 0xffff) return edi;
    edi += 0x2c;
  }
  return null;
}

// FUN_000500f1: copy class descriptor fields into the stat slot / unit
function copyStats(g, ebp, edi, ebx) {
  const m = g.m;
  let al = (m.u16(ebx + 2) >> 3) & 0xff;
  m.w8(edi + 5, al);
  m.w8(edi + 0xd, al);
  m.w8(ebp + 4, (al << 1) & 0xff);
  m.w8(edi + 0x26, m.u8(ebx + 0x24));
  al = m.u8(ebx + 4);
  m.w8(edi + 7, al);
  m.w8(edi + 0xc, al);
  m.w8(edi + 6, m.u8(ebx + 0x20));
  m.w8(edi + 0x23, m.u8(ebx + 0x25));
  const ax = (0x19 * m.u8(ebx + 5)) & 0xffff;
  m.w16(edi + 8, ax);
  m.w16(edi + 0xa, ax);
  al = m.u8(ebx + 0x22);
  m.w8(ebp + 0x75, al);
  m.w8(ebp + 0x78, 0);
  m.w8(edi + 0x20, al);
  al = m.u8(ebx + 0x23);
  m.w8(ebp + 0x76, al);
  m.w8(edi + 0x21, al);
  m.w8(edi + 0x24, m.u8(ebx + 0x26));
  m.w8(edi + 0x25, m.u8(ebx + 0x27));
}

// common prologue of FUN_00062ccd/62d1e/62d6f/62e81/62ed2
function classCommon(g, ebp, edi, s35) {
  const m = g.m;
  m.w8(ebp + 0x35, s35);
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x39, 0);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(edi + 0x12, 0xff);
  m.w8(ebp + 0x3c, 0xf);
  m.w8(edi + 0x15, 0);
  m.w8(edi + 0x17, 0);
  m.w8(ebp + 0x3d, 0);
  m.w8(ebp + 0x5f, 2);
  m.w8(edi + 4, 0);
  m.w8(edi + 0x19, 0xff);
  m.w8(edi + 0x1a, 0);
}

function classInit62ccd(g, ebp, edi) { classInitSimple(g, ebp, edi, 9, 6, 1); }

// FUN_00062d1e (0x36,0x19,8), FUN_00062d6f (0x37,0x1e,9), FUN_00062e81 (0x3a,0x22,0xb),
// FUN_00062ccd (9,6,1)
function classInitSimple(g, ebp, edi, s35, s30, s9d) {
  const m = g.m;
  classCommon(g, ebp, edi, s35);
  m.w8(ebp + 0x30, s30);
  m.w8(ebp + 0x71, m.u8(edi + 5));
  m.w8(ebp + 0x79, 1);
  m.w8(ebp + 0x9d, s9d);
  setAnimTables(g, ebp);
}

// FUN_00062ed2
function classInit62ed2(g, ebp, edi) {
  const m = g.m;
  classCommon(g, ebp, edi, 0x3b);
  m.w8(ebp + 0x83, 0xff);
  m.w8(ebp + 0x30, 0x24);
  m.w32(ebp + 0x28, 0x2084);
  m.w8(ebp + 0x71, m.u8(edi + 5));
  m.w8(ebp + 0x79, 1);
  m.w8(ebp + 0x9d, 0xc);
  setAnimTables(g, ebp);
}

// FUN_00062dc0
function classInit62dc0(g, ebp, edi) {
  const m = g.m;
  m.w8(ebp + 0x8b, m.u8(ebp + 0x79));
  let al = g.b(0x1396ac);
  if (al === 0) al = 0x50;
  m.w8(ebp + 0x75, al);
  m.w8(edi + 0x20, al);
  classCommon(g, ebp, edi, 0x38);
  m.w8(ebp + 0x30, 0x20);
  m.w8(edi + 0x27, m.u8(ebp + 0x71));
  m.w8(ebp + 0x71, m.u8(edi + 5));
  al = m.u8(edi + 0x27);
  m.w8(edi + 5, al);
  m.w8(ebp + 0x71, al);
  m.w8(ebp + 4, (al << 1) & 0xff);
  m.w8(ebp + 0x79, 1);
  m.w8(ebp + 0x9d, 0xa);
  setAnimTables(g, ebp);
}

// FUN_00062e3f (class 7: tank/vehicle with turret)
function classInitTank(g, ebp, edi) {
  const m = g.m;
  m.w8(ebp + 0x35, 0x35);
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x39, 0);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(edi + 0x12, 0xff);
  m.w8(ebp + 0x3c, 0xf);
  m.w8(edi + 0x15, 0);
  m.w8(edi + 0x17, 0);
  m.w8(ebp + 0x3d, 0);
  m.w8(ebp + 0x5f, 2);
  m.w8(ebp + 0x30, 0x18);
  m.w8(ebp + 0x79, 1);
  m.w8(ebp + 0x9d, 7);
  setAnimTables(g, ebp);
}

// FUN_000640e0: per-team animation/sprite table pointers +0x18/+0x1c
export function setAnimTables(g, ebp) {
  const m = g.m;
  const t = m.u8(ebp + 0x31) & 3;
  if (m.u8(ebp + 0x79) === 1) {
    m.w32(ebp + 0x1c, g.d(0x139120 + t * 4));
    const k = m.u8(ebp + 0x30);
    if (k === 0x20 && m.u8(ebp + 0x8b) !== 3) {
      m.w32(ebp + 0x18, g.d(0x1390d0 + t * 4));
    } else if (k === 0x22) {
      m.w32(ebp + 0x18, g.d(0x1390d0 + t * 4));
    } else if (k === 0x24) {
      m.w32(ebp + 0x1c, g.d(0x139134 + t * 4));
      m.w32(ebp + 0x18, g.d(0x1390e4 + t * 4));
    } else {
      m.w32(ebp + 0x18, g.d(0x1390bc + t * 4));
    }
    return;
  }
  m.w32(ebp + 0x1c, g.d(0x139148 + t * 4));
  m.w32(ebp + 0x18, g.d(0x1390f8 + t * 4));
  if (m.u8(ebp + 0x79) === 3 && m.u8(ebp + 0x5c) === 0) m.w32(ebp + 0x18, g.d(0x13910c + t * 4));
}

// FUN_0004ffdb: spawn a vehicle roster entry (one unit plus stat slot)
function spawnVehicle(g) {
  const m = g.m;
  const esi = g.d(0xf4194);
  g.setd(0xf4198, classDescriptor(g, esi, true));
  g.setb(0xfe98b + rosterIndex(g), 0xff);
  g.setb(0xfe984, 0);
  g.setw(0xf3df7, 0);
  g.setb(0xff1ff, 0xff);
  const [x, y] = squadPosition(g);
  const cr = createRobotRegs(g, x, y);
  if (cr === null) {
    g.unsupported(0x50042, 'vehicle spawn with no free unit slot (original continues with stale EBP)');
    return null;
  }
  const ebp = cr.ebp;
  countUnit(g, ebp);
  const bl = g.b(0xfea7b + rosterIndex(g));
  m.w8(ebp + 0x79, bl);
  m.w8(ebp + 0x9d, bl);
  if (bl === 2) m.w8(ebp + 0x30, 5);
  else if (bl === 4) { m.w8(ebp + 0x30, 0x15); m.w8(ebp + 0x35, 0x32); }
  else if (bl === 5) { m.w8(ebp + 0x30, 0x16); m.w8(ebp + 0x35, 0x33); }
  else { m.w8(ebp + 0x30, 0x17); m.w8(ebp + 0x35, 0x34); }
  vehicleInit(g, ebp, cr.esi);
  if (g.b(0xff37b) !== 0) { // 0x500ea: a produced (placed) vehicle leads a group of its own
    if (!newGroup(g, ebp)) return null; // FUN_00076278
  } else {
    const unitIndex = ((ebp - S(UNITS)) / UNIT_SIZE) & 0xff;
    const r = joinGroup(g, unitIndex, rosterIndex(g));
    // the original writes [ESI+0x3f] with ESI as left by FUN_00076588 (group ptr on success)
    if (r) m.w8(r.esi + 0x3f, 4);
    else g.unsupported(0x500c7, 'vehicle group join failed (original writes through a stale ESI)');
  }
  g.setd(0xf3fc0, 0);
  const edi = m.u32(ebp + 8);
  g.setd(0x13635c, ebp);
  copyStats(g, ebp, edi, g.d(0xf4198));
  return ebp;
}

// FUN_00062f31: take a free vehicle stat slot (FUN_00059f22) into +8 and fill it from the
// record ESI (a robot class record, or a map object when a soldier enters a vehicle).
// Returns the slot (EDI) or null (CF, +8 = -1).
function fn62f31(g, ebp, esi) {
  const m = g.m;
  const edi = statSlot(g);
  if (edi === null) {
    m.w32(ebp + 8, 0xffffffff);
    return null;
  }
  m.w32(ebp + 8, edi);
  m.w16(edi, 0);
  const a18 = m.u8(esi + 0x18);
  m.w8(edi + 0x20, a18);
  m.w8(edi + 0x29, m.u8(ebp + 0x75));
  m.w8(edi + 0x2a, m.u8(ebp + 0x76));
  m.w8(ebp + 0x75, a18);
  m.w8(ebp + 0x78, 0);
  const a19 = m.u8(esi + 0x19);
  m.w8(edi + 0x21, a19);
  m.w8(ebp + 0x76, a19);
  const ae = m.u8(esi + 0xe);
  m.w8(edi + 5, ae);
  m.w8(edi + 0xd, ae);
  m.w8(ebp + 4, (ae << 1) & 0xff);
  m.w8(edi + 6, m.u8(esi + 0x11));
  const a10 = m.u8(esi + 0x10);
  m.w8(edi + 7, a10);
  m.w8(edi + 0xc, a10);
  m.w8(edi + 0x24, m.u8(esi + 0x1c));
  m.w8(edi + 0x23, m.u8(esi + 0x1b));
  m.w8(edi + 0x25, m.u8(esi + 0x1d));
  m.w8(edi + 0x26, m.u8(esi + 0x1e));
  m.w16(edi + 8, (0x19 * m.u8(esi + 0xf)) & 0xffff);
  m.w16(edi + 0xa, (0x19 * m.u8(esi + 0x27)) & 0xffff);
  return edi;
}

// FUN_00062c6e: a soldier becomes the vehicle of map object esi: stat slot (FUN_00062f31,
// [0x1396ac] = +0x75 first), then the class set-up by the object type +0x30
export function vehicleFromObject(g, ebp, esi) {
  const m = g.m;
  g.setb(0x1396ac, m.u8(ebp + 0x75));
  const edi = fn62f31(g, ebp, esi);
  if (edi === null) return;
  const k = m.u8(ebp + 0x30);
  if (k === 0x18) { classInitTank(g, ebp, edi); dropChains(g, ebp); }
  else if (k === 0x1a) classInitSimple(g, ebp, edi, 0x36, 0x19, 8);
  else if (k === 0x1d) classInitSimple(g, ebp, edi, 0x37, 0x1e, 9);
  else if (k === 0x1f) classInit62dc0(g, ebp, edi);
  else if (k === 0x21) classInitSimple(g, ebp, edi, 0x3a, 0x22, 0xb);
  else if (k === 0x23) classInit62ed2(g, ebp, edi);
  else { classInit62ccd(g, ebp, edi); dropChains(g, ebp); }
}

// FUN_00062fba (+FUN_00062f31): vehicle stat slot and state
export function vehicleInit(g, ebp, esi) {
  const m = g.m;
  const edi = fn62f31(g, ebp, esi);
  if (edi === null) return;
  // FUN_00062fba body
  m.w8(ebp + 0x35, 4);
  m.w16(ebp + 0x81, 0xffff);
  m.w16(ebp + 0x32, 0);
  m.w8(ebp + 0x39, 6);
  m.w8(ebp + 0x31, m.u8(ebp + 0x31) & 0xef);
  m.w8(edi + 0x12, 0xff);
  m.w8(ebp + 0x3c, 0xf);
  m.w8(ebp + 0x3d, 0);
  m.w8(ebp + 0x5f, 2);
  m.w8(ebp + 0x8b, m.u8(ebp + 0x79));
  m.w8(ebp + 0x5a, 0);
  const k = m.u8(ebp + 0x30);
  if (k === 5) { m.w8(ebp + 0x79, 2); m.w8(ebp + 0x9d, 2); }
  else if (k === 0x16) { m.w8(ebp + 0x35, 0x33); m.w8(ebp + 0x9d, 5); m.w8(ebp + 0x79, 2); }
  else if (k === 0x17) { m.w8(ebp + 0x35, 0x34); m.w8(ebp + 0x9d, 6); m.w8(ebp + 0x79, 2); }
  else { m.w8(ebp + 0x35, 0x32); m.w8(ebp + 0x9d, 4); m.w8(ebp + 0x79, 2); }
}
