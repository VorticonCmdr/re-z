// Whole main-loop passes of the idle_long scenario (docs/evidence/scenarios/idle_long.json:
// idle level 1, loop-head RAM dumps local/captures/scenarios/idle_long/tick<k>.mem, range
// 0x2ce000..) with units standing on captured flags: unit 10 (soldier, state 1) on the flag
// of territory 0, the vehicles 11 and 15 (kind 1, state 0x3a) on flag cells. Every pass runs
// the flag terrain handler FUN_00078390 (src/game/subsys/flags.js) for them: the soldier
// through the class table 0x13b624 of FUN_00077c48, the vehicles through FUN_00077eea and the
// table. The port runs pass k (non-strict) and is compared with dump k+1, restricted to the
// unit table, the territories, the waypoint pool and the groups.
//
// Tolerated: the gates of other areas recorded by the run (state 0x3a 0x25124, vehicle
// proximity loop 0x13628); the bytes they leave differing are listed per pass and exact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { runPass } from '../../src/game/pass.js';
import { referenceAudio, installDigDriver } from '../../src/game/ail.js';
import { TERRAIN_HANDLERS } from '../../src/game/units.js';

const DIR = path.join(DATA_ROOT, 'local/captures/scenarios/idle_long');
const LO = 0x2ce000;
const SHA = {
  580: 'b7d8a8a49afc8f6412561a84692d21600c130bea10a6dada3ee9cfcf71430a86',
  581: '268f6b19623b7c4a6ceeeb6fa6b14a4f827ca76b969b1bddf971eb88585a8d31',
  582: '99409ba3c616cddd770a6772814feceeb8b54b6363ac170fb393bd776c9d1dde',
  604: '18dcb9896052a789096443037d3541aff7c0e1677427d6add9f0b7a966cb083d',
  605: '29c9eacb61c0d5b016438c4b4063922f4c0a59ec591084a68217335f77e39dc5',
  606: 'a97cc9e76bc2ac6147e23ea4afda3dad79ca5ebb13fff9ade9349e50d797e97c',
  607: '17a291450d4367f9a82fec27e573aa86cf81c41be20ad263d4fd1509fdb20b9f',
};
const cache = new Map();
function dump(k) {
  if (cache.has(k)) return cache.get(k);
  const p = path.join(DIR, `tick${k}.mem`);
  if (!fs.existsSync(p)) {
    throw new Error(`SETUP FAILURE: missing ${p} (capture_scenario.py docs/evidence/scenarios/idle_long.json)`);
  }
  const b = new Uint8Array(fs.readFileSync(p));
  if (crypto.createHash('sha256').update(b).digest('hex') !== SHA[k]) throw new Error(`SETUP FAILURE: checksum ${p}`);
  cache.set(k, b);
  return b;
}

const UNIT0 = S(0x162e54);
const REGIONS = [['units', UNIT0, S(0x16dad4) + 0xb8], ['territories', S(0x17de88), S(0x17de88) + 0x40 * 0x1e],
  ['waypoint pool', S(0xd7adb), S(0xf3cdb)], ['groups', S(0x1857a4), S(0x1857a4) + 0xf0 * 0x48]];
const TOLERATED = new Set([0x25124, 0x13628]);

async function pass(k, perturb) {
  const start = dump(k);
  const exp = dump(k + 1);
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(LO, start);
  const g = new Game(mem, { strict: false });
  const at = (a) => exp[a - LO];
  g.env = {
    timing: { ticksBefore: () => 0, ticksElapsed: (gg) => Math.max(0, at(S(0xfe96d)) - gg.b(0xfe96a)) },
    input: { takeMouseEvents: () => [] },
    audio: referenceAudio(),
    video: { setDac() {}, framePixels: (x, y, w, h) => { const d = g.m.u32(S(0x1a4200)) + 0x12; return exp.slice(d - LO, d - LO + w * h); } },
  };
  installDigDriver(g);
  if (perturb) perturb(g);
  const r = runPass(g);
  const diffs = [];
  for (const [name, lo, hi] of REGIONS) {
    for (let a = lo; a < hi; a++) {
      if (mem.u8(a) === at(a)) continue;
      if (name === 'units') {
        const u = a - UNIT0;
        diffs.push(`u${Math.floor(u / 0xb8)}+${(u % 0xb8).toString(16)}`);
      } else diffs.push(`${name}:${(a - 0x1fe000).toString(16)}`);
    }
  }
  const gates = [...new Set(g.recoveries.map((s) => parseInt(/at 0x([0-9a-f]+)/.exec(s)[1], 16)))];
  return { r, diffs, gates };
}

// differing bytes left by the gated state 0x3a handler of the vehicles 11 and 15
const EXPECTED = {
  580: ['u11+3c', 'u11+98', 'u15+3c', 'u15+98', 'u15+a0'],
  581: ['u11+74', 'u15+74'],
  604: ['u11+3c', 'u11+98', 'u15+3c', 'u15+98', 'u15+a0'],
  605: ['u11+74', 'u15+74'],
  606: ['u11+3c', 'u11+98', 'u15+3c', 'u15+98', 'u15+a0'],
};

for (const k of Object.keys(EXPECTED).map(Number)) {
  test(`idle_long pass ${k} -> ${k + 1}: units on captured flags (FUN_00078390), units/territories/waypoints/groups`, async () => {
    const { r, diffs, gates } = await pass(k);
    assert.equal(r, 'continue');
    assert.deepEqual(gates.filter((a) => !TOLERATED.has(a)), [], 'no other gate');
    assert.deepEqual(diffs, EXPECTED[k]);
  });
}

test('negative control: without the flag handler the terrain-dependent unit fields differ', async () => {
  const saved = TERRAIN_HANDLERS.get(0x78390);
  TERRAIN_HANDLERS.delete(0x78390);
  try {
    const { diffs, gates } = await pass(604);
    assert.ok(gates.includes(0x77ede), 'the handler gate is recorded');
    assert.ok(diffs.length > EXPECTED[604].length, 'unit 10 is checked');
    assert.ok(diffs.includes('u10+60'), 'unit 10 animation byte');
  } finally {
    TERRAIN_HANDLERS.set(0x78390, saved);
  }
});

test('negative control: an unowned flag is captured and the check sees the territory change', async () => {
  // territory 0 (unit 10's flag) made neutral (owner 4) at the loop head
  const { diffs } = await pass(604, (g) => g.setb(0x17de88 + 8, 4));
  assert.ok(diffs.some((d) => d.startsWith('territories:')), 'territory record');
  assert.ok(diffs.includes('territories:17de9e'), 'territory +0x16 = 0x1fe');
  assert.ok(diffs.includes('u12+35'), 'leader 10 captured: its first standing member 12 salutes (state 0x2a)');
});
