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

// Game Control FUN_0008bcf4 from the menu (button at 285,215): [oracle] gc1 / gc2, the oracle's
// wait 0x8cb58#n is the port's dialog frame n + 8
const GC = '18299f4008e362a1459fd00edae6cf859e97f9ff516d5ec56678e6ef4a71688a'; // gc1 0x8cb58#5
const GC_HIGH = '31f1b8cd3ec06e59ae5e351910636ee37342eef74e653ce311b76c856d74d2cc'; // gc2 #8: High pressed
const GC_GAMMA = 'edca8f41ddb8b3228f2fea87d63ae4ebb25ff38574f4d232f2e0203b4d8301ea'; // gc2 #12: gamma knob at 0
const GC_OK = '10e2e580b158a53d459dc28c7b9390eb549aae6e83e7b3cd8ac83e65d7eb04ef'; // gc2 #16: Ok pressed
const GC_BACK = '12d2267eb7d3acf43fcc7e0d0986a080413efcca230c783af39f66bdf5c07e08'; // gc2 loop head 4
const OPEN_GC = 'L2:make:0x32;F3:brk:0xb2;F5:mouse:1,0,1140,860;F6:mouse:2,1,1140,860;F7:mouse:4,0,1140,860';
const click = (n, x, y) => `;F${n}:mouse:1,0,${x},${y};F${n + 1}:mouse:2,1,${x},${y};F${n + 2}:mouse:4,0,${x},${y}`;
const PAL = 0x1b37f0 + 0x1fe000; // live

test('Game Control: drawn as in the oracle; High, the gamma slider, Ok: options kept, back to the game', async () => {
  const pal0 = Buffer.from((await sessionAtDump(dumpPath("r260", 100))).g.m.get(PAL, 0x300));
  const { f, s, r } = await frames(OPEN_GC + click(11, 1312, 672) + click(17, 1128, 928) + click(23, 1256, 992), 4, 40);
  assert.equal(f.F10, GC);
  assert.equal(f.F16, GC_HIGH);
  assert.equal(f.F19, GC_GAMMA);
  assert.equal(f.F24, GC_OK);
  assert.equal(f.L4, GC_BACK);
  assert.equal(r.r, 'continue');
  assert.equal(s.g.b(0x140f1d), 2, '[oracle] scroll speed High');
  assert.equal(s.g.d(0x115eaa), 0, '[oracle] gamma 0');
  const pal1 = Buffer.from(s.g.m.get(PAL, 0x300));
  assert.notDeepEqual(pal1, pal0, 'the gamma applies to the palette at once');
  assert.equal(s.g.b(0x1d5b05), 0);
});

test('Game Control: Esc puts the options back and returns to the menu (negative control: High not kept)', async () => {
  const { f, s, r } = await frames(OPEN_GC + click(11, 1312, 672) + click(17, 1128, 928) + ';F22:make:0x1;F23:brk:0x81', 6, 30);
  assert.equal(f.F16, GC_HIGH);
  assert.equal(r.r, 'modal', 'still in the menu');
  assert.equal(s.g.dialog, 'menu');
  assert.equal(f.F30, '394dd487484bcba6492d868d0b1b5818bb41de9706c82c10e17f1cbe831f86d8', '[oracle] gc3 0x8b184#20: the menu again');
  assert.equal(s.g.b(0x140f1d), 1, 'scroll speed back to Med');
  assert.equal(s.g.d(0x115eaa), 2, 'gamma back to 2');
});

// Sound Control FUN_0008cdea from the menu (button at 285,232): [oracle] sc1, wait 0x8da53#n is the
// port's dialog frame n + 8 (n + 7 while a click is held)
const SC = {
  2: 'a0c19a215615a25d0c6a13596d260c56d8ec14e274c980c21efaf2bf42800d9d', // opened
  5: '332eec4bf6655567ebbc3317429bb166c504a9dd5d54ac08c01061470fa9ad98', // music volume down pressed
  10: '94156d172846b8ff1ef32d7580f2d306bfc3d07e73732c68e96cdd2359f2e536', // effects slider at 3
  15: 'ac04a5eddba7f3dfa0b1d262771238ab916cbcf92df200f0f205a9b7f027694a', // music Off pressed
  20: '9276e219762c2ec3ede2a4b4ae5db540c8c11b7ad4bca6cb558705dfdb0f5dc6',
  26: 'acd3c46859f89a9e1cc8ac733f319df06baddf56fed9a43777398a434c865978', // Ok pressed
};
const OPEN_SC = 'L2:make:0x32;F3:brk:0xb2;F5:mouse:1,0,1140,928;F6:mouse:2,1,1140,928;F7:mouse:4,0,1140,928';
const SC_CLICKS = click(11, 1100, 752) + click(16, 1152, 912) + click(21, 1312, 684);

test('Sound Control: drawn as in the oracle; music volume, effects slider, music Off, Ok kept', async () => {
  const { f, s, r } = await frames(OPEN_SC + SC_CLICKS + click(33, 1256, 992), 4, 50);
  assert.equal(f.F10, SC[2]);
  assert.equal(f.F12, SC[5]);
  assert.equal(f.F17, SC[10]);
  assert.equal(f.F22, SC[15]);
  assert.equal(f.F28, SC[20]);
  assert.equal(f.F34, SC[26]);
  assert.equal(f.L4, GC_BACK, '[oracle] sc1 loop head 4');
  assert.equal(r.r, 'continue');
  assert.equal(s.g.b(0x13446d), 0x70, '[oracle] music volume 14 * 8');
  assert.equal(s.g.b(0x13446f), 0x18, '[oracle] effects volume 3 * 8');
  assert.equal(s.g.b(0x134469), 0, '[oracle] music off');
  assert.equal(s.g.b(0x13446b), 1, '[oracle] effects on');
});

test('Sound Control: Esc puts the sound settings back and returns to the menu (negative control)', async () => {
  const { f, s, r } = await frames(OPEN_SC + SC_CLICKS + ';F30:make:0x1;F31:brk:0x81', 6, 36);
  assert.equal(f.F22, SC[15]);
  assert.equal(r.r, 'modal');
  assert.equal(s.g.dialog, 'menu');
  assert.equal(s.g.b(0x13446d), 0x7f);
  assert.equal(s.g.b(0x13446f), 0x28);
  assert.equal(s.g.b(0x134469), 1);
});

// Ctrl+R (0x1859f): the restart question FUN_0008b7d2 (box FUN_0008b955), Enter: OPTIONS.CFG,
// the fade, the level loaded and started again (0x5637a, 0x56018). [oracle] cr1: the box frame
// (0x8b903#3) equal; at the new level's third loop head the memory is equal outside the
// timing classes (the restart's fade passes fewer ticks in the port: the speech face state
// 0xf4164 / 0x129d94 and the portrait pixels follow the tick count)
const RESTART_BOX = '533dec7f3ab76b12d2f7ddcaa252d4dffbd266ab429e8a3c492fbd9defe59273';

test('Ctrl+R: the restart box drawn as in the oracle; Enter restarts the level', async () => {
  const { f, s, r } = await frames('L2:make:0x1d;L2:make:0x13;F1:brk:0x93;F2:brk:0x9d;F5:make:0x1c;F6:brk:0x9c', 6, 20);
  for (const n of [3, 4, 5]) assert.equal(f[`F${n}`], RESTART_BOX, `frame ${n}`);
  assert.equal(r.r, 'exit');
  assert.equal(s.exit.from, 'restart');
  assert.equal(s.restart(), 1, 'level 1 again');
  for (let i = 0; i < 3; i++) { s.addTicks(s.ticksPerPass()); assert.equal(s.pass(), 'continue'); }
});

test('Ctrl+R: Esc keeps the level (negative control)', async () => {
  const { s, r } = await frames('L2:make:0x1d;L2:make:0x13;F1:brk:0x93;F2:brk:0x9d;F5:make:0x1;F6:brk:0x81', 4, 20);
  assert.equal(r.r, 'continue');
  assert.equal(s.exit, null);
});
