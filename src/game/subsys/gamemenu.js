// The in-game menu FUN_0008a832 (M key, the bottom bar's menu button; command 0xf9 -> 0x472b1
// -> FUN_00017f57): Load Game, Save Game, Quit Game, Game Control, Sound Control, Cancel.
// A dialog like the quit confirmation (src/game/subsys/leave.js): a generator yielding at each
// frame wait; it draws onto the draw page (Draw { screen: true }: the host's page model).
// Static addresses in comments; the sub-dialogs not translated stop at their own address.
import { S } from '../memory.js';
import { IMPL, inkey } from '../pass.js';
import * as screen from '../screen.js';
import { fn229b5 } from '../sound.js';
import { fn8fdca, fn69ab7 } from '../levelstate.js';
import { registerHotspot } from './control.js';
import { pointerSaveUnder } from './present.js';
import * as sys from '../boot-sys.js';
import { sprite, text, hotspots, copyPages, swap, confirmQuit } from './leave.js';

const at = (g, x, y) => [(x + g.d(0x140f72)) >>> 0, (y + g.d(0x140f76)) >>> 0];
const BUTTONS = [0x140f20, 0x140f21, 0x140f22, 0x140f23, 0x140f24];

// FUN_0005bbe6: width of text ESI in font ECX - 0x20 (only the small font 0x1252 is used here)
export function textWidth(g, esi, ecx) {
  const m = g.m;
  g.setd(0x138dcc, (ecx - 0x20) >>> 0);
  if (g.b(0x1d5b1c) !== 0) { g.unsupported(0x5bbf8, 'text width with the double-size font'); return 0; }
  if (g.d(0x138dcc) !== 0x1252) { g.unsupported(0x5bc5d, `text width in font 0x${g.d(0x138dcc).toString(16)}`); return 0; }
  let bp = 0;
  for (;;) {
    let al = m.u8(esi++);
    if (al === 0) return bp;
    // FUN_0005c439 (special characters of the 0x1252 font)
    g.setd(0x1cce99, 0);
    g.setd(0x1d59bd, 0);
    if (SPECIAL_1252.has(al)) { g.unsupported(0x5bc92, `text width of special character 0x${al.toString(16)}`); return bp; }
    if (((al << 24) >> 24) > 0x5a) al = (al - 6) & 0xff;
    bp = (bp + g.b(0x138e02 + al)) & 0xffff;
  }
}
const SPECIAL_1252 = new Set([0x84, 0x94, 0x81, 0x85, 0x83, 0x87, 0x82, 0x8a, 0x88, 0x8b, 0x8c, 0x93, 0x96, 0xa3,
  0x91, 0xa0, 0xa1, 0xa2, 0x95, 0x97, 0x92, 0x80, 0x8e, 0x99, 0x9a, 0xf8, 0xe1, 0xae, 0xaf, 0xa8, 0xad, 0xa5, 0xa4,
  0x02, 0x23, 0x24, 0x5f, 0x26, 0x7e, 0x5e, 0x5c, 0x7c, 0x9c]);

// FUN_0008ec78: the dialog box (frame 0x18af, title ECX at +0x1c/+5, Cancel 0x18b2/3 at
// 0x50/0x8e unless [0x1c5186], Ok 0x18b0/1 at 0x8a/0x8e unless [0x140f6d]; a pressed button shows
// while its counter 0x140f1e / 0x140f1f runs down)
export function dialogFrame(g, eax, ebx, ecx) {
  g.setw(0x140f19, eax);
  g.setw(0x140f1b, ebx);
  sprite(g, ...at(g, eax, ebx), 0x18af);
  sprite(g, ...at(g, g.w(0x140f19) + 0x1c, g.w(0x140f1b) + 5), ecx);
  if (g.b(0x1c5186) === 0) {
    let c = 0;
    if (g.b(0x140f1e) !== 0) { c = 1; g.setb(0x140f1e, g.b(0x140f1e) - 1); }
    sprite(g, ...at(g, 0x50, 0x8e), 0x18b2 + c);
  }
  if (g.b(0x140f6d) === 0) {
    let c = 0;
    if (g.b(0x140f1f) !== 0) { c = 1; g.setb(0x140f1f, g.b(0x140f1f) - 1); }
    sprite(g, ...at(g, 0x8a, 0x8e), 0x18b0 + c);
  }
}

// one menu button: its press counter (bits 1..2 count down while the left button is up), the
// button 0x18be + pressed, the label centred in 0x5a pixels (font 0x130a, colour [0x1cce9d]),
// moved by one pixel while pressed, and the "off" overlay 0x18d0 when [0xf3e93] says so
function button(g, flag, label, y, e93) {
  g.setw(0xf3e93, e93);
  if (g.b(0xfe97d) === 0) {
    let cl = g.b(flag) & 6;
    if (cl !== 0) {
      cl = (((cl >> 1) - 1) << 1) & 0xff;
      g.setb(flag, (g.b(flag) & 1) | cl);
    }
  }
  const esi = g.d(label);
  g.setd(0xf413c, (0x2d - (textWidth(g, esi, 0x1272) >>> 1)) >>> 0);
  const f = g.b(flag);
  const pressed = (f & 0xe) !== 0 ? 1 : 0;
  sprite(g, ...at(g, 0x50, y), 0x18be + (f & 1) + pressed);
  g.setd(0x140f3f, pressed);
  g.setd(0x140f43, pressed);
  const [tx, ty] = at(g, 0x56 + pressed, y + 3 + pressed);
  text(g, (tx + g.d(0xf413c)) >>> 0, ty, esi, 0x130a, g.d(0x1cce9d));
  const v = g.w(0xf3e93);
  if (v !== 0 && (v === 2 || g.b(0xfe91e) !== 0)) sprite(g, ...at(g, 0x50, y), 0x18d0);
}

const done = (g, a) => g.b(a) !== 0 && (g.b(a) & 0xe) === 0;

// FUN_0008a832: returns CF (true: quit the level)
export function* gameMenu(g) {
  const outer = g.dialog;
  g.dialog = 'menu';
  try {
    return yield* menuLoop(g);
  } finally {
    g.dialog = outer;
  }
}

function* menuLoop(g) {
  g.setb(0x140f3c, 0);
  g.setb(0x1d5b05, 1);
  g.setb(0x10d431, 1);
  g.setb(0x10cdce, 0);
  g.setb(0x10d4d3, 2);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  // CALL [0xf433c] with the caller's AX: FUN_00017ee0 left no saved pointer ([0xfe976] = 0), so
  // AX only matters for a new save, which [0xfe974] = 0 excludes
  if (g.b(0xfe976) !== 0) { g.unsupported(0x8a86a, 'menu: pointer save-under with the caller\'s AX'); return false; }
  pointerSaveUnder(g, 0, 0);
  g.setb(0xfe976, 0);
  if (g.b(0xff352) === 0) screen.fn8162e(g);
  else copyPages(g, S(0x1a4208));
  g.setb(0xfe974, 1);
  g.setw(0xf3db7, 0);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
  for (const a of BUTTONS) g.setb(a, 0);
  for (const a of [0x11d630, 0x11d631, 0x11d737, 0x11d73b]) g.setb(a, 0);
  fn229b5(g);
  fn8fdca(g);
  hotspots(g, 0x140850);
  g.setb(0x140f1e, 0);
  g.setb(0x140f1f, 0);
  for (;;) {
    // 0x8a914
    g.setb(0x140f6d, 1);
    dialogFrame(g, 0x48, 0x29, 0x18ca);
    sprite(g, ...at(g, g.w(0x140f19) + 0x40, g.w(0x140f1b) + 0x64), 0x1270);
    IMPL.get(0x82629)(g); // fly_fade
    g.setb(0x140f6d, 0);
    button(g, 0x140f20, 0x140ff0, 0x3d, 1); // Load Game (off in multiplayer)
    button(g, 0x140f21, 0x140ff4, 0x4d, 1); // Save Game
    button(g, 0x140f22, 0x140ff8, 0x5d, 0); // Quit Game
    button(g, 0x140f23, 0x140ffc, 0x6d, 0); // Game Control
    button(g, 0x140f24, 0x141000, 0x7d, (g.b(0x115e5b) | g.b(0x115e5c)) !== 0 ? 0 : 2); // Sound Control
    let ecx;
    if (g.b(0x10d4d3) !== 0) {
      g.setb(0x10d4d3, g.b(0x10d4d3) - 1);
      ecx = g.b(0x140f24); // ECX of the last button's POPAD
    } else {
      g.setb(0x10cde5, 0);
      const k = inkey(g);
      const al = k === null ? 0 : k & 0xff;
      if (al === 0x1b && g.b(0x140f1e) === 0) g.setb(0x140f1e, 5);
      if (BUTTONS.every((a) => g.b(a) === 0) && al === 0x71) {
        g.setb(0x10d4d2, 1);
        const yes = yield* confirmQuit(g);
        g.setb(0x10d4d2, 0);
        if (yes) return leaveMenu(g, true);
      }
      hotspots(g, 0x140850);
      IMPL.get(0x69ae3)(g); // check_hotspots
      ecx = g.w(0xf3cdb); // CX = the cursor x after check_hotspots
    }
    yield* swap(g, 0, ecx, 0x8b184, 0x8b18a);
    if (g.b(0x10cdce) !== 0) return leaveMenu(g, false);
    if (g.b(0x140f1e) !== 0 && (g.b(0x140f1e) & 0xe) === 0) return leaveMenu(g, false);
    if (done(g, 0x140f23)) { // 0x8b1c0
      if (yield* gameControl(g)) { for (const a of BUTTONS) g.setb(a, 0); continue; } // JC 0x8b2c5
      if (g.b(0x10d4d1) !== 0) return leaveMenu(g, true);
      return leaveMenu(g, false);
    }
    if (done(g, 0x140f24) && (g.b(0x115e5b) | g.b(0x115e5c)) !== 0) { g.unsupported(0x8b201, 'in-game menu: Sound Control (FUN_0008cdea)'); return leaveMenu(g, false); }
    if (g.b(0xfe91e) === 0) {
      if (done(g, 0x140f20)) { g.unsupported(0x8b23d, 'in-game menu: Load Game (FUN_0008dbeb)'); return leaveMenu(g, false); }
      if (done(g, 0x140f21)) { g.unsupported(0x8b26c, 'in-game menu: Save Game (FUN_0008e206)'); return leaveMenu(g, false); }
    }
    if (done(g, 0x140f22)) {
      g.setb(0x10d4d2, 1);
      const yes = yield* confirmQuit(g);
      g.setb(0x10d4d2, 0);
      g.m.w16((g.d(0xf4158) + S(0xc00f0)) >>> 0, 0); // the key word
      if (yes) return leaveMenu(g, true);
      for (const a of BUTTONS) g.setb(a, 0); // 0x8b2c5
    }
  }
}

// 0x8b2ed (CLC: back to the game) / 0x8b308 (STC: quit)
function leaveMenu(g, quit) {
  if (!quit && g.b(0xfe91e) !== 0) g.unsupported(0x8b2ed, 'multiplayer FUN_00048ea5');
  fn69ab7(g);
  g.setb(0x10d431, 0);
  if (!quit) g.setb(0x1d5b05, 0);
  return quit;
}

// the menu buttons' hot spot handlers (table 0x140850): a press starts the button's counter
const press = (k) => (g) => { BUTTONS.forEach((a, i) => g.setb(a, i === k ? 5 : 0)); };
registerHotspot(0x8ef3d, (g) => { if (g.b(0xfe91e) === 0) press(0)(g); });
registerHotspot(0x8ef6a, (g) => { if (g.b(0xfe91e) === 0) press(1)(g); });
registerHotspot(0x8ef97, press(2));
registerHotspot(0x8efbb, press(3));
registerHotspot(0x8efdf, (g) => { if ((g.b(0x115e5b) | g.b(0x115e5c)) !== 0) press(4)(g); });

// --- Game Control FUN_0008bcf4 ------------------------------------------------------------------
// Scroll Low/Med/High ([0x140f1d] 0..2), SVGA On/Off ([0x115e6b] / [0x115e6c]), Scenes On/Off
// ([0x1402ac]), the detail slider ([0xff36d] via [0x1c5410]) and the gamma slider ([0x115eaa] via
// [0x1c5412], applied at once). Ok keeps the choices and closes the menu; Cancel (or Esc) puts
// them back and returns to the menu. Returns CF (true: back to the menu).

// a toggle button: counter like the menu's buttons, sprite 0x18b4 + selected + pressed, the label
// (font 0x130a) moved by one pixel while pressed; `centre` centres it in 0xe pixels
function toggle(g, flag, x, y, label, tx, ty, centre) {
  g.setw(0xf3e93, 0);
  if (g.b(0xfe97d) === 0) {
    let cl = g.b(flag) & 6;
    if (cl !== 0) {
      cl = (((cl >> 1) - 1) << 1) & 0xff;
      g.setb(flag, (g.b(flag) & 1) | cl);
    }
  }
  const esi = g.d(label);
  if (centre) g.setd(0xf413c, (7 - (textWidth(g, esi, 0x1272) >>> 1)) >>> 0);
  const f = g.b(flag);
  const pressed = (f & 0xe) !== 0 ? 1 : 0;
  sprite(g, ...at(g, x, y), 0x18b4 + (f & 1) + pressed);
  g.setd(0x140f3f, pressed);
  g.setd(0x140f43, pressed);
  let [px, py] = at(g, tx + pressed, ty + pressed);
  if (centre) px = (px + g.d(0xf413c)) >>> 0;
  text(g, px, py, esi, 0x130a, g.d(0x1cce9d));
  // [0xf3e93] was cleared above; the "off" overlay 0x18d0 is never drawn here
}

function slider(g, y, value) {
  sprite(g, ...at(g, 0x78, y), 0x18d5);
  sprite(g, ...at(g, ((value * 0xd) & 0xffff) + 0x7f, y), 0x18d6);
}

function restoreOptions(g) { // 0x8cca7 / 0x8cd38
  g.setb(0x135281, g.b(0x140f4a));
  g.setb(0x140f1d, g.b(0x140f4b));
  g.setb(0x1402ac, g.b(0x140f4c));
  svgaFlags(g);
  g.setd(0x115eaa, g.d(0x1c541c));
  applyGamma(g, g.d(0x115eaa));
  hotspots(g, 0x140850);
}

function svgaFlags(g) {
  const on = g.b(0x115e6a) !== 0 && g.b(0xff352) !== 0;
  g.setb(0x115e6b, on ? 1 : 0);
  g.setb(0x115e6c, on ? 0 : 1);
}

// FUN_00024856, FUN_00024921 over the palette, FUN_0008269d
function applyGamma(g, eax) {
  sys.gammaTable(g, eax);
  screen.fn24921(g, S(0x1b3af0), S(0x1b37f0), 0x100);
  screen.fn8269d(g);
}

export function* gameControl(g) {
  g.setb(0x140f4a, g.b(0x135281));
  g.setb(0x140f4b, g.b(0x140f1d));
  g.setb(0x140f4c, g.b(0x1402ac));
  g.setb(0x140f3c, 0);
  g.setb(0x10d4d3, 2);
  g.setw(0xf3db7, 0);
  g.setb(0x10cdce, 0);
  g.setw(0x1c5412, g.d(0x115eaa) & 0xffff);
  g.setb(0x140f28, 0);
  g.setb(0x140f29, 0);
  g.setb(g.b(0x135281) !== 0 ? 0x140f28 : 0x140f29, 1);
  const sc = g.b(0x140f1d);
  g.setb(0x140f25, sc === 0 ? 1 : 0);
  g.setb(0x140f26, sc === 1 ? 1 : 0);
  g.setb(0x140f27, sc !== 0 && sc !== 1 ? 1 : 0);
  g.setb(0x140f2a, g.b(0x1402ac) !== 0 ? 1 : 0);
  g.setb(0x140f2b, g.b(0x1402ac) !== 0 ? 0 : 1);
  g.setw(0x1c5410, g.b(0xff36d));
  g.setd(0x1c541c, g.d(0x115eaa));
  svgaFlags(g);
  hotspots(g, 0x1408f4);
  g.setb(0x140f1e, 0);
  g.setb(0x140f1f, 0);
  for (;;) {
    // 0x8be29
    dialogFrame(g, 0x48, 0x29, 0x18cb);
    IMPL.get(0x82629)(g); // fly_fade
    g.setd(0x1cce9d, 0x11);
    toggle(g, 0x140f25, 0x6e, 0x3d, 0x141010, 0x72, 0x40, true); // Low
    toggle(g, 0x140f26, 0x86, 0x3d, 0x141014, 0x8a, 0x40, true); // Med
    toggle(g, 0x140f27, 0x9e, 0x3d, 0x141018, 0xa2, 0x40, true); // High
    g.setd(0x1cce9d, 0x80);
    if (g.b(0xfe91e) !== 0) { g.unsupported(0x8c223, 'Game Control: the detail slider greyed (multiplayer)'); return false; }
    slider(g, 0x70, g.w(0x1c5410));
    toggle(g, 0x140f2a, 0x86, 0x5d, 0x14101c, 0x8c, 0x60, false); // Scenes On
    toggle(g, 0x140f2b, 0x9e, 0x5d, 0x141020, 0xa3, 0x60, false); // Scenes Off
    if (g.b(0x115e6a) === 0) { g.unsupported(0x8c72b, 'Game Control: SVGA unavailable (buttons greyed)'); return false; }
    toggle(g, 0x115e6b, 0x86, 0x4d, 0x14101c, 0x8c, 0x50, false); // SVGA On
    toggle(g, 0x115e6c, 0x9e, 0x4d, 0x141020, 0xa3, 0x50, false); // SVGA Off
    g.setd(0x140f3f, 0);
    g.setd(0x140f43, 0);
    slider(g, 0x80, g.w(0x1c5412));
    for (const [esi, y] of [[0x141024, 0x41], [0x141354, 0x71], [0x14102c, 0x61], [0x141030, 0x51], [0x141358, 0x81]]) {
      text(g, ...at(g, 0x50, y), g.d(esi), 0x130a, g.d(0x1cce9d)); // Scroll, Detail, Scenes, SVGA, Gamma
    }
    sprite(g, ...at(g, 0x70, 0x79), 0x127f);
    sprite(g, ...at(g, 0xb0, 0x78), 0x1276);
    g.setb(0x10cde5, 0);
    const k = inkey(g);
    const al = k === null ? 0 : k & 0xff;
    if (al === 0x1b) return cancelControl(g);
    if (al === 0x0d) return okControl(g);
    if (g.b(0x10d4d3) !== 0) g.setb(0x10d4d3, g.b(0x10d4d3) - 1);
    else if (al === 0x71) {
      g.setb(0x10d4d1, 0);
      g.setb(0x10d4d2, 1);
      const yes = yield* confirmQuit(g);
      g.setb(0x10d4d2, 0);
      if (yes) {
        g.setb(0x10d4d1, 1);
        restoreOptions(g); // 0x8cd38: CLC
        return false;
      }
    }
    hotspots(g, 0x1408f4);
    IMPL.get(0x69ae3)(g); // check_hotspots
    yield* swap(g, 0, g.w(0xf3cdb), 0x8cb58, 0x8cb5e);
    if (g.b(0x10cdce) !== 0) return cancelControl(g);
    if (done(g, 0x140f1e)) return cancelControl(g);
    if (done(g, 0x140f1f)) return okControl(g);
  }
}

function cancelControl(g) { // 0x8cca7: STC unless [0x10cdce]
  restoreOptions(g);
  return g.b(0x10cdce) === 0;
}

function okControl(g) { // 0x8cb9c
  g.setb(0x135281, g.b(0x140f28) !== 0 ? 1 : 0);
  g.setb(0x1402ac, g.b(0x140f2a) !== 0 ? 1 : 0);
  if (g.b(0x140f25) !== 0) g.setb(0x140f1d, 0);
  else if (g.b(0x140f26) !== 0) g.setb(0x140f1d, 1);
  else if (g.b(0x140f27) !== 0) g.setb(0x140f1d, 2);
  else { g.unsupported(0x8cbf5, 'Game Control Ok without a scroll speed (RET with the PUSHAD frame)'); return false; }
  if (g.b(0x115e6a) !== 0) {
    if (g.b(0x115e6b) !== 0) {
      if (g.b(0x1c51b9) !== 0) { g.unsupported(0x8cc21, 'Game Control: SVGA on with [0x1c51b9]'); return false; }
      if (g.b(0xff352) === 0) { g.unsupported(0x8cc32, 'Game Control: switch to SVGA (FUN_00081dbe)'); return false; }
    } else {
      g.unsupported(g.b(0x1c51b9) === 0 ? 0x8cc42 : 0x8cc53, 'Game Control: switch to VGA (FUN_00081c84)');
      return false;
    }
  }
  if (g.b(0xfe91e) === 0) {
    const al = g.w(0x1c5410) & 0xff;
    g.setb(0xff36d, al);
    g.setb(g.b(0xff352) !== 0 ? 0x1d5b22 : 0x1d5b21, al);
    g.setd(0x1c5414, (0x7d0 >>> 2) * ((g.b(0xff36d) + 1) & 0xff));
  }
  return false;
}

// the Game Control hot spot handlers (table 0x1408f4)
const choose = (flags, k) => (g) => flags.forEach((a, i) => g.setb(a, i === k ? 5 : 0));
registerHotspot(0x8f016, choose([0x140f25, 0x140f26, 0x140f27], 0));
registerHotspot(0x8f02c, choose([0x140f25, 0x140f26, 0x140f27], 1));
registerHotspot(0x8f042, choose([0x140f25, 0x140f26, 0x140f27], 2));
registerHotspot(0x8f058, choose([0x140f2a, 0x140f2b], 0));
registerHotspot(0x8f067, choose([0x140f2a, 0x140f2b], 1));
registerHotspot(0x8f0e8, (g) => {
  if (g.b(0x115e6a) === 0) return;
  choose([0x115e6b, 0x115e6c], 0)(g);
  g.setw(0x1c5410, g.b(0x1d5b22));
});
registerHotspot(0x8f10e, (g) => {
  if (g.b(0x115e6a) === 0) return;
  choose([0x115e6b, 0x115e6c], 1)(g);
  g.setw(0x1c5410, g.b(0x1d5b21));
});
// the slider step under the pointer: (x - 0x79 - [0x140f72]) / 13, at most 3 (EAX's high half is
// 0: inkey's XOR EAX,EAX before check_hotspots)
function sliderStep(g, where) {
  const eax = (((g.w(0xf3cdb) - 0x79) & 0xffff) - g.d(0x140f72)) >>> 0;
  const q = Math.floor((eax & 0xffff) / 0xd); // DIV BL; then MOV AH,0
  if (q > 0xff) { g.unsupported(where, 'slider: divide overflow (#DE)'); return null; }
  const v = q > 3 ? 3 : q;
  return { v, eax: ((eax & 0xffff0000) | v) >>> 0 };
}
registerHotspot(0x8eeac, (g) => { // gamma
  const s = sliderStep(g, 0x8eec1);
  if (!s) return;
  g.setw(0x1c5412, s.v);
  g.setb(0xfe97d, 0);
  g.setd(0x115eaa, s.eax);
  applyGamma(g, g.d(0x115eaa));
});
registerHotspot(0x8ef02, (g) => { // detail
  if (g.b(0xfe91e) !== 0) return;
  const s = sliderStep(g, 0x8ef21);
  if (!s) return;
  g.setw(0x1c5410, s.v);
  g.setb(0xfe97d, 0);
});
