// The in-game dialogs drawn: the quit confirmation (FUN_0008b317), the pause sign (FUN_000180ed)
// and the in-game menu (FUN_0008a832, src/game/subsys/gamemenu.js), on the host's two-page model
// (src/host/session.js enterPages / renderPages: FUN_0003dc2c copies the displayed page, the
// dialogs draw onto the draw page, swap_wait flips). From run r260 loop head 100.
// Evidence [oracle]: tools/oracle/emu_m2.py --ingame --svga, displayed page at the dialogs'
// frame waits (--svgasnap 0x8b448#N quit, 0x181b0#N pause, 0x8b184#N menu); a dialog frame n of
// the port (tests/unit/ingame.js F<n>) shows what the oracle shows at the (n-1)-th wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dumpPath, sessionAtDump, runScript, sha } from './ingame.js';

async function frames(script, until, maxFrames) {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const f = {};
  const keep = (tag) => (k, ss) => { f[`${tag}${k}`] = sha(ss.render().pixels.subarray(0, 640 * 400)); };
  const r = runScript(s, script, until, { at: keep('L'), frame: keep('F'), maxFrames });
  return { s, f, r };
}

const QUIT_BOX = '7b81c75c54126f0e355cdb94da3219ebe478438b15269b856a4983401849eec4'; // [oracle] quit1 0x8b448#2
const PAUSE = ['c15579dfccd6e9662f06dd703a1130d545b8615e159fa13df7bafb93a1319b5c', // [oracle] pause1 0x181b0#3
  '2cbc6d957476c96567d79ea16761b7a4c29561a7f97b56b35d7822e801aeec78']; // 0x181b0#8 (the sign's other frame)
const MENU = 'f58027a56033e0d4f26d47069cb761ea6be6083930309dd84a20d6b4ac1135e3'; // [oracle] menu1 0x8b184#2..#14
const MENU_ESC = '73200da04a9a881e314407070dad671966a64618bcd2cf552219ad31693c9ff7'; // 0x8b184#16 (Cancel pressed)
const MENU_QUIT_PRESSED = 'f26274fae8da607e7605ae7b3fef5cf4b2e82f62b15cfd1d8319eb62ec64ec04'; // [oracle] menuq 0x8b184#8
const MENU_CONFIRM = 'f3f2b316cee2bb66a62a3c3855b8f1c3fe504705e87cbeb3d7e0cc9d0f458450'; // [oracle] menuq 0x8b448#2

test('quit confirmation box drawn as in the oracle (Ctrl+Q)', async () => {
  const { f, s } = await frames('L2:make:0x1d;L2:make:0x10;F1:brk:0x90;F2:brk:0x9d', 4, 8);
  for (const n of [3, 4, 5, 6, 7, 8]) assert.equal(f[`F${n}`], QUIT_BOX, `frame ${n}`);
  assert.equal(s.g.dialog, 'quit');
  assert.notEqual(f.F1, QUIT_BOX, 'negative control: the first frame still shows the game');
});

test('pause sign drawn as in the oracle, both animation frames (P)', async () => {
  const { f } = await frames('L2:make:0x19;F1:brk:0x99', 4, 10);
  for (const n of [2, 3, 4, 9, 10]) assert.equal(f[`F${n}`], PAUSE[0], `frame ${n}`);
  for (const n of [5, 6, 7, 8]) assert.equal(f[`F${n}`], PAUSE[1], `frame ${n}`);
});

test('in-game menu (M): drawn as in the oracle; Esc presses Cancel and the game goes on', async () => {
  const { f, s, r } = await frames('L2:make:0x32;F2:brk:0xb2;F13:make:0x1;F14:brk:0x81', 6, 30);
  for (let n = 2; n <= 13; n++) assert.equal(f[`F${n}`], MENU, `frame ${n}`);
  assert.equal(f.F16, MENU_ESC);
  assert.equal(r.r, 'continue');
  assert.equal(r.k, 6, 'back in the main loop');
  assert.equal(s.g.b(0x1d5b05), 0, 'level clock runs again');
});

test('in-game menu: Quit Game, the confirmation, Enter leaves the level with code 0x28 (oracle)', async () => {
  const { f, s, r } = await frames('L2:make:0x32;F3:brk:0xb2;F5:mouse:1,0,1140,792;F6:mouse:2,1,1140,792;F7:mouse:4,0,1140,792;F15:make:0x1c;F16:brk:0x9c', 6, 40);
  assert.equal(f.F8, MENU_QUIT_PRESSED, 'the Quit Game button pressed');
  for (const n of [11, 12, 13, 14]) assert.equal(f[`F${n}`], MENU_CONFIRM, `confirmation frame ${n}`);
  assert.equal(r.r, 'exit');
  assert.equal(s.exit.code, 0x28, '[oracle] [0x11598d] = 0x28 at the teardown');
});
