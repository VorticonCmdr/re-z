// Leaving a level by the player and starting a new one (src/game/subsys/leave.js, the pass
// tail's keyboard commands, src/game/bootlevel.js restartLevel, src/host/session.js): from the
// ported boot, keys as the INT 9 handler stores them, strict mode throughout. The dialogs and the
// level teardown are translated; their byte-exact check needs the DOSBox capture listed in
// docs/re/NOTES.md ("Leaving a level"); here: the control flow, the state the paths set and
// reset, and that the new level's init ran again (unit start positions equal the first start).
import '../../src/game/level.js'; // module order: see src/game/bootlevel.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { bootToLevel } from '../../src/game/bootlevel.js';
import { Session } from '../../src/host/session.js';
import { scanCodes } from '../../src/host/keyboard.js';
import { S } from '../../src/game/memory.js';

const CTRL = 0x1d, Q = 0x10, P = 0x19, ENTER = 0x1c, ESC = 0x01, A = 0x1e;
async function session(passes = 20) {
  const g = bootToLevel({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} } });
  const start = g.m.u8a.slice(0x21f000, 0x860000);
  const s = new Session(g.m, { env: g.env });
  s.dacFromFadeState();
  for (let i = 0; i < passes; i++) assert.equal(step(s), 'continue');
  return { s, start };
}
function step(s) {
  s.addTicks(s.ticksPerPass());
  const r = s.pass();
  if (r !== 'exit') s.render();
  return r;
}
const keys = (s, ...codes) => codes.forEach((c) => s.keyEvent(c));
// frames until the dialog ends; returns [result, frames]
function untilDone(s, max = 50) {
  for (let n = 1; n <= max; n++) {
    const r = step(s);
    if (r !== 'modal') return [r, n];
  }
  throw new Error('dialog did not end');
}
const hotspotList = (g, from) => {
  const out = [];
  for (let a = from; ; a += 4) { const v = g.d(a); out.push(v); if (v === 0xffffffff) return out; }
};
const units = (m, base) => {
  const out = [];
  for (let i = 0; i < 240; i++) {
    const o = S(0x162e54) + i * 0xb8 - base;
    out.push([m[o + 0x31], m[o + 0x2c] | (m[o + 0x2d] << 8), m[o + 0x2e] | (m[o + 0x2f] << 8)]);
  }
  return out;
};

test('Ctrl+Q, Enter: the quit dialog, the level is left, New Game starts level 1 again (strict)', async () => {
  const { s, start } = await session(20);
  const g = s.g;
  keys(s, CTRL, Q);
  assert.equal(step(s), 'modal', 'Ctrl+Q enters the confirmation');
  assert.equal(g.dialog, 'quit');
  assert.equal(g.b(0x10d431), 1);
  assert.equal(g.b(0x1d5b05), 1, 'level clock stopped');
  assert.deepEqual([g.d(0x140f72), g.d(0x140f76)], [0xa0, 0x64], 'dialog centred for SVGA');
  assert.deepEqual(hotspotList(g, 0x1b10b8), hotspotList(g, 0x140c74), 'the dialog\'s hot spots');
  assert.equal(s.ticksPerPass(), 2, 'dialog frames wait for 2 ticks (AL = 0)');
  keys(s, Q | 0x80, CTRL | 0x80);
  for (let i = 0; i < 3; i++) assert.equal(step(s), 'modal');
  keys(s, ENTER);
  const [r, frames] = untilDone(s);
  assert.equal(r, 'exit');
  // the Enter frame, the pressed button's 5 frames (0x140f1f 5 -> 1), the check after the last wait
  assert.equal(frames, 6);
  assert.deepEqual(s.exit, { exit: 0x13ae4, code: 0x27, from: 'quit' });

  const level = s.restart();
  assert.equal(level, 1);
  assert.equal(g.d(0xf3f78), 0, 'pass counter of the new level');
  assert.equal(g.b(0x1e02b7), 1, 'intro skipped on the way back');
  assert.ok(g.env.dosState.overlay.has('C:OPTIONS.CFG'), 'OPTIONS.CFG written (into the in-memory overlay)');
  assert.equal(g.dialog ?? null, null);
  // the level init ran again: every unit slot as at the first level start (state, team, position)
  assert.deepEqual(units(g.m.u8a.subarray(0x21f000), 0x21f000), units(start, 0x21f000));
  for (let i = 0; i < 60; i++) assert.equal(step(s), 'continue');
  assert.equal(g.d(0xf3f78), 60);
});

test('negative controls: Esc cancels and the level goes on; Q without Ctrl and Ctrl released before the pass do not quit', async () => {
  const { s } = await session(10);
  const g = s.g;
  const svgaHotspots = hotspotList(g, 0x1b10b8);
  keys(s, CTRL, Q);
  assert.equal(step(s), 'modal');
  keys(s, Q | 0x80, CTRL | 0x80);
  for (let i = 0; i < 3; i++) step(s);
  keys(s, ESC);
  const [r, frames] = untilDone(s);
  assert.equal(r, 'continue', 'back in the main loop');
  assert.equal(frames, 6);
  assert.equal(s.exit, null);
  assert.deepEqual([g.b(0x10d431), g.b(0x1d5b05), g.b(0x10d430), g.b(0x11566d)], [0, 0, 0, 0], 'flags reset (0x1791b)');
  assert.deepEqual(hotspotList(g, 0x1b10b8), svgaHotspots, 'the game\'s hot spots back (FUN_00069ab7)');
  const p0 = g.d(0xf3f78);
  for (let i = 0; i < 10; i++) assert.equal(step(s), 'continue');
  assert.equal(g.d(0xf3f78), p0 + 10);
  // Q alone: an unbound key in the tail
  keys(s, Q, Q | 0x80);
  assert.equal(step(s), 'continue');
  assert.equal(s.inDialog, false);
  // Ctrl released before the pass: FUN_0006ea2c sees no Ctrl flag
  keys(s, CTRL, Q, Q | 0x80, CTRL | 0x80);
  assert.equal(step(s), 'continue');
  assert.equal(s.inDialog, false);
});

test('pause: P pauses and P continues; P, Q, Enter leaves the level (exit code 0x2b)', async () => {
  const { s } = await session(10);
  const g = s.g;
  keys(s, P, P | 0x80);
  assert.equal(step(s), 'modal');
  assert.equal(g.dialog, 'pause');
  assert.equal(s.ticksPerPass(), 4, 'pause frames: AL = 3');
  for (let i = 0; i < 5; i++) assert.equal(step(s), 'modal', 'paused');
  keys(s, P, P | 0x80);
  assert.deepEqual(untilDone(s), ['continue', 1]);
  assert.deepEqual([g.b(0x10d431), g.b(0x1d5b05), g.b(0xfe974)], [0, 0, 1]);
  for (let i = 0; i < 5; i++) assert.equal(step(s), 'continue');
  keys(s, P, P | 0x80);
  assert.equal(step(s), 'modal');
  for (let i = 0; i < 4; i++) step(s);
  keys(s, Q, Q | 0x80);
  assert.equal(step(s), 'modal');
  assert.equal(g.dialog, 'quit');
  for (let i = 0; i < 3; i++) step(s);
  keys(s, ENTER, ENTER | 0x80);
  assert.equal(untilDone(s)[0], 'exit');
  assert.equal(s.exit.code, 0x2b);
  assert.equal(s.restart(), 1);
  for (let i = 0; i < 5; i++) assert.equal(step(s), 'continue');
});

test('keyboard commands in the tail: Up/Down mark the message lines, A toggles 0x1d5aba; unported commands stop (strict)', async () => {
  const { s } = await session(5);
  const g = s.g;
  g.setd(0x1c5177, 0);
  keys(s, 0xe0, 0x48, 0xe0, 0xc8); // Up (extended)
  s.addTicks(s.ticksPerPass());
  assert.equal(s.pass(), 'continue'); // not rendered: the message box drawing is not translated
  assert.equal(g.d(0x1c5177), 0xaa);
  keys(s, 0x3b, 0xbb); // F1: control panel pages are not translated
  assert.throws(() => step(s), /0x18793/);
  const t = await session(5);
  const a0 = t.s.g.b(0x1d5aba);
  keys(t.s, A, A | 0x80);
  assert.equal(step(t.s), 'continue');
  assert.equal(t.s.g.b(0x1d5aba), a0 ^ 1);
  // the request is taken by FUN_00068b00 in the next pass (all units in the view): not translated
  assert.throws(() => step(t.s), /0x68b0d/);
});

test('host keyboard: KeyboardEvent.code -> scan codes of the keyboard controller', () => {
  assert.deepEqual(scanCodes('KeyQ', true), [0x10]);
  assert.deepEqual(scanCodes('KeyQ', false), [0x90]);
  assert.deepEqual(scanCodes('ControlLeft', true), [0x1d]);
  assert.deepEqual(scanCodes('Enter', true), [0x1c]);
  assert.deepEqual(scanCodes('Escape', false), [0x81]);
  assert.deepEqual(scanCodes('ArrowUp', true), [0xe0, 0x48]);
  assert.deepEqual(scanCodes('Delete', false), [0xe0, 0xd3]);
  assert.deepEqual(scanCodes('MetaLeft', true), []);
});
