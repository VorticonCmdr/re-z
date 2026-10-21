// Wiring of the level code (level.js, levelstart.js) to the modules that translate its
// callees. Each key names the original function (fnXXXXX = FUN_000XXXXX); adapters convert the
// register conventions where a module's signature differs from the call site.
import { spawnStartingForces } from './spawn.js';
import { loadLevelSprites } from './sprites.js';
import * as T from './territory.js';
import * as L from './levelstate.js';
import * as V from './screen.js';
import * as A from './sound.js';

// ESP at the entry of the territory functions (FUN_0009c206 stores it at 0x1fb138): the
// stack top [0xf4034] minus the return addresses on the original's stack at the call site
const espLoad = (g) => (g.d(0xf4034) - 8) >>> 0; // CALL 0x9bd3a at 0x563e2 (inside 0x5637a)
const espStart = (g) => (g.d(0xf4034) - 4) >>> 0; // calls in 0x13dfd..0x14741 (ESP reset at 0x56019)

export const EXT = {
  spawnStartingForces,
  loadLevelSprites,
  loadingScreenFrames: V.fn88eb2Frames,
  cpuPlayersInitLoad: (g) => T.cpuPlayersInit(g, espLoad(g)),
  cpuPlayersInit: (g) => T.cpuPlayersInit(g, espStart(g)),
  fn2b533: (g) => T.fn2b533(g, espStart(g)),
  fn18e85: (g) => T.fn18e85(g, espStart(g)),
  fn2b263: T.fn2b263,
  fn44752: T.fn44752,
  fn44d22: T.fn44d22,
  // level state
  fn560fd: L.fn560fd, fn49188: L.fn49188, fn2a30e: L.fn2a30e, fn56319: L.fn56319, fn49163: L.fn49163,
  fn5634a: L.fn5634a, fn56293: L.fn56293, fn699b8: L.fn699b8, fn4e4ac: L.fn4e4ac, fn4e7a4: L.fn4e7a4,
  fn11f1b: L.fn11f1b, fn2b228: L.fn2b228, fn18d40: L.fn18d40, fn4ed01: L.fn4ed01, fn69ab7: L.fn69ab7,
  fn76514: L.fn76514, fn4e34f: L.fn4e34f, fn12d99: L.fn12d99, fn4e7f7: L.fn4e7f7, fn85548: L.fn85548,
  fn9c10d: L.fn9c10d, fn854a6: L.fn854a6, fn43e70: L.fn43e70, fn85ad4: L.fn85ad4, fn2c094: L.fn2c094,
  fn2a3fc: L.fn2a3fc, fn4259d: L.fn4259d, fn13552: L.fn13552, fn1aecf: L.fn1aecf, fn6f732: L.fn6f732,
  fn1c454: L.fn1c454, fn49178: L.fn49178, fn49358: L.fn49358,
  fn12d6a: (g) => { const r = L.fn12d6a(g); return [r.ax, r.bx]; },
  fn47aef: (g) => !L.fn47aef(g), // true = CLC (success)
  // presentation
  fn3b2bc: V.fn3b2bc, fn485ad: V.fn485ad, callF433c: (g) => V.callF433c(g), fn814bc: V.fn814bc,
  fn458e3: V.fn458e3, fn2d70e: V.fn2d70e, fn368b8: V.fn368b8, fn35678: V.fn35678, fn356a1: V.fn356a1,
  fn3581c: V.fn3581c, fn3f612: V.fn3f612, fn85a18: V.fn85a18, fn12441: V.fn12441, fn825e4: V.fn825e4, fn825e4Frames: V.fn825e4Frames,
  fn93df3: V.fn93df3, fn1abf0: V.fn1abf0, fn821f4: V.fn821f4, fn6ec4c: V.fn6ec4c, fn6f339: V.fn6f339,
  callF4334: V.callF4334, fn82682: V.fn82682, fn8259c: V.fn8259c, fn1a33d: V.fn1a33d, fn2c4d0: V.fn2c4d0,
  fn5f74e: V.fn5f74e, fn12357: V.fn12357,
  // sound
  fadeSequence: A.fadeSequence,
  levelSound: A.levelSound,
};
