// The main menu with host input, as the browser drives it (src/host/frontend.js HostInput /
// FrameRunner; canvas pixels = 2 x menu pixels, INT 33h driver position = canvas * 4): every
// button of the hot spot table 0x13825c, strict. Films are skipped with Esc as the player would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostBoot, runUntil, press, click, menuReady, ticks, inMenu } from './hostflow.js';
import { S } from '../../src/game/memory.js';
import { Session } from '../../src/host/session.js';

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

test('menu: SVGA Off, then New Game: the level is set up in VGA mode and its first pass stops at the VGA terrain step (strict)', async () => {
  const h = await toMenu();
  const g = h.g;
  click(h, ...at(268, 98)); // SVGA Off
  click(h, ...at(268, 115)); // Scenes Off (no briefing film)
  click(h, ...at(68, 62)); // New Game
  runUntil(h, () => h.runner.done);
  assert.equal(h.runner.value, 1);
  assert.equal(g.b(0xff352), 0, 'VGA mode');
  const s = new Session(g.m, { env: g.env });
  s.addTicks(4);
  assert.throws(() => s.pass(), (e) => e.where === '0x14bf3' && /0x7e544/.test(e.message));
});

test('menu: Multi-Player and Replay Level stop at their untranslated paths (strict)', async () => {
  for (const [y, where] of [[106, '0x519b1'], [92, '0x518dd']]) {
    const h = await toMenu();
    assert.throws(() => { click(h, ...at(60, y)); runUntil(h, () => false, 400); }, (e) => e.where === where, where);
  }
});
