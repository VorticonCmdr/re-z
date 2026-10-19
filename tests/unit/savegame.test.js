// Saved games (src/game/subsys/savegame.js): the in-game menu's Save Game writes SAVEn.Z through
// the DOS model's overlay with FUN_0001c5f8, Load Game reads it back with FUN_0001d1a1 and
// replaces the level in place (0x8ddf7). Evidence [oracle]: tools/oracle/emu_m2.py --ingame
// --svga --files-out / --files-in: run sv1 (r260 loop head 100: M, Save Game, Enter) wrote
// SAVE0.Z; run ld1 (r260 loop head 200 with that file: M, Load Game, Enter, Enter) loaded it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { dumpPath, sessionAtDump, runScript, sha } from './ingame.js';
import { dos, DOSBOX_REFERENCE } from '../../src/game/dos.js';

const SAVE = 'L2:make:0x32;F3:brk:0xb2;F5:mouse:1,0,1140,736;F6:mouse:2,1,1140,736;F7:mouse:4,0,1140,736;F11:make:0x1c;F12:brk:0x9c';
const LOAD = 'L2:make:0x32;F3:brk:0xb2;F5:mouse:1,0,1140,672;F6:mouse:2,1,1140,672;F7:mouse:4,0,1140,672;F12:make:0x1c;F13:brk:0x9c;F16:make:0x1c;F17:brk:0x9c';
const SAVE0 = '5b2610af75d3b3d2a7aa8ef5ac1040ec5f95b223e0159137418d4c279c1f7259'; // [oracle] sv1 SAVE0.Z (576590 bytes)
// [oracle] ld1 loop head 5: the units, buildings, groups, effects and map-cell tables
const AFTER_LOAD = [
  [0x162e54, 0xac80, 'baf7e299a58fbca21ef28dc431e3ff647a1abee93d3d40d89260245fa893a0c2'],
  [0x17c0d8, 0xaf0, '527e44a15c00c9179016d7761c344d55fafbaa8e832611a6528a5d28b6476111'],
  [0x1857a4, 0x4380, '37ebb9763286679996411756cb080952b10971230df328b4957c153457eae8a2'],
  [0x149714, 0x157c0, '7f3665b88cf45169bcc10846f034efd34aa091507d77ab52ca9de57597df810a'],
  [0xd7adb, 0x12c04, '96d4f73154fb7701b08d6e28033c2d85c41b5c905f96898d884ea1b0fd90b462'],
];
const live = (a) => a + 0x1fe000;
const fileOf = (s, slot) => dos(s.g).overlay.get(`C:SAVE${slot}.Z`);

async function saveAt100() {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const r = runScript(s, SAVE, 4, { maxFrames: 30 });
  return { s, r, file: fileOf(s, 0) };
}

test('Save Game from the in-game menu: SAVE0.Z byte-identical to the oracle\'s, back in the game', async () => {
  const { s, r, file } = await saveAt100();
  assert.equal(r.r, 'continue');
  assert.equal(s.g.dialog, undefined);
  assert.ok(file, 'the file is in the overlay');
  assert.equal(file.length, 576590);
  assert.equal(crypto.createHash('sha256').update(file).digest('hex'), SAVE0);
  // FUN_0001e257's quirk: a marked group record with +4 = 0 gets +4 = [0xf3f94] [oracle sv1]
  assert.deepEqual([...s.g.m.get(live(0x1858c4), 8)], [0, 0, 0, 0x80, 0, 0xb0, 0x40, 0]);
  // the slot list sees it now (FUN_0008f8cd reads the first byte and the name)
  assert.equal(file[0], 0);
  assert.equal(Buffer.from(file.subarray(1, 9)).toString('latin1'), 'Untitled');
});

test('Save Game: Esc in the save dialog writes nothing (negative control)', async () => {
  const s = await sessionAtDump(dumpPath('r260', 100));
  runScript(s, SAVE.replace('F11:make:0x1c;F12:brk:0x9c', 'F11:make:0x1;F12:brk:0x81'), 6, { maxFrames: 30 });
  assert.equal(fileOf(s, 0), undefined);
  assert.equal(s.g.dialog, 'menu', 'back in the menu');
});

test('Load Game: the port\'s saved game loaded at a later point gives the oracle\'s state', async () => {
  const { file } = await saveAt100();
  const s = await sessionAtDump(dumpPath('r260', 200));
  dos(s.g).overlay.set('C:SAVE0.Z', file);
  const before = AFTER_LOAD.map(([a, n]) => sha(s.g.m.get(live(a), n)));
  const r = runScript(s, LOAD, 5, { maxFrames: 60 });
  assert.equal(r.r, 'continue');
  assert.equal(r.k, 5);
  for (const [i, [a, n, h]] of AFTER_LOAD.entries()) {
    assert.equal(sha(s.g.m.get(live(a), n)), h, `table 0x${a.toString(16)} as in the oracle`);
  }
  const changed = AFTER_LOAD.filter(([, , h], i) => before[i] !== h).length;
  assert.ok(changed >= 3, `negative control: ${changed} of the tables differed before the load`);
  assert.equal(s.g.b(0xff352), 2, '[oracle] [0xff352] = 2 after FUN_00081dbe and the reader');
  assert.equal(s.g.b(0x1d5b05), 0, 'the level clock runs');
});

test('Load Game: Esc in the confirmation keeps the level (negative control)', async () => {
  const { file } = await saveAt100();
  const s = await sessionAtDump(dumpPath('r260', 200));
  dos(s.g).overlay.set('C:SAVE0.Z', file);
  const clock = s.g.d(0xd6a5c);
  runScript(s, LOAD.replace('F16:make:0x1c;F17:brk:0x9c', 'F16:make:0x1;F17:brk:0x81'), 6, { maxFrames: 40 });
  assert.equal(s.g.dialog, 'menu');
  assert.ok(s.g.d(0xd6a5c) >= clock, 'the level clock of this game, not the saved one');
  assert.notEqual(sha(s.g.m.get(live(0x162e54), 0xac80)), AFTER_LOAD[0][2]);
});

test('S key: the save dialog straight from the keyboard, the same SAVE0.Z (oracle sk1), back in the game', async () => {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const r = runScript(s, 'L2:make:0x1f;F1:brk:0x9f;F3:make:0x1c;F4:brk:0x9c', 4, { maxFrames: 20 });
  assert.equal(r.r, 'continue');
  const file = fileOf(s, 0);
  assert.equal(crypto.createHash('sha256').update(file).digest('hex'), 'ed6a3144b75499fc4931345bf5d715f7c9c93af1338011e25680f35beb16edc7', '[oracle] sk1 SAVE0.Z');
  assert.notEqual(crypto.createHash('sha256').update(file).digest('hex'), SAVE0, 'negative control: not the state of the menu save');
  assert.equal(s.g.b(0x1d5b05), 0);
});

test('L key: the load dialog from the keyboard loads the saved game', async () => {
  const { file } = await saveAt100();
  const s = await sessionAtDump(dumpPath('r260', 200));
  dos(s.g).overlay.set('C:SAVE0.Z', file);
  const r = runScript(s, 'L2:make:0x26;F1:brk:0xa6;F3:make:0x1c;F4:brk:0x9c;F7:make:0x1c;F8:brk:0x9c', 5, { maxFrames: 60 });
  assert.equal(r.r, 'continue');
  assert.equal(sha(s.g.m.get(live(0x17c0d8), 0xaf0)), AFTER_LOAD[1][2], 'the buildings of the saved game');
});

test('DOS model: files kept by the host start in the overlay; a written file is handed back at its close', async () => {
  const kept = new Map([['C:SAVE3.Z', Uint8Array.of(1, 2, 3)]]);
  const got = [];
  const dosProfile = { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' }, overlay: kept, persist: (k, b) => got.push([k, b.length]) };
  const s = await sessionAtDump(dumpPath('r260', 100), { envOpts: { dos: dosProfile } });
  assert.deepEqual([...dos(s.g).overlay.get('C:SAVE3.Z')], [1, 2, 3]);
  runScript(s, SAVE, 4, { maxFrames: 30 });
  assert.deepEqual(got.filter(([k]) => k === 'C:SAVE0.Z'), [['C:SAVE0.Z', 576590]]);
  assert.ok(got.some(([k]) => k === 'C:OPTIONS.CFG'), 'OPTIONS.CFG after the menu');
});
