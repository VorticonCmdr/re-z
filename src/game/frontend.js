// Front end (menus) of ZED.EXE from 0x5130d until the start-level call (0x55e16 CALL 0x5637a):
// the main menu screen, its loop (one pass per frame: buttons, options panel, hot spots, keys,
// fade, page swap) and the New Game path FUN_00055cec. Static addresses in comments.
// Pictures go to video memory (presentation, screen.js); the state effects are reproduced.
// Only the paths of the boot capture's input are translated (Scenes Off, New Game); the other
// menu entries stop with g.unsupported.
import { S } from './memory.js';
import { randAlt } from './core.js';
import { freeTemp } from './files.js';
import { resetSpriteCache, loadGroupList } from './sprites.js';
import { fn6996f, fn1aecf, fn49358 } from './levelstate.js';
import * as screen from './screen.js';
import * as vesa from './screen-vesa.js';
import * as snd from './sound.js';
import * as sys from './boot-sys.js';
import { playSample, setChannelPan } from './subsys/sound.js';
import { IMPL } from './pass.js';
import { registerHotspot } from './subsys/control.js';
import './subsys/misc2.js'; // registers fly_fade 0x82629
import { inkey, fn1c454 } from './boot-main.js';
import { SPECIAL_5CB88, SPECIAL_5CB88_BASE, SPECIAL_5D2D7, SPECIAL_5D2D7_BASE } from './boot-tables.js';
import * as jv from './jv.js';
import { timePoint } from './timepoint.js';
import { drive } from './flow.js';

const sprite = (g, eax, ebx, ecx) => screen.callPtr(g, 0xf42ec, eax, ebx, ecx); // CALL [0xf42ec]

// a sample with a fixed pan: the click sounds of the menu buttons (e.g. FUN_00051225)
function clickSound(g, left, right) {
  if (g.w(0x1c51b2) === 0) return;
  snd.fn229b5(g);
  const a = playSample(g, left);
  if ((a | 0) === -1) return;
  setChannelPan(g, a, 0);
  const b = playSample(g, right);
  if ((b | 0) === -1) return;
  setChannelPan(g, b, 0xff);
}

// --- text ----------------------------------------------------------------------------------

// FUN_0005cb88 / FUN_0005d2d7: special characters of the two menu fonts; the sprite or null
function special(g, table, base, dl) {
  g.setd(0x1cce99, 0);
  g.setd(0x1d59bd, base);
  const e = table.find((x) => x[0] === dl);
  if (!e) return null;
  g.setd(0x1cce99, e[1]);
  g.setd(0x1d59bd, g.d(0x1d59bd) + e[2]);
  return e[3];
}

// FUN_0005665f: draw the text at `esi` from AX,BX with font [0x13d789] (0 or 0x54), clipped to
// [0x10cd27] x [0x10cd2b] from the start (view rectangle 0xf40fc/0xf4100/0xf4104/0xf4108)
function drawText(g, eax, ebx, esi) {
  g.setd(0x10cdb6, eax);
  g.setd(0x10cdba, ebx);
  const saved = [0xf40fc, 0xf4104, 0xf4100, 0xf4108].map((a) => g.w(a));
  g.setw(0xf40fc, eax);
  let ax = (eax + g.d(0x10cd27)) & 0xffff;
  if (((ax << 16) >> 16) >= 0x140) ax = 0x140;
  g.setw(0xf4104, ax);
  g.setw(0xf4100, ebx);
  let bx = (ebx + g.d(0x10cd2b)) & 0xffff;
  if (((bx << 16) >> 16) >= 0xc8) bx = 0xc8;
  g.setw(0xf4108, bx);
  const font54 = g.w(0x13d789) === 0x54;
  for (;;) {
    const dl0 = g.m.u8(esi++);
    let dl = dl0;
    const sp = font54 ? special(g, SPECIAL_5CB88, SPECIAL_5CB88_BASE, dl) : special(g, SPECIAL_5D2D7, SPECIAL_5D2D7_BASE, dl);
    if (sp !== null) {
      sprite(g, eax, (ebx - g.d(0x1cce99)) >>> 0, sp);
      eax = (eax + g.d(0x1d59bd)) >>> 0;
      g.setd(0x10cdb6, eax); g.setd(0x10cdba, ebx);
      continue;
    }
    if (dl === 0) break;
    g.setb(0x10cc83, dl);
    if (dl !== 0x20) {
      g.setb(0x1d5f90, 0xff);
      if (((dl << 24) >> 24) < 0x19) {
        sprite(g, eax, ebx, font54 ? 0x459 : 0x44d);
        eax = (eax + 6) >>> 0;
        dl = (dl + 0x40) & 0xff;
        g.setb(0x1d5f90, dl);
      }
      const sdl = (dl << 24) >> 24;
      if (sdl >= 0x20) {
        let base = null;
        if (sdl <= 0x7a) {
          if (sdl >= 0x61) { dl = (dl - 0x61) & 0xff; base = 0x378; }
          else if (sdl <= 0x5a) { dl = (dl - 0x21) & 0xff; base = 0x33e; }
        }
        if (base !== null) sprite(g, eax, ebx, ((base + dl) + g.w(0x13d789)) & 0xffff);
      }
    }
    let k = g.b(0x10cc83);
    if (g.b(0x1d5f90) !== 0xff) k = g.b(0x1d5f90);
    k = (k - 0x20) & 0xff;
    if (!(k & 0x80) && ((eax << 24) >> 24) < 0x7f) eax = (eax + g.b(0x10cc84 + k)) >>> 0;
    g.setd(0x10cdb6, eax);
    g.setd(0x10cdba, ebx);
  }
  g.setw(0xf4108, saved[3]); g.setw(0xf4100, saved[2]); g.setw(0xf4104, saved[1]); g.setw(0xf40fc, saved[0]);
  g.setw(0xf40fc, 0);
  g.setw(0xf4100, 0);
}
const textA = (g, eax, ebx, esi) => { g.setw(0x13d789, 0); drawText(g, eax, ebx, esi); }; // FUN_0005681f
const textB = (g, eax, ebx, esi) => { g.setw(0x13d789, 0x54); drawText(g, eax, ebx, esi); }; // FUN_0005682e

// --- the main menu screen ------------------------------------------------------------------

// FUN_0005408f: the menu buttons (pressed states)
function drawButtons(g) {
  sprite(g, 0x10, 0x18, 0x469);
  sprite(g, 0x18, 0x80, 0x46e);
  sprite(g, 0x90, 0x80, 0x46f);
  if (g.b(0x136395) !== 0) sprite(g, 0x10, 0x18, 0x45e);
  if (g.b(0x136396) !== 0) sprite(g, 0x10, 0x20, 0x45f);
  if (g.b(0x13639c) !== 0) sprite(g, 0x10, 0x30, 0x460);
  if (g.b(0x136397) !== 0) sprite(g, 0x10, 0x40, 0x461);
  if (g.b(0x136398) !== 0) sprite(g, 0x10, 0x50, 0x46d);
  const c = g.sb(0x13639b);
  if (c === 1) { sprite(g, 0x18, 0x88, 0xb35); sprite(g, 0x90, 0x88, 0xb36); }
  else if (c > 1) { sprite(g, 0x18, 0x80, 0x470); sprite(g, 0x90, 0x80, 0x471); }
}

// FUN_00050ddb: the options panel (SVGA, scenes, gamma); hover flags 0x1d5ba3..0x1d5ba6
function drawOptions(g) {
  g.setd(0x1d5ba7, 0xc1);
  g.setd(0x1d5bab, 0x5a);
  sprite(g, 0xc1, 0x5a, 0x4f2);
  sprite(g, 0xc1, 0x6b, 0x4f2);
  sprite(g, 0xc1, 0x7c, 0x4f2);
  sprite(g, 0xe8, 0x40, 0x16e4);
  sprite(g, 0x118, 0x58, 0x16e5);
  sprite(g, 0xb8, 0x90, 0x16e6);
  const cx = g.sw(0xf3cdb), cy = g.sw(0xf3cdd);
  sprite(g, 0xbb, 0x40, cx >= 0xbf && cx <= 0x119 && cy >= 0x59 && cy <= 0x8e ? 0x4f3 : 0x4eb);
  const X = () => g.d(0x1d5ba7), Y = () => g.d(0x1d5bab);
  (g.b(0x1d5ba3) ? textA : textB)(g, X() + 4, Y() + 4, g.d(0x141030));
  if (g.b(0x115e6a) === 0) {
    sprite(g, X() + 0x31, Y() + 4, 0x4ed);
    sprite(g, X() + 0x31, Y() + 4, 0x45d);
    sprite(g, X() + 0x44, Y() + 4, 0x4ee);
  } else if (g.b(0x115e6b) !== 0) {
    sprite(g, X() + 0x31, Y() + 4, 0x4ec);
    sprite(g, X() + 0x44, Y() + 4, 0x4ef);
  } else {
    sprite(g, X() + 0x31, Y() + 4, 0x4ed);
    sprite(g, X() + 0x44, Y() + 4, 0x4ee);
  }
  (g.b(0x1d5ba4) ? textA : textB)(g, X() + 4, Y() + 0x15, g.d(0x14102c));
  if (g.b(0x1402ac) !== 0) {
    sprite(g, X() + 0x31, Y() + 0x15, 0x4ec);
    sprite(g, X() + 0x44, Y() + 0x15, 0x4ef);
  } else {
    sprite(g, X() + 0x31, Y() + 0x15, 0x4ed);
    sprite(g, X() + 0x44, Y() + 0x15, 0x4ee);
  }
  (g.b(0x1d5ba5) ? textA : textB)(g, X() + 4, Y() + 0x27, g.d(0x141358));
  sprite(g, X() + 0x23, Y() + 0x27, 0x4f0);
  sprite(g, (g.b(0x1d5baf + g.b(0x115eaa)) + X() + 0x22) >>> 0, Y() + 0x29, 0x4f1);
  for (const a of [0x1d5ba3, 0x1d5ba4, 0x1d5ba5, 0x1d5ba6]) g.setb(a, 0);
}

// FUN_000545c6: no button pressed
function clearButtons(g) {
  for (const a of [0x136395, 0x13639c, 0x136396, 0x136397, 0x136398, 0x136399, 0x13639a]) g.setb(a, 0);
}

// FUN_000541f2: a button held? (CF)
const anyButton = (g) => g.sb(0x136395) >= 1 || g.sb(0x13639b) >= 1 || g.sb(0x136396) >= 1 || g.sb(0x13639c) >= 1 || g.sb(0x136398) >= 1;

// FUN_000541c2
function buttonsIdle(g) {
  if (!anyButton(g)) g.setd(0x1c5190, 0);
  if (g.b(0x138991) === 0) clearButtons(g);
  g.setb(0x138991, 0);
}

// hot spot handlers of the main menu (table 0x13825c)
registerHotspot(0x54223, (g) => { // New Game: hover
  clearButtons(g);
  g.setb(0x136395, 1);
  g.setb(0x13639b, 0);
  g.setb(0x138991, 1);
});
registerHotspot(0x54307, (g) => { // New Game: click
  g.setb(0xff311, 0);
  clearButtons(g);
  g.setb(0x136395, 2);
  g.setb(0x13639b, 0);
  g.setb(0x138991, 1);
  clickSound(g, 0x2b, 0x2c);
});
registerHotspot(0x511c9, (g) => g.setb(0x1d5ba4, 1)); // scenes: hover
registerHotspot(0x51225, (g) => { // scenes: off
  g.setb(0x1d5ba4, 1);
  g.setb(0x1402ac, 0);
  clickSound(g, 0x39, 0x3a);
});

// FUN_00055edf: the main menu screen
function* menuScreen(g) {
  g.setw(0xf4108, 0xc8);
  yield* screen.fn825e4Frames(g, 0x100);
  vesa.fn1abd9(g);
  g.setb(0xfe974, 0);
  g.setb(0xfe976, 0);
  screen.callPtr(g, 0xf434c);
  screen.fn6ec4c(g);
  screen.fn82682(g);
  if (g.b(0xff36f) === 0xff) g.setb(0xff36f, (g.env.boot || {}).videoSpeed ?? 0); // CALLF 0xbec25: PIT timing of video memory
  if (g.b(0xff36d) === 0xff) detailFromSpeed(g); // FUN_0001ae73
  fn1aecf(g);
  if (g.w(0xf3e63) !== 0) g.unsupported(0x55f45, 'menu intro film (FUN_0006dc26 with 0x13896b)');
  screen.fn55c08(g, S(0x138985));
  g.setb(0x138db6, 1);
  fn6996f(g);
  drawButtons(g);
  screen.callPtr(g, 0xf4348, 0);
  screen.fn8162e(g);
  g.setw(0xf3db7, 0xad8);
  screen.fn8259c(g, S(0x1b3af0), 0x300);
  hotspotTable(g, S(0x13825c));
}

// FUN_00069ad5: hot spot table at `esi` into 0x1b10b8 (copied up to the -1 dword)
function hotspotTable(g, esi) {
  let edi = S(0x1b10b8);
  for (;;) {
    const v = g.m.u32(esi);
    g.m.w32(edi, v);
    esi += 4; edi += 4;
    if (v === 0xffffffff) return;
  }
}

// FUN_0001ae73: detail level from the CPU and the video speed
function detailFromSpeed(g) {
  if (g.b(0x1c5176) !== 0) return;
  let v = 2;
  if (g.sb(0x139914) > 3) v++;
  if (g.w(0x139916) < 0x1e) v--;
  v = (v - (g.b(0xff36f) >> 1)) & 0xff;
  if (v & 0x80) v = 0;
  if (v > 3) v = 3;
  g.setb(0xff36d, v);
  fn1aecf(g);
}

// --- 0x5130d ---------------------------------------------------------------------------------

// frame-stepped (src/game/flow.js): the menu passes, New Game's retrace waits and the briefing film
// yield per frame; frontEnd runs it to the end
export function* frontEndFrames(g) {
  timePoint(g, 0x5130d);
  screen.fn93df3(g);
  sys.gammaTable(g, g.d(0x115eaa));
  g.setb(0x115668, 0);
  g.setb(0x138984, 0);
  freeTemp(g); // FUN_0006dd62
  for (let i = 0; i < 0xa; i++) { // FUN_0008f8cd: save slot flags
    sys.readSaveName(g, i, g.d(0x141134 + i * 4));
    g.setb(0x140eca + i, g.b(0x11da6b));
    g.setb(0x140ed4 + i, g.b(0x11da6c));
  }
  g.setb(0x1d6304, 0xff);
  for (let i = 0; i < 0xa; i++) if (g.b(0x140eca + i) !== 0xff) { g.setb(0x1d6304, 0); break; }
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  screen.callPtr(g, 0xf433c);
  g.setb(0xfe976, 0);
  if (g.b(0x1d633e) === 0) { // FUN_00069f2a: the menu sprite groups
    g.setb(0x10d4cc, 0);
    const saved = g.b(0xfe974);
    g.setb(0xfe974, 0);
    resetSpriteCache(g);
    for (let i = 0; i < 0x32; i++) g.setb(0x162d54 + i, 0);
    loadGroupList(g, S(0x115e4d));
    g.setb(0x10d4cc, 0);
    g.setb(0xfe974, saved);
  }
  g.setd(0x1d6300, 0xffffffff);
  if (g.b(0xff352) !== 0) g.setb(0xff352, 1);
  g.setb(0xff20e, 0);
  g.setb(0xff312, 0xff);
  g.setw(0xf3f60, g.w(0xf3f60) & 0xfffc);
  g.setb(0xf3d41, 0);
  timePoint(g, 0x513c6); // the tick counter is reset: a recorded environment's ticks before it
  g.setd(0xf3f13, 0);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
  g.setb(0x10cdcf, 0);
  g.m.fill(S(0xd7adb), 0x3840 * 4, 0xff); // FUN_0004e7e5
  g.setw(0xf4104, 0x140);
  g.setw(0xf4108, 0xc8);
  g.setb(0x1d5f7c, 0);
  g.setd(0x10cd27, 0x80);
  g.setd(0x10cd2b, 0x80);
  if (g.b(0x13898e) === 1 || g.b(0x10cdd5) !== 0xff) return yield* newGame(g);
  if (g.b(0x1cd2f6) !== 0) return g.unsupported(0x5143c, 'front end with [0x1cd2f6] set');
  if (g.b(0x6719f) !== 0) return yield* newGame(g); // code-object byte (level restart)
  if (g.b(0x1d5f48) === 0) {
    if (g.b(0x115e6a) === 0 || g.b(0xff352) === 0) { g.setb(0x115e6b, 0); g.setb(0x115e6c, 1); }
    else { g.setb(0x115e6b, 1); g.setb(0x115e6c, 0); }
  }
  g.setb(0x1d5f48, 0);
  if (g.b(0x1d633e) === 0) {
    snd.soundShutdown(g);
    snd.soundStartup(g, 0x5622, 0x46, S(0x6e84c));
    snd.musicVolume(g);
    snd.loadMenuEffects(g); // FUN_0004579b
    snd.startMusic(g, 1); // FUN_000457cf
    snd.stopMusic(g); // FUN_0004587a
    g.setb(0x1d633e, 1);
  }
  if (g.b(0xff381) !== 0) g.setb(0xf3d63, g.b(0xf3d65));
  g.setd(0x1dfc81, randAlt(g) & 3);
  g.setd(0x1dfc85, randAlt(g) & 3);
  yield* menuScreen(g);
  g.setw(0xf3db7, 0xad8);
  g.m.w16((g.d(0xf4158) + S(0xc00f0)) >>> 0, 0);
  for (const a of [0x136395, 0x136396, 0x136397, 0x136398, 0x136399, 0x13639a, 0x13639b, 0x138991]) g.setb(a, 0);
  g.setw(0x10d3f7, 0x1388);
  screen.fn6f339(g, 8, 0, 0x638);
  g.setb(0xfe974, 1);
  g.setw(0xf3db7, 0xad8);
  if (g.b(0xfe91e) !== 0) return g.unsupported(0x5168d, 'multiplayer menu');
  g.setb(0x138991, 1);
  buttonsIdle(g);
  return yield* menuLoop(g);
}
export const frontEnd = (g) => drive(frontEndFrames(g));

// 0x5159c: one pass per frame until a button acts
function* menuLoop(g) {
  const hot = IMPL.get(0x69ae3);
  const fade = IMPL.get(0x82629);
  for (;;) {
    timePoint(g, 0x5159c);
    g.setb(0x1dccdd, 0);
    drawButtons(g);
    drawOptions(g);
    if (g.sb(0x13639b) < 2) g.setb(0x13639b, 0);
    if (g.sb(0x13639b) < 2) {
      timePoint(g, 0x515c6); // a recorded environment: the mouse events before the hot spot check
      hot(g);
      buttonsIdle(g);
      g.setb(0x1dccdc, 0xff);
      const k = inkey(g); // FUN_0006eb1d
      if (k !== null) {
        g.setb(0x1dccdc, k & 0xff);
        if (((k & 0xff) === 0x78 || (k & 0xff) === 0x58) && g.m.u8((g.d(0xf4158) + S(0xc00ea)) >>> 0) !== 0) {
          return g.unsupported(0x515fa, 'menu key X with the cheat flag (FUN_00054598)');
        }
      }
    } else return g.unsupported(0x51608, 'menu countdown ([0x13639b] >= 2)');
    if (g.b(0xfe91e) !== 0) return g.unsupported(0x5161e, 'multiplayer menu');
    fade(g); // FUN_00082629
    yield 'swap';
    screen.callPtr(g, 0xf4348, 3);
    if (g.b(0x136395) === 2) return yield* newGame(g);
    if (g.b(0x136397) === 2) return g.unsupported(0x5168d, 'menu: multiplayer');
    if (g.b(0x136398) === 2) return g.unsupported(0x5175e, 'menu: credits/options screen');
    if (g.b(0x136396) === 2) return g.unsupported(0x51834, 'menu: load game');
    if (g.b(0x13639c) === 2) return g.unsupported(0x518c8, 'menu: replay');
    if (g.b(0xff312) !== 0xff) {
      g.setb(0xff312, g.b(0xff312) - 1);
      if (g.b(0xff312) === 0) return g.unsupported(0x55e20, 'menu time-out (demo)');
    }
    // 0x516f4: after a key, [0x1a4709] = 0 and AL = 0x2e would start the game. AL is EAX of
    // `MOV EAX,3; CALL [0xf4348]`: the VGA swap wait FUN_00081712 keeps EAX (PUSHAD/POPAD), so
    // AL = 3 and the start branch is not taken in the menus' VGA mode.
    if (g.b(0x1dccdc) !== 0xff) {
      if (g.d(0xf4348) - 0x20f000 !== 0x81712) return g.unsupported(0x5170e, 'menu key with a non-VGA swap entry');
      g.setb(0x1a4709, 0);
    }
  }
}

// FUN_00055cec: New Game
function* newGame(g) {
  for (let i = 0; i < 0x3c; i++) { yield 'retrace'; screen.callPtr(g, 0xf4350); }
  snd.fadeSequence(g, 0, 2); // FUN_0002340e
  snd.soundShutdown(g);
  snd.soundStartup(g, 0x2b11, 0x46, S(0x6e84c));
  snd.musicVolume(g);
  if (g.b(0x115e6a) !== 0) {
    if (g.b(0x115e6b) !== 0) toSvga(g); // FUN_00081dbe
    else screen.fn81c84(g);
  }
  if (g.b(0xfe91e) === 0) fn49358(g, 2);
  g.setb(0x138db6, 0);
  if (g.b(0x10cdd5) !== 0xff) g.setb(0xf3d63, g.b(0x10cdd5));
  if (g.b(0xfe91e) === 0 && g.b(0x138990) === 0 && g.b(0x13898e) === 0 && g.b(0xf3d63) === 1 &&
    g.b(0x10d40e) === 0 && g.b(0x1cd2f6) === 0) {
    yield* screen.fn825e4Frames(g, 0x300);
    g.m.fill(S(0x1b3af0), 0x300, 0);
    yield* jv.playCutsceneFrames(g, 2, 3, 3); // the briefing film (off when Scenes is off)
  }
  g.setb(0x138990, 1);
  g.setb(0xfe91d, 0);
  g.setd(0xfe948, 0x03020100);
  g.setd(0xfe950, 0x03020100);
  g.setb(0xfe949, 1);
  g.setb(0xff337, 1);
  g.setb(0x138984, 1);
  return 'level'; // CALL 0x5637a (then JMP 0x56018)
}

// FUN_00081dbe: back to SVGA for the level
function toSvga(g) {
  if (g.b(0x115e6a) === 0) return;
  if (g.b(0xff352) !== 0) return;
  g.setb(0x1d5b05, 1);
  if (g.b(0xf3e93) === 0) screen.fn825e4(g, 0x300);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  screen.callPtr(g, 0xf433c);
  g.setb(0xfe976, 0);
  g.setb(0xff352, 1);
  g.setw(0xf4104, 0x250);
  g.setw(0xf4108, 0x180);
  vesa.fn1abf0(g);
  screen.callPtr(g, 0xf434c);
  vesa.fn82005(g);
  screen.fn6ec4c(g);
  screen.fn6f339(g, 8, 0, ((((g.d(0xf412c) - 2) >>> 1) << 3) >>> 0));
  if (g.b(0xf3e93) === 0) {
    screen.callPtr(g, 0xf4334);
    screen.fn2d70e(g);
    screen.fn35678(g);
    screen.fn356a1(g);
    screen.fn3581c(g);
    screen.fn368b8(g);
    screen.fn69ab7(g);
    // FUN_00081eba: view origin back by half a screen, clamped to the map
    g.setd(0xf3f60, (g.d(0xf3f60) - 0xa0) >>> 0);
    if (g.d(0xf3f60) & 0x80000000) g.setd(0xf3f60, 0);
    g.setd(0xf3f64, (g.d(0xf3f64) - 0x64) >>> 0);
    if (g.d(0xf3f64) & 0x80000000) g.setd(0xf3f64, 0);
    if (((g.d(0xf3f60) + 0x280) & 0xffff) >= g.w(0xf3d17)) g.setd(0xf3f60, ((g.d(0xf3f60) & 0xffff0000) | ((g.w(0xf3d17) - 0x280) & 0xffff)) >>> 0);
    if (((g.d(0xf3f64) + g.d(0xf412c)) & 0xffff) >= g.w(0xf3d19)) g.setd(0xf3f64, (((g.d(0xf3f64) & 0xffff0000) | g.w(0xf3d19)) - g.d(0xf412c)) >>> 0);
    g.setb(0x1d5b05, 0);
    screen.fn8259c(g, S(0x1b3af0), 0x100);
  }
  g.setb(0xf3e93, 0);
  if (g.b(0xfe91e) === 0) g.setb(0xff36d, g.b(0x1d5b22));
}

export { fn1c454 };
