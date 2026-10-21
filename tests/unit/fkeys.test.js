// F1..F5 (src/game/subsys/fkeys.js): the player's units of a kind / buildings / group leaders,
// nearest first, selected (or the building centred with its panel) one per key press.
// [oracle] fk1: r260 loop head 100, F1 at loop head 2 and 4, F3 at 6, F5 at 8, F2 at 10, F4 at
// 12 (key make at loop head k, break at k + 1); the displayed frames at loop heads 3..14 and the
// memory at 14 (outside the timing classes) equal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dumpPath, sessionAtDump, runScript, sha } from './ingame.js';

const SCRIPT = 'L2:make:0x3b;L3:brk:0xbb;L4:make:0x3b;L5:brk:0xbb;L6:make:0x3d;L7:brk:0xbd;L8:make:0x3f;L9:brk:0xbf;L10:make:0x3c;L11:brk:0xbc;L12:make:0x3e;L13:brk:0xbe';
const FRAMES = {
  3: '19275803e3f9a2a7de0e3243d425cd05163729016330ff95401172b2df3262e0', // F1: the nearest robot selected
  5: '7482270f6a42ffc106187327884a7678f615800f855c2098121799ad9d9bafbb', // F1 again: the next one
  7: 'b05eaf70e0fbcc72675a940730f4518d97d0b22e8cca77b3d6a856d28883b167', // F3: a building centred, its panel
  9: '5aee8d2b6e8aac5346a2a75fad3935c626767a3242c2a043e79f942a8aa77a9d', // F5: a group leader, the panel closed
  11: '775291b53f1581944e547bfcdda20814310896ec881facc2c1f36af8cd99c6f1', // F2
  13: '8608e4e09a21a903b5bd8a852a04ce4839682d2c387a878fa46b74851bf49b02', // F4
  14: 'c0dbaba4c61e8a706a3934a28535ced2de99f68e20d9e6b2446f315da40a7657',
};
const live = (a) => a + 0x1fe000;

test('F1..F5 step through units, buildings and leaders as in the oracle', async () => {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const f = {};
  const r = runScript(s, SCRIPT, 14, { at: (k, ss) => { f[k] = sha(ss.render().pixels.subarray(0, 640 * 400)); } });
  assert.equal(r.r, 'continue');
  for (const [k, h] of Object.entries(FRAMES)) assert.equal(f[k], h, `loop head ${k}`);
  // [oracle fk1] the list cursors at loop head 14
  assert.equal(s.g.d(0x11d700), live(0x1c544d) + 0x10, 'F1 list: the third entry next');
  assert.equal(s.g.d(0x11d708), 0xffffffff, 'F2: no unit of kind 1');
  assert.equal(s.g.d(0x11d714), live(0x1ccc4d), 'F3 list: one building, the cursor wrapped');
  assert.equal(s.g.d(0x11eab4), 0, 'the panel F3 opened was closed by F5');
});

test('negative control: without the key the frame and the lists stay as they were', async () => {
  const a = await sessionAtDump(dumpPath('r260', 100));
  const fa = {};
  runScript(a, '', 7, { at: (k, ss) => { fa[k] = sha(ss.render().pixels.subarray(0, 640 * 400)); } });
  assert.notEqual(fa[5], FRAMES[5]);
  assert.notEqual(fa[7], FRAMES[7]);
  assert.equal(a.g.d(0x11d700), 0, 'no list built ([0x11d700] untouched)');
});
