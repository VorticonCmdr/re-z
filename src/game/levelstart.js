// Level start: ZED.EXE FUN_00056018 and the code it jumps to (0x13dfd .. the main-loop head
// 0x14741, inside FUN_00013dfd). Single-player path; multiplayer and saved-game branches stop
// via g.unsupported. Callees translated in other modules are reached through level-ext.js.
import { S } from './memory.js';
import { EXT as X } from './level-ext.js';
import { loadMap, fortPositions, levelCallback } from './level.js';
import { timePoint } from './timepoint.js';
import { IMPL } from './pass.js';
import { drive } from './flow.js';

// FUN_00056018 .. 0x14741. Frame-stepped (src/game/flow.js): the loading picture's fade out yields per retrace; startLevel drives it.
export function* startLevelFrames(g) {
  // CLI; MOV ESP,[0xf4034]; STI: the stack is reset (not memory-visible)
  X.fn560fd(g);
  X.fn49188(g);
  loadMap(g);
  fortPositions(g);
  X.fn2a30e(g);
  X.fn56319(g);
  g.setb(0xfe974, 0);
  g.setb(0xfe976, 0);
  g.setb(0xfe97a, 0);
  g.setw(0xf3ce1, 0);
  g.setb(0xff20e, 1);
  g.setb(0xff20f, 0xff);
  X.fn49163(g);
  X.fn5634a(g);
  g.setb(0xff20d, 0);
  X.fn56293(g);
  g.setb(0xff1fe, 0xff);
  g.setb(0xff1ff, 0xff);
  X.fn699b8(g);
  X.fn4e4ac(g);
  g.setw(0x1b1888, 0x120);
  g.setw(0x1b188a, 0x30);
  if (g.b(0xff352) !== 0) g.setw(0x1b1888, 0x250);
  g.setb(0xfe932, 0);
  X.fn4e7a4(g);
  g.setd(0xf40c0, g.d(0xf4074));
  levelCallback(g);
  g.setd(0xfe920, 0);
  g.setd(0xfe922, 0);
  X.spawnStartingForces(g);
  yield* levelStartTail(g);
}

// 0x13dfd .. 0x14741
function* levelStartTail(g) {
  X.fn3b2bc(g);
  g.setb(0x6719f, 0); // a byte in the code object (self-modifying code)
  timePoint(g, 0x13e0b); // the tick counter is reset: a recorded environment's ticks before it
  g.setd(0xf3f13, 0);
  g.setd(0x1f2484, 0);
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x13e26, 'multiplayer level start'); return; }
  g.setb(0x134ef0, X.fn11f1b(g) & 0xff);
  X.fn2b228(g);
  g.setb(0x1e58ed, 0);
  X.fn2b533(g);
  g.setb(0x1f21bc, 0);
  g.setw(0xf4104, 0x110);
  g.setw(0xf4108, 0xb8);
  g.setd(0xf4120, 0);
  g.setd(0xf4124, 0);
  g.setd(0xf3f68, 0);
  g.setb(0xfe974, 0);
  X.fn485ad(g, 3); // CX = 3
  X.callF433c(g);
  g.setb(0xfe976, 0);
  g.setb(0x115668, 0);
  X.fn18d40(g);
  X.loadLevelSprites(g, g.b(0xf3d63));
  if (g.b(0x13898e) === 0) g.setb(0x115668, 1);
  // CALL 0x466a6 is a bare RET
  g.setb(0x11d631, 0);
  g.setb(0x11d630, 0);
  g.setb(0x11d632, 0);
  g.setb(0xfe98a, 0);
  X.fn4ed01(g);
  g.setb(0xd6875, 0);
  g.setw(0xf3d17, ((g.w(0xf690c) >> 1) << 5) & 0xffff);
  g.setw(0xf3d19, ((g.w(0xf690e) >> 1) << 5) & 0xffff);
  // CALL 0x69ab6 is a bare RET
  X.fn814bc(g);
  g.setd(0x121368, 0xffffffff);
  g.setd(0x121378, 0xffffffff);
  g.setd(0x129f1c, 0xffffffff);
  X.fn458e3(g);
  X.fn2d70e(g);
  X.fn368b8(g);
  X.fn44d22(g);
  g.setw(0xf3f60, 0);
  g.setw(0xf3f64, 0);
  g.setd(0xf3f60, 0);
  g.setd(0xf3f64, 0);
  g.setw(0xf3db7, 0);
  g.setb(0xfe97a, 1);
  X.fn69ab7(g);
  X.fn76514(g);
  X.fn44752(g);
  X.fn2b263(g);
  X.fn4e34f(g, g.w(0xf3d1b), g.w(0xf3d1d));
  X.fn4e34f(g, g.w(0xf3d1f), g.w(0xf3d21));
  const [ax0, bx0] = X.fn12d6a(g);
  g.setw(0xf3f60, ax0);
  g.setw(0xf3f64, bx0);
  X.fn12d99(g);
  let ax = g.w(0xf3ce3);
  let bx = g.w(0xf3ce5);
  if (g.b(0xff352) !== 0) { // 0x1406d: keep the view inside the map (SVGA)
    if (ax & 0x8000) ax = 0;
    if (bx & 0x8000) bx = 0;
    let cx = (g.w(0xf3d17) - ax) & 0xffff;
    if (((cx << 16) >> 16) <= 0x220) ax = (g.w(0xf3d17) - 0x220) & 0xffff;
    cx = (g.w(0xf3d19) - bx) & 0xffff;
    const dx = (g.d(0xf412c) - 0x20) & 0xffff;
    if (((cx << 16) >> 16) <= ((dx << 16) >> 16)) {
      bx = (g.w(0xf3d19) - g.d(0xf412c) - 0x20) & 0xffff; // EBX upper bits are cleared first
    }
  }
  g.setw(0xf3f60, ax);
  g.setw(0xf3f64, bx);
  g.setw(0xf3ce3, 0xffff);
  X.fn35678(g);
  X.fn356a1(g);
  X.fn3581c(g);
  X.fn3f612(g);
  levelCallback(g);
  X.fn4e7f7(g);
  X.fn85548(g);
  // EBX at the CALL 0x43e70 below: left by the radar builder FUN_0005b809 (MOV EBX,0x1073a6 for
  // its XLAT), then BX = the y of the last unit FUN_0009c10d handles, if any (the start of the
  // next level after a level end [oracle: tools/dev/nextlevel_cmp.mjs, 0xf41bc])
  const ebx = X.fn9c10d(g, S(0x1073a6));
  X.fn854a6(g);
  g.setd(0xf41a8, 0xffffffff);
  g.setb(0xff370, 0xff);
  g.setb(0xfe91c, 1);
  g.setb(0xd6876, 0);
  g.setd(0xf4174, 0);
  X.fn43e70(g, 2, ebx); // EAX = 2
  X.fn18e85(g);
  X.cpuPlayersInit(g);
  g.setb(0xff351, 0);
  X.fn85ad4(g);
  X.fn2c094(g);
  X.fn85a18(g);
  X.fn2a3fc(g);
  g.setd(0xf3fbc, 0xffffffff);
  g.setd(0xf3f90, S(0x162e54));
  g.setw(0xd052a, 0x7780);
  g.setw(0xf3d51, 0xfc18);
  g.setd(0xf3f78, 0);
  g.setb(0x13529f, 0);
  g.setb(0x11d63a, 0);
  g.setd(0x11d6e0, 0x2710);
  g.setb(0x1cce8e, 1);
  for (const a of [0x11d5d3, 0x11d5cf, 0x11d5d0, 0x11d5d1, 0x11d5d2]) g.setb(a, 1);
  g.setd(0x11c265, (g.d(0xf3f78) + 0xaa) >>> 0);
  X.fn4259d(g);
  g.setw(0xd6a4e, 0);
  g.setw(0xd6a4c, 0);
  g.m.fill(S(0x10d45d), 0x20, 0);
  g.setb(0x11d98b, 0);
  g.m.fill(S(0x1c4104), 0x40 * 0x18, 0);
  g.setw(0x11d767, 1);
  g.setb(0xd7968, 1);
  g.setd(0x115ea6, 0x6a4);
  g.setd(0xd6a5c, 0);
  g.setw(0x1d5b03, 0);
  g.setb(0x1d5b05, 1);
  g.setd(0xd6a50, 0);
  g.setd(0xd6a54, 0);
  g.setb(0x1e02b8, 0);
  g.setd(0x10cd23, 0);
  g.setd(0xd7969, 1);
  g.setd(0x10cd5a, 0);
  g.setb(0x1f21bc, 1);
  g.setb(0x10cbf8, 0);
  X.fn13552(g);
  g.setd(0x10cc1f, 0xbe);
  g.setd(0x10cc23, 0xbe);
  g.setd(0x10cc0e, 0);
  g.setd(0x10cd5a, 0x64);
  g.setb(0x10cdb4, 0);
  g.setb(0x10cdb5, 0);
  g.setw(0x10d436, g.w(0xf3d7f));
  g.setd(0x10d439, 0xffffffff);
  g.setd(0x10d43d, 0xffffffff);
  g.setw(0x10d43b, 0); // 0x1432b (single player)
  g.setw(0x10d43f, 0);
  X.fn1aecf(g);
  g.setd(0x11d76f, 0);
  g.setd(0x10cbfe, 0);
  g.setd(0x10cc02, 0);
  timePoint(g, 0x14360); // a tick counter is reset: a recorded environment's ticks before it
  g.setd(0x10cbfa, 0);
  g.setd(0x10cc27, 0);
  g.setd(0x10cc30, 0);
  g.setd(0x10cbf1, S(0x162e54));
  g.setd(0x1c5414, g.d(0xf41ac));
  X.fadeSequence(g, 0, 2);
  if (g.b(0x13898e) !== 0) {
    IMPL.get(0x143ab)(g); // a saved game (src/game/subsys/savegame.js savedGameStart), then 0x14462
  } else {
    // 0x14446 (single player)
    g.setb(0x115737 + g.b(0xf3d63), 0);
    X.levelSound(g);
  }
  // 0x14462
  if (g.b(0x10cdda) !== 0) { g.unsupported(0x1446f, 'level start with [0x10cdda] != 0 (saved game)'); return; }
  g.setb(0x10d361, 0);
  g.setd(0x11d73d, 0);
  g.m.fill(S(0x11d741), 0x10, 0xff);
  g.setb(0x10d41b, 0);
  g.setb(0x115668, 0);
  g.setw(0xf3dfd, 0xffff);
  g.setb(0xff20c, 0);
  if (!X.fn47aef(g, 2, S(0x1d5b9a))) { g.unsupported(0x14535, 'network message failed'); return; }
  X.fn12441(g);
  X.fn6f732(g);
  for (let i = 0; i < 0x300; i += 4) { // swap the palettes 0x1b37f0 <-> 0x1dc9d0
    const a = g.d(0x1b37f0 + i);
    g.setd(0x1b37f0 + i, g.d(0x1dc9d0 + i));
    g.setd(0x1dc9d0 + i, a);
  }
  yield* X.fn825e4Frames(g, 0x300);
  X.fn93df3(g);
  X.fn1abf0(g);
  X.fn821f4(g);
  X.fn6ec4c(g);
  if (g.b(0xff352) !== 0) X.fn6f339(g, 8, 0, ((((g.d(0xf412c) - 2) >>> 0) >>> 1) << 3) >>> 0);
  X.callF4334(g);
  g.m.copy(S(0x1b3af0), S(0x1b37f0), 0x300);
  X.fn82682(g);
  X.fn8259c(g, S(0x1b3af0), 0x200);
  X.fn1a33d(g);
  g.setb(0x11d634, 0xff);
  X.fn2c4d0(g, S(0x1b3af0));
  X.fn5f74e(g);
  g.setb(0x1d5aba, 0);
  g.setd(0x115720, (g.d(0xf3f78) + 5) >>> 0);
  X.fn1c454(g);
  g.setw(0xf3dfd, 0xffff);
  g.setb(0xff20c, 0);
  if (!X.fn47aef(g, 2, S(0xd68fe))) { g.unsupported(0x14639, 'network message failed'); return; }
  X.fn49178(g);
  g.setd(0x1d5b26, 0);
  g.setb(0x1d5b2b, 0);
  X.fn49358(g, g.w(0xf3d7f));
  // MOV word [EDI+0xc00f0],0 with EDI = [0xf4158]: the game's conventional-memory copy of
  // obj2 (FUN_0006e490; obj2 live base 0x19d000), outside the compared range
  const p = (g.d(0xf4158) + 0x19d000 + 0xf0) >>> 0;
  if (p + 2 <= g.m.u8a.length) g.m.w16(p, 0);
  for (const [dst, src] of [[0x1dcce0, 0xf3d1b], [0x1dcce2, 0xf3d1f], [0x1dcce4, 0xf3d23], [0x1dcce6, 0xf3d27],
    [0x1dcce8, 0xf3d1d], [0x1dccea, 0xf3d21], [0x1dccec, 0xf3d25], [0x1dccee, 0xf3d29]]) g.setw(dst, g.w(src));
  X.fn12357(g);
}

export const startLevel = (g) => drive(startLevelFrames(g));
