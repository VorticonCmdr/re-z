// The control panel's and the bottom bar's hot spots (src/game/subsys/buttons.js), the radar
// tooltip FUN_00035b51 (src/game/subsys/panel.js) and the clipped pointer save-under
// (src/game/subsys/present.js copyScreen). [oracle] fk2: r260 loop head 100; the pointer to the
// radar (590, 340) and a click there (loop heads 2/3: the view target, the tooltip of the cell),
// a click on the F1 button (18, 386) at 5/6, on the next-building button (78, 386) at 7/8, on
// the portrait (590, 80) at 9/10, the pointer at the right edge (639, 200) from 11 (scrolling),
// back to (300, 200) at 14. Displayed frames at loop heads 3..16 equal; memory at 16 equal
// outside the timing / Miles / pointer-pixel classes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dumpPath, sessionAtDump, runScript, sha } from './ingame.js';

const SCRIPT = 'L2:mouse:1,0,2360,1360;L2:mouse:2,1,2360,1360;L3:mouse:4,0,2360,1360;L5:mouse:1,0,72,1544;L5:mouse:2,1,72,1544;L6:mouse:4,0,72,1544;L7:mouse:1,0,312,1544;L7:mouse:2,1,312,1544;L8:mouse:4,0,312,1544;L9:mouse:1,0,2360,320;L9:mouse:2,1,2360,320;L10:mouse:4,0,2360,320;L11:mouse:1,0,2556,800;L14:mouse:1,0,1200,800';
const FRAMES = {
  3: '0c1d6eb475ef98ddf1e40b1acd27c2e1d3298b8623210c8b992d785307765748',
  4: '252ce3bd9c7ee68daab526e3a0790fa9a65c82c687daf1953df6611ca10f4322',
  6: '5aea9bd267a8326e35777f7a919eafd4007f76f71792cf2864b30522da6e2e7f',
  8: '6eb7139ef9c0af5b88a94036e140c75eef1b998302ca1728a04f2c2daf35e45b',
  10: 'b9079f60a139d50b768fef6852a17ead3bf21f961342aa7c99dde20ef0b742de',
  12: '8db4369ceec50b1ee717a8c973dbeea1c5d71e6dc58dc6b339cf97286c5592f8',
  14: 'ff0988c9f7576d7b800998884afd1175ab616ce30925cee83292ce6248d375de',
  16: '21f832ed10ca9f730943ccc2cc71694ced16c4c440cf4ab14c7431ae8b550abe',
};

async function run(script, until) {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const f = {};
  const r = runScript(s, script, until, { at: (k, ss) => { f[k] = sha(ss.render().pixels.subarray(0, 640 * 400)); } });
  return { s, f, r };
}

test('radar click and tooltip, F1 / building / portrait buttons, edge scrolling: frames as in the oracle', async () => {
  const { f, r } = await run(SCRIPT, 16);
  assert.equal(r.r, 'continue');
  for (const [k, h] of Object.entries(FRAMES)) assert.equal(f[k], h, `loop head ${k}`);
});

test('negative controls: without the clicks the frames differ; the pointer alone over the radar draws the tooltip', async () => {
  const none = await run('', 6);
  assert.notEqual(none.f[3], FRAMES[3]);
  assert.notEqual(none.f[6], FRAMES[6]);
  const hover = await run('L2:mouse:1,0,2360,1360', 4);
  assert.notEqual(hover.f[3], none.f[3], 'the tooltip in the radar');
  assert.notEqual(hover.f[4], FRAMES[4], 'no click: the view does not move');
});

test('the bottom bar\'s menu button (510, 386) opens the in-game menu as in the oracle (mb1 0x8b184#2)', async () => {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const f = {};
  const r = runScript(s, 'L2:mouse:1,0,2040,1544;L2:mouse:2,1,2040,1544;L3:mouse:4,0,2040,1544', 8,
    { frame: (n, ss) => { f[n] = sha(ss.render().pixels.subarray(0, 640 * 400)); }, maxFrames: 3 });
  assert.equal(r.r, 'modal');
  assert.equal(s.g.dialog, 'menu');
  assert.equal(f[2], 'e5673b1c3ff0c88f3e19edd9c55d70f4f6d7b94cf7aee08fe965a88bb84dd862');
});
