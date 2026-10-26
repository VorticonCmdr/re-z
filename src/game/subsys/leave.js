// Leaving a level by the player (static addresses): the keyboard commands of the pass tail
// (0x17a01..), the pause (0x180ed) and quit confirmation (0x8b317) dialogs and the paths that
// leave the main loop for the new-game loop head 0x13ae4 (src/game/bootlevel.js restartLevel
// runs the rest: the level teardown 0x892cf, the front end and New Game).
//
// Dialogs wait for frames: they are generators that yield at each frame wait ([0xf4348] swap)
// with its AL; src/game/pass.js runModalFrame resumes them once per host frame, with that frame's
// input applied first (as runPass does at the loop head), and the swap (present, ticks, wait)
// runs first in the resumed frame.
// Keyboard: the INT 9 handler's key word [obj2 0xc00f0] (scan << 8 | character) and the shift
// flags [obj2 0xc00ea..0xc00ee] (src/game/input.js keyEvent); inkey reads and clears the word.
import '../level.js'; // first: screen.js and level-ext.js import each other through level.js
import { S } from '../memory.js';
import { TAIL, IMPL, inkey, register } from '../pass.js';
import * as screen from '../screen.js';
import { fn229b5 } from '../sound.js';
import { fn8fdca, fn69ab7 } from '../levelstate.js';
import { Draw } from './draw.js';
import { smallText } from './hud.js';
import { keyCheck48d64, registerHotspot } from './control.js';
import { fortCamera } from './fort.js';
import { selectUnit, deselect, deleteKey } from './orders.js';
import { swapWaitWith, swapWaitVga } from './frame.js';
import { nameField, saveDialog, loadDialog } from './savegame.js';
import { fKey } from './fkeys.js';
import { closePanel, centreOnBuilding } from './building.js';
import { cover } from '../cover.js';
import { pointerSaveUnder } from './present.js';
import { timePoint } from '../timepoint.js';
import { drive } from '../flow.js';
import { gameMenu as gameMenuDialog } from './gamemenu.js';
import { writeOptions } from '../boot-main.js';

const obj2 = (g, off) => (g.d(0xf4158) + S(off)) >>> 0; // [EDI + obj2 immediate]: the DOS-memory copy
const ctrlDown = (g) => g.m.u8(obj2(g, 0xc00eb)) !== 0;

// CALL [0xf4348] with EAX = al from a dialog at `call` (returning to `ret`): the frame boundary
// (the host's input and ticks of the next frame), then SVGA swap_wait (present, the ticks, the
// wait); the call and return sites are time points (src/game/timepoint.js)
export function* swap(g, al, ecx, call, ret) {
  const t = g.d(0xf4348) - 0x20f000;
  if (t !== 0x816a4 && t !== 0x81712) g.unsupported(0xf4348, `dialog frame wait -> 0x${t.toString(16)}`);
  yield al;
  timePoint(g, call);
  if (t === 0x81712) swapWaitVga(g, al); // VGA: FUN_00081712 with the dialog's AL
  else swapWaitWith(g, al, ecx);
  timePoint(g, ret);
}

// CALL [0xf42ec] (the sprite core) with AX, BX, CX, onto the draw page
export function sprite(g, ax, bx, cx) {
  const d = new Draw(g, { screen: true });
  d.sprite(0xf42ec, ax, bx, cx);
  d.done();
}

// FUN_0005bd14 with ESI = the live string pointer
export function text(g, eax, ebx, esi, ecx, edx) {
  const d = new Draw(g, { screen: true });
  smallText(d, eax, ebx, esi, ecx, edx);
  d.done();
}

// FUN_00069ad5: copy the -1-terminated hot spot list `esi` (static) to 0x1b10b8
export function hotspots(g, esi) {
  let edi = 0x1b10b8;
  let v;
  do {
    v = g.d(esi);
    g.setd(edi, v);
    esi += 4;
    edi += 4;
  } while (v !== 0xffffffff);
}

// CALL [0xf433c] (0x812b7, pointer save-under) after FUN_000180c4: AX is what FUN_000229b5 leaves
// (its loop index = the channel count [0x11de82]); only its compare with the saved position
// 0xf3da1 decides (0xfe974 = 0: no new save), BX only when AX is equal
function pointerRestoreAfterStop(g) {
  if (g.d(0x11de54) === 0) { g.unsupported(0x229c3, 'sound off: EAX at CALL [0xf433c] is the caller\'s'); return; }
  const ax = g.d(0x11de82) & 0xffff;
  if (g.b(0xfe976) !== 0 && ax === g.w(0xf3da1)) { g.unsupported(0x81319, 'pointer x equal to the channel count: BX needed'); return; }
  pointerTarget(g, 0xf433c, ax, 0);
}

function pointerTarget(g, ptr, ax, bx) {
  const t = g.d(ptr) - 0x20f000;
  if (t === 0x81056) { screen.callPtr(g, ptr, ax, bx); return; } // VGA: the planar pointer save-under (screen.js fn81056)
  if (t !== 0x812b7) { g.unsupported(ptr, `pointer save-under entry 0x${t.toString(16)}`); return; }
  pointerSaveUnder(g, ax, bx);
}

// ---- dialogs -------------------------------------------------------------------------------

// FUN_000180c4: stop all samples and the speech/face state
function stopSounds(g) {
  fn229b5(g);
  for (const a of [0x11d630, 0x11d631, 0x11d632, 0x11d737, 0x11d73b]) g.setb(a, 0);
}

// FUN_00017ee0: pointer off, copy the displayed page to the draw page (SVGA: through the 1 KB
// buffer 0x1a4208, FUN_0003dc2c) and centre the dialogs (0x140f72/0x140f76)
function dialogScreen(g) {
  stopSounds(g);
  g.setb(0xfe97b, 0);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  pointerRestoreAfterStop(g);
  g.setb(0xfe976, 0);
  g.setd(0x140f72, 0);
  g.setd(0x140f76, 0);
  if (g.b(0xff352) === 0) screen.fn8162e(g);
  else {
    copyPages(g, S(0x1a4208));
    g.setd(0x140f72, 0xa0);
    g.setd(0x140f76, 0x64);
  }
  g.setb(0xfe974, 1);
}

// FUN_0003dc2c: copy the display page [0x131369] to the draw page [0x131365] in 1 KB pieces
// through `buf` (game memory: it keeps the last piece, pixels of the displayed frame, an
// environment input: g.env.video.framePixels); 64 KB windows by FUN_00037bb1 (the bank state
// as the sprite core's: Draw commit)
export function copyPages(g, buf) {
  g.setd(0x13136d, g.b(0x131348) === 1 ? 0x3e800 : 0x4b000);
  const total = g.d(0x13136d);
  const v = g.env && g.env.video;
  if (v && v.pageCopy) v.pageCopy(); // the host's page model: the draw page := the displayed page
  const d = new Draw(g);
  let bank = 0;
  let src = 0xa0000;
  for (;;) {
    d.pf.selectBank(bank + g.d(0x131369));
    d.pf.selectBank(bank + g.d(0x131365));
    src = (src & 0xffff0000) | ((src + 0x400) & 0xffff);
    if ((src & 0xffff) === 0) bank++; // ADD word,0x400; JNC
    g.setd(0x13136d, g.d(0x13136d) - 0x400);
    if (g.d(0x13136d) === 0) break;
  }
  d.done();
  // the last piece read: display page offset total - 0x400 (rows of 640 pixels)
  const px = g.env && g.env.video && g.env.video.framePixels;
  if (!px) { g.unsupported(0x3dc7b, 'page copy needs g.env.video.framePixels'); return; }
  const off = total - 0x400;
  const y0 = Math.floor(off / 640);
  const rows = px(0, y0, 640, Math.ceil((total - y0 * 640) / 640));
  g.m.set(buf, rows.subarray(off - y0 * 640, off - y0 * 640 + 0x400));
}

// FUN_0008b49a: the dialog box (sprite 0x18c9), its hot spots 0x140c74, two text lines
function dialogBox(g) {
  fn8fdca(g);
  const x = g.d(0x140f72), y = g.d(0x140f76);
  sprite(g, (0x48 + x) >>> 0, (0x47 + y) >>> 0, 0x18c9);
  hotspots(g, 0x140c74);
  text(g, (0x50 + x) >>> 0, (0x5b + y) >>> 0, g.d(0x141044), 0x1272, 0x80);
  text(g, (0x50 + x) >>> 0, (0x65 + y) >>> 0, g.d(0x141048), 0x1272, 0x80);
}

// FUN_0008b317: "quit?" confirmation. Enter (or the button whose handler 0x8edf6 sets
// 0x140f1f) confirms, Esc (handler 0x8ee0e, 0x140f1e) cancels; a pressed button shows for 5
// frames. Returns CF (true = confirmed).
export function* confirmQuit(g) {
  const outer = g.dialog;
  g.dialog = 'quit'; // for the host (the port does not draw the dialog box)
  try {
    return yield* confirmQuitLoop(g);
  } finally {
    g.dialog = outer;
  }
}
// the same confirmation with another box and other waits (FUN_0008b7d2, Ctrl+R)
const QUIT_BOX = { at: 0x8b317, box: (g) => dialogBox(g), swap1: 0x8b341, swap2: 0x8b448, yes: 0x8b47e, no: 0x8b480 };
function* confirmQuitLoop(g, dlg = QUIT_BOX) {
  timePoint(g, dlg.at);
  g.setb(0x140f1f, 0);
  g.setb(0x140f1e, 0);
  g.setb(0x10d4d3, 3);
  if (g.b(0x10d4d2) === 0) nameField(g); // FUN_0008e1af (from the save / load dialogs)
  dlg.box(g);
  yield* swap(g, 0, 0x1272 - 0x20, dlg.swap1, dlg.swap1 + 6); // ECX: FUN_0005bd14's font register (high word 0)
  if (g.b(0x10d4d2) === 0) nameField(g);
  dlg.box(g);
  for (;;) {
    const x = g.d(0x140f72), y = g.d(0x140f76);
    if (g.b(0x1c5186) === 0) {
      let ecx = 0;
      if (g.b(0x140f1e) !== 0) { ecx = 1; g.setb(0x140f1e, g.b(0x140f1e) - 1); }
      sprite(g, (0x50 + x) >>> 0, (0x70 + y) >>> 0, 0x18b2 + ecx);
    }
    if (g.b(0x140f6d) === 0) {
      let ecx = 0;
      if (g.b(0x140f1f) !== 0) { ecx = 1; g.setb(0x140f1f, g.b(0x140f1f) - 1); }
      sprite(g, (0x8a + x) >>> 0, (0x70 + y) >>> 0, 0x18b0 + ecx);
    }
    IMPL.get(0x82629)(g); // fly_fade
    g.setb(0x10cde5, 0);
    const k = inkey(g);
    const al = k === null ? 0 : k & 0xff;
    if (g.b(0x10d4d3) !== 0) {
      g.setb(0x10d4d3, g.b(0x10d4d3) - 1);
      continue;
    }
    if (al === 0x1b && g.b(0x140f1e) === 0) g.setb(0x140f1e, 5);
    if (al === 0x0d && g.b(0x140f1f) === 0) g.setb(0x140f1f, 5);
    checkHotspots(g);
    // ECX: check_hotspots leaves CX = the cursor x; the high word is FUN_0005bd14's / the
    // button draws' (0)
    yield* swap(g, 0, g.w(0xf3cdb), dlg.swap2, dlg.swap2 + 6);
    if (g.b(0x140f1f) !== 0 && (g.b(0x140f1f) & 0xe) === 0) { timePoint(g, dlg.yes); return true; }
    if (g.b(0x140f1e) === 0 || (g.b(0x140f1e) & 0xe) !== 0) continue;
    timePoint(g, dlg.no);
    hotspots(g, 0x140850);
    g.setb(0x140f1f, 0);
    g.setb(0x140f1e, 0);
    return false;
  }
}

// FUN_0008b955 (single player, [0x1dc99d] = 0): the box with the restart question
function restartBox(g) {
  fn8fdca(g);
  if (g.b(0x1dc99d) !== 0) { g.unsupported(0x8b963, 'restart box with [0x1dc99d] (multiplayer)'); return; }
  const x = g.d(0x140f72), y = g.d(0x140f76);
  sprite(g, (0x48 + x) >>> 0, (0x47 + y) >>> 0, 0x18c9);
  hotspots(g, 0x140c74);
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x8b9f4, 'restart box texts (multiplayer)'); return; }
  text(g, (0x50 + x) >>> 0, (0x5b + y) >>> 0, g.d(0x14134c), 0x1272, 0x80);
  text(g, (0x50 + x) >>> 0, (0x65 + y) >>> 0, g.d(0x141350), 0x1272, 0x80);
}
const RESTART_BOX = { at: 0x8b7d2, box: restartBox, swap1: 0x8b7fc, swap2: 0x8b903, yes: 0x8b939, no: 0x8b93b };

// FUN_0008b7d2: "restart the level?" (Enter / Esc, the buttons). Returns CF (true: restart)
function* confirmRestart(g) {
  const outer = g.dialog;
  g.dialog = 'restart';
  try {
    return yield* confirmQuitLoop(g, RESTART_BOX);
  } finally {
    g.dialog = outer;
  }
}

// 0x1859f Ctrl+R: the confirmation; yes: OPTIONS.CFG, the fade and the level loaded and started
// again (CALL 0x5637a, JMP 0x56018: the session's restart); no: back to the main loop
function* restartKey(g) {
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x185a8, 'Ctrl+R in multiplayer (FUN_00046a75)'); return 'continue'; }
  stopSounds(g); // FUN_000180c4
  g.setd(0x140f72, 0);
  g.setd(0x140f76, 0);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
  g.setw(0xf3db7, 0);
  dialogScreen(g); // FUN_00017ee0
  g.setb(0x10d431, 1);
  g.setb(0x10d4d2, 1);
  g.setb(0x1dc99d, 0);
  const yes = yield* confirmRestart(g);
  g.setb(0x1d5b05, 0);
  if (yes) {
    g.setb(0x10d431, 0);
    return { exit: 0x5637a, code: g.d(0x11598d), from: 'restart' };
  }
  g.setb(0x11566d, 0);
  g.setb(0x10d431, 0);
  fn69ab7(g);
  g.setb(0x10d431, 0);
  g.setb(0x1d5b05, 0);
  return 'continue';
}

// the dialog box's hot spot handlers (table 0x140c74)
registerHotspot(0x93de4, (g) => { g.setb(0xfe97d, 0); g.setb(0x10cde5, 1); }); // FUN_00093de4: inside the box
registerHotspot(0x93cc7, (g) => { if (g.b(0x10cde5) === 0) g.setb(0x10cdce, 1); }); // FUN_00093cc7: outside
registerHotspot(0x8ee0e, (g) => { // FUN_0008ee0e: cancel button
  if (g.b(0x140f1e) === 0) { g.setb(0x140f1e, 5); g.setb(0x140f1f, 0); }
});
registerHotspot(0x8edf6, (g) => { // FUN_0008edf6: confirm button
  if (g.b(0x140f1f) === 0) { g.setb(0x140f1e, 0); g.setb(0x140f1f, 5); }
});
const checkHotspots = (g) => IMPL.get(0x69ae3)(g);

// 0x1791b / 0x18223: back to the game after a dialog
function resumeGame(g, pause) {
  timePoint(g, pause ? 0x18223 : 0x1791b);
  if (g.b(0xfe91e) !== 0) g.unsupported(0x48eac, 'multiplayer FUN_00048ea5');
  if (pause) g.setb(0xfe974, 1);
  g.setb(0x11566d, 0);
  if (pause) g.setb(0x10d431, 0);
  fn69ab7(g);
  g.setb(0x10d431, 0);
  if (pause) {
    timePoint(g, 0x18249); // the level clock runs again
    g.setb(0x1d5b05, 0);
    g.setb(0xd6877, 0);
    g.setb(0x10d430, 0);
  } else {
    g.setb(0xd6877, 0);
    g.setb(0x10d430, 0);
    g.setb(0x1d5b05, 0);
  }
}

// The level is left: JMP 0x13ae4 after [0x11598d] = code (0x178e6.. / 0x181fb..; the teardown
// 0x892cf and the new-game loop head run in src/game/bootlevel.js restartLevel)
function leave(g, code) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x48fc5, 'multiplayer FUN_00048fbc / FUN_00048f34');
  return { exit: 0x13ae4, code, from: 'quit' };
}

// 0x178a0: Ctrl+Q in the tail (FUN_0006ea2c set 0x10d430). Returns null (resume at 0x17948)
// or the exit.
function* quitKeys(g) {
  if (g.b(0xfe91e) !== 0) g.unsupported(0x48ac8, 'multiplayer FUN_00048abf');
  g.setb(0x1d5b05, 1);
  g.setb(0x10d430, 0);
  g.setw(0xf3db7, 0);
  dialogScreen(g);
  g.setb(0x10d4d2, 1);
  g.setb(0x10d431, 1);
  const yes = yield* confirmQuit(g);
  g.setb(0x10d4d2, 0);
  g.setb(0x10d431, 0);
  if (yes) {
    g.setb(0x1d5f4c, 0); // 0x178fb (after FUN_00048fbc, multiplayer only)
    return leave(g, 0x27);
  }
  resumeGame(g, false);
  return null;
}

// FUN_00043518: the pause sign (sprite 0x12d8 + CX) at AX, BX
function pauseSign(g, ax, bx, ecx) {
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x43521, 'multiplayer pause sign'); return; }
  sprite(g, ax, bx, (ecx + 0x12d8) >>> 0);
}

// FUN_000180ed: pause until P (or Q + confirmation: the level is left). Returns null or the exit.
function* pause(g) {
  g.dialog = 'pause';
  try {
    return yield* pauseLoop(g);
  } finally {
    g.dialog = null;
  }
}
function* pauseLoop(g) {
  timePoint(g, 0x180ed);
  g.setb(0x115786, 3);
  stopSounds(g);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  pointerRestoreAfterStop(g);
  g.setb(0xfe976, 0);
  dialogScreen(g);
  timePoint(g, 0x1811f); // the level clock stops: the ticks of the page copy before it
  g.setb(0x1d5b05, 1);
  const pos = () => (g.b(0xff352) !== 0 ? [0x74 + 0x78, 0x5a + 0x5a] : [0x74, 0x5a]);
  pauseSign(g, ...pos(), 0);
  g.setw(0xf3e93, 0);
  for (;;) {
    IMPL.get(0x82629)(g); // fly_fade
    g.setb(0x11566d, 1);
    if (g.b(0x115786) !== 0) g.setb(0x115786, g.b(0x115786) - 1);
    else keyCheck48d64(g);
    g.setw(0xf3e93, (g.w(0xf3e93) + 1) & 7);
    pauseSign(g, ...pos(), g.w(0xf3e93) >> 2);
    yield* swap(g, 3, (g.w(0xf3e93) >> 2) + 0x12d8, 0x181b0, 0x181b6); // ECX after FUN_00043518's ADD
    if (g.b(0x115786) !== 0) continue;
    g.setb(0x10d431, 1);
    const k = inkey(g);
    if (k === null) continue;
    const al = k & 0xff;
    if (g.b(0xfe91e) === 0 && (al === 0x71 || al === 0x51)) {
      g.setb(0x10d4d2, 1);
      const yes = yield* confirmQuit(g);
      g.setb(0x10d4d2, 0);
      if (yes) return leave(g, 0x2b);
      break;
    }
    if (al === 0x70) break;
  }
  resumeGame(g, true);
  return null;
}

// ---- commands through the order layer (FUN_00046a75 with [0x1436c4] = 1) ------------------

// 0x17eb4 / FUN_0001809c: command 0xf9 (in-game menu) / 0xfa (pause) for this player. With
// [0x1436c4] set, FUN_00046a75 frees the CPU-queue entry of the group of unit [0xf4048] and
// executes at once (0x46bd3); FUN_00046e55 then dispatches 0xf9 to 0x472b1, 0xfa to 0x471e9.
function* playerCommand(g, cmd) {
  g.setw(0xf3e0f, g.b(0xfe91d));
  g.setb(0xff210, cmd);
  g.setb(0x1436c4, 1);
  // FUN_00046a75 (cmd >= 0xf1: the 0xff210 = 5 test and the team-1 test do not apply)
  g.setb(0x1d5abb, 0);
  let immediate = false;
  if (g.b(0x134e88) !== 0) immediate = true;
  else if (g.b(0xfe91e) !== 0) { g.unsupported(0x46ab1, 'multiplayer command queue'); return 'continue'; }
  else if (g.b(0xf3f39) !== 0 && g.b(0x1436c4) !== 0) immediate = true;
  if (immediate) releaseCpuQueue(g); // 0x46bd3
  // FUN_00046e55: 0xf9 / 0xfa are not recorded in a replay; 0x472b1 / 0x471e9
  let r = null;
  if (g.d(0xf3f68) === 0) {
    const al = g.b(0xf3e0f);
    g.setb(0x1d5bb6, al);
    if (g.b(0xfe91d) !== al) g.unsupported(cmd === 0xfa ? 0x47208 : 0x472cc, 'pause/menu for another player');
    else if (cmd === 0xfa) r = yield* pause(g);
    else r = yield* gameMenu(g);
  }
  if (r) return r; // the level was left
  if (!immediate) g.setb(0x1d5abb, 1); // 0x46bc5
  g.setb(0x1436c4, 0);
  return 'continue';
}

// FUN_00096779 for the group of unit [0xf4048] (EBP = that unit; 0x46bd3)
function releaseCpuQueue(g) {
  const m = g.m;
  const ebp = g.d(0xf4048);
  const ebx = (S(0x1857a4) + ((0x48 * m.u8((ebp + 0x5d) >>> 0)) & 0xffff)) >>> 0;
  let esi = S(0xd6a68);
  for (let n = 0; n < 0xf0; n++, esi += 0x10) {
    if (m.u8(esi + 0xe) === 0xff) continue;
    if (m.u32(esi + 4) !== ebx) continue;
    m.w8(esi + 0xe, 0xff);
    return;
  }
}

// 0x17f9e (L) / 0x1800e (S): the load / save dialog straight from the keyboard; quit from it
// (q, Enter): the level is left with code 0x29 / 0x2a; else back to the main loop (JMP 0x14741)
function* saveLoadKey(g, dialog, code) {
  g.setb(0x1d5b05, 1);
  stopSounds(g); // FUN_000180c4
  if (code === 0x2a) { g.setd(0x140f72, 0); g.setd(0x140f76, 0); } // (FUN_00017ee0 sets them again)
  dialogScreen(g); // FUN_00017ee0
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
  g.setb(0x10d431, 1);
  const outer = g.dialog;
  g.dialog = code === 0x2a ? 'save' : 'load';
  try {
    yield* dialog(g);
  } finally {
    g.dialog = outer;
  }
  g.setb(0x10d431, 0);
  if (g.b(0x10d4d1) !== 0) {
    writeOptions(g); // FUN_0001eae4
    g.setb(0x10d4d1, 0);
    return leave(g, code); // [0x11598d] = code, FUN_000892cf, JMP 0x13ae4
  }
  fn69ab7(g);
  g.setb(0x1d5b05, 0);
  return 'continue';
}

// FUN_00017f57: the in-game menu (FUN_0008a832, src/game/subsys/gamemenu.js); OPTIONS.CFG is
// written after it (FUN_0001eae4); Quit Game leaves the level with code 0x28
function* gameMenu(g) {
  g.setb(0x10d431, 1);
  g.setb(0x1d5b05, 1);
  dialogScreen(g);
  const quit = yield* gameMenuDialog(g);
  writeOptions(g); // PUSHFD / FUN_0001eae4 / POPFD
  g.setb(0x1d5b05, 0);
  if (!quit) return null;
  return leave(g, 0x28); // FUN_00048fbc (multiplayer), FUN_0001eae4 and FUN_000892cf: restartLevel
}

// ---- leaving the level ---------------------------------------------------------------------

// FUN_000892cf: fade out, back to VGA, the picture [0x1d6323] (loader.lbm) on the screen and its
// palette; [0xff352] and the word [0xf4108] are restored to the values at the entry
// Frame-stepped (src/game/flow.js): the fade out and the picture's fade in yield per retrace.
export function* levelTeardownFrames(g) {
  const f4108 = g.w(0xf4108);
  g.setb(0x1d5f4c, 0);
  const ff352 = g.b(0xff352);
  if (g.b(0x1d633c) === 0) {
    yield* screen.fn825e4Frames(g, 0x300);
    g.setb(0xfe974, 0);
    screen.fn485ad(g, 3);
    // AX = 0x300 (FUN_000825e4 keeps EAX): never a pointer x, so the old save-under is
    // restored whatever BX is
    screen.callPtr(g, 0xf433c, 0x300, 0); // SVGA 0x812b7 / VGA 0x81056 (from the front end's Load Game)
    g.setb(0xfe976, 0);
    screen.fn82682(g);
    g.setb(0xf3e93, 0);
    screen.fn81c84(g);
    g.setb(0xfe974, 0);
    screen.fn485ad(g, 3);
    screen.callPtr(g, 0xf433c); // VGA entry; no saved pointer (0xfe976 = 0), 0xfe974 = 0: no effect
    g.setb(0xfe976, 0);
    g.setw(0xf4104, 0x140);
    g.setw(0xf4108, 0xc8);
  }
  g.setb(0x1d632e, 1);
  screen.fn55c08(g, S(0x1d6323));
  g.setb(0x1d632e, 0);
  if (g.b(0x1d6339) === 0) {
    screen.savePointerBg(g, 0x115669); // FUN_000807a4
    screen.callPtr(g, 0xf42ec, 0x78, 0x84, 0x31);
    screen.savePointerBg(g, 0x1d6330); // FUN_000807be
  }
  g.setb(0x1d632f, 1);
  screen.callPtr(g, 0xf4348, 0);
  screen.fn8162e(g);
  if (g.b(0x1d6339) === 0 && g.b(0x1d633c) === 0) {
    g.setb(0x115668, 1);
    yield* screen.fn82505Frames(g, S(0x1b3af0), 0x100);
  } else { // 0x893e6: the palette at once
    g.m.copy(S(0x1b37f0), S(0x1b3af0), 0x300);
    screen.fn8269d(g);
  }
  g.setb(0xff352, ff352);
  g.setw(0xf4108, f4108);
}

export const levelTeardown = (g) => drive(levelTeardownFrames(g));
register(0x892cf, levelTeardown); // called by the loading screen FUN_00088eb2 (screen.js)

// CALL [0xf433c] = 0x812b7 from translated code that does not pass AX, BX (e.g. FUN_00081c84):
// allowed only where they cannot matter (no saved pointer, no new save)
screen.addVideoTarget(0x812b7, (g, ax, bx) => {
  if (ax === undefined) {
    if (g.b(0x10d361) === 0 && (g.b(0xfe976) !== 0 || g.b(0xfe974) !== 0)) {
      g.unsupported(0x81307, 'CALL [0xf433c] (0x812b7) without AX, BX');
      return;
    }
    ax = 0;
    bx = 0;
  }
  pointerSaveUnder(g, ax, bx);
});

// ---- keyboard commands (0x17a01..0x17be7) ---------------------------------------------------

// FUN_0004341b / FUN_00043471: Up / Down step through the message lines 0x1c4734 (6 x 0x49)
function messageCount(g) {
  let eax = 0;
  for (let i = 0, edi = 0x1c4734; i < 5; i++, edi += 0x49) if (g.w(edi) !== 0xffff) eax++;
  return eax;
}
function messageStep(g, dir) {
  if (g.d(0x1c5177) !== 0) {
    const n = messageCount(g);
    if (n === 0) return;
    if (n !== 1) {
      for (;;) {
        let ebx = (g.d(0x1c517b) + dir) | 0;
        if (dir < 0 && ebx < 0) ebx = 5;
        if (dir > 0 && ebx === 6) ebx = 0;
        g.setd(0x1c517b, ebx >>> 0);
        if (g.w(0x1c4734 + ((0x49 * (ebx & 0xff)) & 0xffff)) !== 0xffff) break;
      }
    }
  }
  g.setd(0x1c5177, 0xaa);
}

// FUN_00018de1 (Space, the middle button): the held object, the selection or the last pointed unit
function spaceKey(g, middle = false) {
  const team = g.b(0xfe91d);
  if (g.b(0xff37d + team) !== 0xff) { // 0x18df1: a gun / building waits to be placed: the view goes to it (FUN_000686d4), then back by (0x40, 0x20)
    cover('space:held');
    centreOnBuilding(g, g.d(0x1ee584 + team * 4));
    g.setw(0xf3ce3, (g.w(0xf3ce3) - 0x40) & 0xffff);
    g.setw(0xf3ce5, (g.w(0xf3ce5) - 0x20) & 0xffff);
    return;
  }
  if (g.w(0xf3ce1) !== 0) {
    // FUN_00069a31 with the EBX that set_distortion_level 0x43e0d left (src/game/subsys/timers.js). The middle button's call (check_middle_button, a main loop step) gets the EBX the steps
    // before it left: the same value in the oracle in the scenarios checked (displaygates.test.js middle_*: the speech request's words 0xf4168 / 0xf41bc equal) [oracle, three scenarios]
    if (middle) cover('middle:deselect');
    if (g.ebx43e0d === null || g.ebx43e0d === undefined) { g.unsupported(0x18e19, middle ? 'the middle button with a selection: EBX unknown' : 'Space with a selection: EBX of the tail unknown'); return; }
    deselect(g, g.ebx43e0d);
    return;
  }
  if (g.w(0xf3deb) !== 0 && g.d(0xf3f68) === 0) {
    if (middle) cover('middle:reselect');
    selectUnit(g, g.w(0xf3deb));
  }
}

// FUN_00067a4c: drop the pointed unit (follow mode)
function dropPointed(g) {
  if (g.w(0xf3de9) === 0) return;
  g.setw(0xf3de9, 0); // FUN_00067a1d with [0xf3de9] != 0
}

// 0x17a01: the key word AX inkey returned
function* keyCommand(g, ax) {
  const al = ax & 0xff;
  const ah = (ax >> 8) & 0xff;
  if (g.b(0x1cd2f6) !== 0 && al === 0x1b) { g.unsupported(0x17a0e, 'Esc with [0x1cd2f6]: end of level 0x1a3a5'); return 'continue'; }
  if (g.sb(0x1a4709) >= 2) return 'continue';
  if (ah === 0x48) { messageStep(g, -1); return 'continue'; }
  if (ah === 0x50) { messageStep(g, 1); return 'continue'; }
  if (g.b(0x11587b) !== 0) { g.unsupported(0x17a3c, 'keyboard with [0x11587b] (FUN_0001c1e3)'); return 'continue'; }
  const edi = S(0x1c48a1);
  g.m.w16(edi + 0xa, 0);
  g.m.w16(edi, 0xffff);
  const last = obj2(g, 0xc0c3e);
  if (al === 0x20) {
    if (g.m.u8(last) === al) return 'continue';
    g.m.w8(last, al);
    spaceKey(g);
    return 'continue';
  }
  g.m.w8(last, al);
  if (g.d(0xf3f68) === 0 && al === 0x0d) {
    dropPointed(g);
    fortCamera(g);
    return 'continue';
  }
  // 0x17aaa
  if (ctrlDown(g)) {
    if (al === 0x72 || al === 0x52) return yield* restartKey(g); // 0x1859f
    if (al === 0x64 || al === 0x44) { // 0x184c7 Ctrl+D: multiplayer only
      if (g.b(0xfe91e) !== 0) g.unsupported(0x184d0, 'Ctrl+D in multiplayer');
      return 'continue';
    }
    return otherKeys(g, al);
  }
  // F1..F5: 0x18793, 0x187ac, 0x187de, 0x187c5, 0x187f4 (src/game/subsys/fkeys.js)
  if (ah >= 0x3b && ah <= 0x3f) { fKey(g, ah - 0x3a, closePanel); return 'continue'; }
  if (g.b(0x11587b) !== 0) return 'continue';
  if (g.d(0xf3f68) === 0) {
    if (al === 0x61 || al === 0x41) { g.setb(0x1d5aba, g.b(0x1d5aba) ^ 1); return 'continue'; }
    let skip = false;
    if (g.b(0xfe91e) === 0) {
      if (al === 0x6d || al === 0x4d) return yield* playerCommand(g, 0xf9); // 0x17eb4
      if (g.d(0x11d773) === 0 && g.d(0x11d76f) === 0) {
        if (al === 0x6c || al === 0x4c) return yield* saveLoadKey(g, loadDialog, 0x29); // 0x17f9e
        if (al === 0x73 || al === 0x53) return yield* saveLoadKey(g, saveDialog, 0x2a); // 0x1800e
      }
    }
    if (g.b(0xfe968) & 1) skip = true;
    else if (g.b(0xfe91e) !== 0 && g.b(0x10d43d + g.b(0xfe91d)) === 0) skip = true;
    if (!skip && (al === 0x70 || al === 0x50)) return yield* playerCommand(g, 0xfa); // 0x18092
  }
  if (ah === 0x53) { deleteKey(g); return 'continue'; } // 0x1875d
  return otherKeys(g, al);
}

// 0x17bc6
function otherKeys(g, al) {
  if (al === 0x66 && g.d(0x1deb84) !== 0) g.setb(0xfe96e, ~g.b(0xfe96e));
  return 'continue';
}

// 0x187de: the bottom bar's button FUN_0004cc8a ([0x10cbf8] = 1): as F3, the next building
function* panelF3(g) {
  fKey(g, 3, closePanel);
  yield* [];
  return 'continue';
}

TAIL.quitKeys = quitKeys;
TAIL.keyCommand = keyCommand;
TAIL.spaceCommand = spaceKey;
TAIL.menuCommand = (g) => playerCommand(g, 0xf9);
TAIL.panelF3 = panelF3;
