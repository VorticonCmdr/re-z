// The main menu with host input, as the browser drives it (src/host/frontend.js HostInput /
// FrameRunner; canvas pixels = 2 x menu pixels, INT 33h driver position = canvas * 4): every
// button of the hot spot table 0x13825c, strict. Films are skipped with Esc as the player would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostBoot, runUntil, press, click, menuReady, ticks, inMenu } from './hostflow.js';
import { S } from '../../src/game/memory.js';
import { Session } from '../../src/host/session.js';
import { dumpPath, sessionAtDump, runScript } from './ingame.js';

const at = (mx, my) => [mx * 2, my * 2]; // menu pixel -> canvas pixel

async function toMenu() {
  const h = await hostBoot();
  const g = h.g;
  press(h, 1); // the publisher picture
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
  press(h, 1); // E_logo.jv
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 3);
  ticks(h, 20);
  press(h, 1); // E_intro.jv
  runUntil(h, () => menuReady(g));
  return h;
}

test('menu input: hover lamps, Scenes, SVGA, the gamma bar; Load Game is off without saved games', async () => {
  const h = await toMenu();
  const g = h.g;
  // the reference install: Scenes on, SVGA on (an SVGA card), gamma 2, ten empty save slots
  assert.deepEqual([g.b(0x1402ac), g.b(0x115e6b), g.b(0x115e6c), g.d(0x115eaa), g.b(0x1d6304)], [1, 1, 0, 2, 0xff]);
  // hover over New Game: its lamp state (FUN_00054223); the pointer position is driver / 8
  h.input.mouseEvent(1, 0, ...at(68, 62));
  ticks(h, 8);
  assert.deepEqual([g.w(0xf3cdb), g.w(0xf3cdd)], [68, 62]);
  assert.equal(g.b(0x136395), 1);
  click(h, ...at(268, 115));
  assert.equal(g.b(0x1402ac), 0, 'Scenes Off');
  click(h, ...at(248, 115));
  assert.equal(g.b(0x1402ac), 1, 'Scenes On');
  click(h, ...at(268, 98));
  assert.deepEqual([g.b(0x115e6b), g.b(0x115e6c)], [0, 1], 'SVGA Off');
  click(h, ...at(248, 98));
  assert.deepEqual([g.b(0x115e6b), g.b(0x115e6c)], [1, 0], 'SVGA On');
  // gamma: 12-pixel steps from x = [0x1d5ba7] + 0x23; each step rebuilds the gamma table and
  // uploads the corrected palette (FUN_0008269d)
  const seen = [];
  for (const k of [0, 3, 1, 2]) {
    click(h, ...at(0xc1 + 0x23 + 12 * k + 6, 133));
    seen.push([g.d(0x115eaa), g.env.video.dac[300]]);
  }
  assert.deepEqual(seen.map((s) => s[0]), [0, 3, 1, 2]);
  assert.ok(seen[0][1] < seen[2][1] && seen[2][1] < seen[3][1] && seen[3][1] < seen[1][1], `DAC entry 100 ${seen.map((s) => s[1])}`);
  // Load Game without a saved game: [0x1d6304] = 0xff, the handlers return (FUN_00054247/0005436e)
  click(h, ...at(60, 78));
  assert.equal(g.b(0x136396), 0);
  assert.ok(inMenu(g) && !h.runner.done);
});

test('menu: High Score shows the table, Esc returns; Quit to Dos counts down and ends the program with OPTIONS.CFG', async () => {
  const h = await toMenu();
  const g = h.g;
  click(h, ...at(268, 115)); // Scenes Off
  click(h, ...at(0xc1 + 0x23 + 12 * 3 + 6, 133)); // gamma 3
  click(h, ...at(60, 120)); // High Score
  runUntil(h, () => g.m.u32(S(0x1b10b8) + 0xc) === 0x5484c + 0x20f000);
  assert.equal(g.w(0x140086), 0xff9c, 'the table drawn (second column offsets of FUN_0008a33e)');
  ticks(h, 60);
  press(h, 1); // Esc: back to the front end (JMP 0x5130d)
  runUntil(h, () => menuReady(g));
  assert.equal(g.b(0x136398), 0);
  click(h, ...at(88, 160)); // Quit to Dos
  assert.ok(g.b(0x13639b) >= 2, 'the countdown runs');
  const dos = g.env.dosState;
  dos.overlay.delete('C:OPTIONS.CFG');
  runUntil(h, () => h.runner.done);
  assert.equal(h.runner.value, 'quit');
  const cfg = dos.overlay.get('C:OPTIONS.CFG');
  assert.ok(cfg && cfg.length === 202, 'OPTIONS.CFG written (FUN_0001eae4 at 0x69551)');
  assert.equal(cfg[173], 3, 'gamma');
  assert.equal(cfg[196], 1, 'SVGA flag ([0xff352] from the SVGA choice)');
});

test('menu: SVGA Off, then New Game: the level is set up in VGA mode and plays strictly (terrain step 0x7e544; frames: tests/unit/vga.test.js)', async () => {
  const h = await toMenu();
  const g = h.g;
  click(h, ...at(268, 98)); // SVGA Off
  click(h, ...at(268, 115)); // Scenes Off (no briefing film)
  click(h, ...at(68, 62)); // New Game
  runUntil(h, () => h.runner.done);
  assert.equal(h.runner.value, 1);
  assert.equal(g.b(0xff352), 0, 'VGA mode');
  const s = new Session(g.m, { env: g.env });
  for (let i = 0; i < 3; i++) {
    s.addTicks(4);
    s.pass();
  }
  assert.ok(h.vga.writes > 0, 'the VGA model was drawn into');
});

test('menu: Multi-Player stops at the link set-up screen (strict)', async () => {
  const h = await toMenu();
  assert.throws(() => { click(h, ...at(60, 106)); runUntil(h, () => false, 400); }, (e) => e.where === '0x519b1');
});

const inDialog = (g) => g.m.u32(S(0x1b10b8) + 0xc) === 0x8f3b3 + 0x20f000; // the list dialog's hot spots

test('menu: Replay Level opens the level list (FUN_00093062), Esc returns to the menu, Enter starts level 1', async () => {
  const h = await toMenu();
  const g = h.g;
  click(h, ...at(60, 92));
  runUntil(h, () => inDialog(g));
  ticks(h, 20);
  assert.equal(g.b(0x1156a0), 1, 'level list');
  assert.deepEqual([g.b(0x140ede), g.b(0x140edf)], [1, 1]);
  const name = String.fromCharCode(...g.m.u8a.subarray(S(0x140cc8), S(0x140cc8) + 15));
  assert.equal(name, 'Virgin Soldiers', 'the chosen level\'s name (LEVELS.DAT record 1)');
  // the dialog's rectangles are moved by (0x70, 0x10) while it runs (FUN_000911f6)
  assert.deepEqual([g.w(0x1407d4), g.w(0x1407d6)], [172 + 0x70, 72 + 0x10]);
  press(h, 0x50); // cursor down: level 2 is not reached ([0x115737 + 2] != 0), the choice stays
  ticks(h, 12);
  assert.equal(g.b(0x140ede), 1);
  press(h, 1); // Esc: cancelled, corners drawn back, the menu loop goes on
  runUntil(h, () => inMenu(g) && !inDialog(g));
  assert.deepEqual([g.w(0x1407d4), g.w(0x1407d6)], [172, 72], 'rectangles back (FUN_00091400)');
  assert.equal(g.b(0x13898e), 0);
  click(h, ...at(60, 92));
  runUntil(h, () => inDialog(g));
  ticks(h, 12);
  press(h, 0x1c); // Enter = OK: the button counts to 10, then the front end starts the level
  runUntil(h, () => h.runner.done);
  assert.equal(h.runner.value, 1);
  assert.equal(g.b(0xf3d63), 1);
  assert.equal(g.b(0x10cdd5), 1, 'the level chosen');
});

test('menu: Load Game with a (synthetic) used save slot: the slot list, OK, then the reader stops at the short file (strict)', async () => {
  // a slot header as FUN_0001dd5e reads it: used flag, 0x28-byte name, level; only the header (the
  // rest of a save file is not needed before the gate) [synthetic test input]
  const h = await hostBoot();
  const save = new Uint8Array(43);
  save[0] = 1;
  save.set([...'Synthetic'].map((c) => c.charCodeAt(0)), 1);
  save[41] = 1;
  const g = h.g;
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
  g.env.dosState.overlay.set('C:SAVE3.Z', save); // before the front end reads the slots
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 3);
  ticks(h, 20);
  press(h, 1);
  runUntil(h, () => menuReady(g));
  assert.equal(g.b(0x1d6304), 0, 'Load Game is on');
  click(h, ...at(60, 78));
  runUntil(h, () => inDialog(g));
  ticks(h, 12);
  assert.equal(g.b(0x1156a0), 0, 'save slots');
  assert.equal(g.b(0x140ede), 3, 'the first used slot');
  assert.equal(String.fromCharCode(...g.m.u8a.subarray(S(0x140cc8), S(0x140cc8) + 9)), 'Synthetic');
  // cursor up: no used slot above; FUN_0008f50e then writes the old list position (AL) into both
  // the list position and the choice (0x8f56c), so the choice is the empty slot 0
  press(h, 0x48);
  ticks(h, 12);
  assert.deepEqual([g.b(0x140ede), g.b(0x140edf)], [0, 0]);
  press(h, 0x50); // cursor down: the next used slot
  ticks(h, 12);
  assert.equal(g.b(0x140ede), 3);
  press(h, 0x1c);
  // the 43-byte slot file is too short for the reader (FUN_0001d1a1): its error message path
  assert.throws(() => runUntil(h, () => h.runner.done), (e) => e.where === '0x1ddd5');
  assert.deepEqual([g.b(0x13898e), g.b(0x13898f)], [1, 3]);
});

// The front end's Load Game with the saved game the port wrote in the level (r260 loop head 100,
// the in-game menu's Save Game; tests/unit/savegame.test.js): the slot list, OK, the level load
// with [0x13898e] (the teardown picture FUN_000892cf at 0x88ee1, the reader at 0x143ab): at the
// level's first loop head the units, buildings and groups of the saved game are in memory as
// they were when it was saved, and the level runs on strictly.
test('menu: Load Game with the port\'s own saved game: loaded at the level start, the level runs (strict)', async () => {
  const s100 = await sessionAtDump(dumpPath('r260', 100));
  runScript(s100, 'L2:make:0x32;F3:brk:0xb2;F5:mouse:1,0,1140,736;F6:mouse:2,1,1140,736;F7:mouse:4,0,1140,736;F11:make:0x1c;F12:brk:0x9c', 3, { maxFrames: 30 }); // the save is in the tail: loop head 3 holds the saved state
  const file = s100.g.env.dosState.overlay.get('C:SAVE0.Z');
  const h = await hostBoot();
  const g = h.g;
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
  g.env.dosState.overlay.set('C:SAVE3.Z', file); // before the front end reads the slots
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 3);
  ticks(h, 20);
  press(h, 1);
  runUntil(h, () => menuReady(g));
  assert.equal(g.b(0x1d6304), 0, 'Load Game is on');
  click(h, ...at(60, 78));
  runUntil(h, () => inDialog(g));
  ticks(h, 12);
  assert.equal(g.b(0x140ede), 3, 'the first used slot');
  assert.equal(String.fromCharCode(...g.m.u8a.subarray(S(0x140cc8), S(0x140cc8) + 8)), 'Untitled');
  press(h, 0x1c);
  runUntil(h, () => h.runner.done);
  assert.equal(h.runner.value, 1, 'level 1');
  assert.equal(g.b(0x13898e), 0);
  const tbl = (m, a, n) => Buffer.from(m.get(S(a), n));
  for (const [a, n] of [[0x162e54, 0xac80], [0x17c0d8, 0xaf0]]) {
    assert.ok(tbl(g.m, a, n).equals(tbl(s100.g.m, a, n)), `table 0x${a.toString(16)} as saved`);
  }
  const s = new Session(g.m, { env: g.env });
  for (let i = 0; i < 5; i++) { s.addTicks(4); assert.equal(s.pass(), 'continue'); }
});
