// Whole main-loop passes of the idle_long scenario (docs/evidence/scenarios/idle_long.json:
// idle level 1, loop-head RAM dumps local/captures/scenarios/idle_long/tick<k>.mem from
// 0x2ce000 and low<k>.bin = linear 0..0x10000) with the vehicles 11 and 15 (kind 1, type
// 0x22, state 0x3a): src/game/subsys/vehicles.js (FUN_00025124 / FUN_00057466: turret scan
// and sweep, run-over box, driving with the robot terrain callback 0x788d9, tracks
// FUN_0007db23) and the vehicle list check 0x13628 (src/game/subsys/misc2.js). Unit 15
// drives in passes 477..479. The port runs pass k (non-strict, 70 Hz ticks as recorded) and
// the whole captured range is compared with dump k+1, with the standard segment exclusions
// only (stack, sound-driver interrupt state, timer counters).
//
// Tolerated gates: the particle draw-time memory effects (0x6c2ae / 0x6c3fe, render area);
// the passes are byte-exact with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { segmentExclusions } from './segment.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { runPass } from '../../src/game/pass.js';
import { STATE_HANDLERS } from '../../src/game/subsys/robots.js';
import { referenceAudio, installDigDriver } from '../../src/game/ail.js';

const DIR = path.join(DATA_ROOT, 'local/captures/scenarios/idle_long');
const LO = 0x2ce000;
const SHA = {
  421: '7052904844f2d9bf9054dbde491d6d64e10032715fbd8122c09178ca694a015e',
  422: 'f911ba06c7ddfc2ee98c6e8a89b2b6a5d2f5097fe2865effdb103cdb30053240',
  423: 'f21d7b459dbb6846705a61572e29eb096ca9cdcaa1f81f639118d115c497aa52',
  424: 'e2b0dff34ad7c360eed2b2625a68508afc6e7834f1a27cdf85f10190c34de4cf',
  477: 'f6a44e901cd897009d19a367438d0204020ce9a0d5367b7e94f8206783866301',
  478: 'd241bcdcf8d090d4ecbcfc1d82ca510535e2554a7af72819812a159c533e0377',
  479: 'e4891a45b557a742af89743fbd195cda6ed0b1daf12b3ccce889130f11b73745',
  480: '193e3d2f3088a73663c3465f52fad8de75075a6ee8702b33dd345b39fa4cb705',
  579: '7c0987fa25589c569c6e62a4f948b1ffcdeb8cb642c4503845ada582ded3d41b',
  580: 'b7d8a8a49afc8f6412561a84692d21600c130bea10a6dada3ee9cfcf71430a86',
  581: '268f6b19623b7c4a6ceeeb6fa6b14a4f827ca76b969b1bddf971eb88585a8d31',
  582: '99409ba3c616cddd770a6772814feceeb8b54b6363ac170fb393bd776c9d1dde',
  604: '18dcb9896052a789096443037d3541aff7c0e1677427d6add9f0b7a966cb083d',
  605: '29c9eacb61c0d5b016438c4b4063922f4c0a59ec591084a68217335f77e39dc5',
  606: 'a97cc9e76bc2ac6147e23ea4afda3dad79ca5ebb13fff9ade9349e50d797e97c',
  607: '17a291450d4367f9a82fec27e573aa86cf81c41be20ad263d4fd1509fdb20b9f',
  682: '9da78a12e4c1987e7ff170a072a190c41a60e845a1446fdb91706daad70078a9',
  683: '91dee6daedd98946446a6442cbbeb62af18dabb45a3c3c08e0e42dc173573465',
  684: 'e499fe169ed314015bc94e17c6622bca0e7a8fc67563512f6418cd1442e43a37',
  685: '302cd6e93f105a9e53c81a0fbc96639feab342ff45f98951cbbfccec89d85ce0',
};
const PASSES = [421, 422, 423, 477, 478, 479, 579, 580, 581, 604, 605, 606, 682, 683, 684];
const TOLERATED = new Set([0x6c2ae, 0x6c3fe]);

function file(name, sha) {
  const p = path.join(DIR, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (capture_scenario.py docs/evidence/scenarios/idle_long.json)`);
  const b = new Uint8Array(fs.readFileSync(p));
  if (sha && crypto.createHash('sha256').update(b).digest('hex') !== sha) throw new Error(`SETUP FAILURE: checksum ${p}`);
  return b;
}

const UNIT0 = S(0x162e54);
const name = (a) => {
  if (a >= UNIT0 && a < UNIT0 + 0xf0 * 0xb8) return `u${Math.floor((a - UNIT0) / 0xb8)}+${((a - UNIT0) % 0xb8).toString(16)}`;
  return (a >= S(0xd0000) && a < 0x402000 ? a - 0x1fe000 : a).toString(16);
};

async function pass(k, perturb) {
  const start = file(`tick${k}.mem`, SHA[k]);
  const exp = file(`tick${k + 1}.mem`, SHA[k + 1]);
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(0, file(`low${k}.bin`));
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
  const ex = segmentExclusions();
  const diffs = [];
  for (let a = LO; a < LO + exp.length; a++) {
    if (mem.u8(a) === at(a)) continue;
    if (ex.some(([l, h]) => a >= l && a < h)) continue;
    diffs.push(name(a));
  }
  const gates = [...new Set(g.recoveries.map((s) => parseInt(/at 0x([0-9a-f]+)/.exec(s)[1], 16)))];
  return { r, diffs, gates };
}

for (const k of PASSES) {
  test(`idle_long pass ${k} -> ${k + 1}: vehicles in state 0x3a, whole captured range byte-exact`, async () => {
    const { r, diffs, gates } = await pass(k);
    assert.equal(r, 'continue');
    assert.deepEqual(gates.filter((a) => !TOLERATED.has(a)), [], 'no other gate');
    assert.deepEqual(diffs, []);
  });
}

test('negative control: without the state 0x3a handler the vehicles differ', async () => {
  const saved = STATE_HANDLERS.get(0x3a);
  STATE_HANDLERS.delete(0x3a);
  try {
    const { diffs, gates } = await pass(477);
    assert.ok(gates.includes(0x25124), 'the handler gate is recorded');
    assert.ok(diffs.includes('u15+2c') && diffs.includes('u15+2e'), 'unit 15 does not drive');
    assert.ok(diffs.some((d) => d.startsWith('u11+')), 'unit 11 (standing) is checked');
  } finally {
    STATE_HANDLERS.set(0x3a, saved);
  }
});

test('negative control: the tracks (second random stream) are checked', async () => {
  // unit 15 drives in pass 477: FUN_0007db23 draws from the stream at 0xf3ec1
  const { diffs } = await pass(477, (g) => g.setw(0xf3ec1, g.w(0xf3ec1) ^ 0x5a5a));
  assert.ok(diffs.includes('f3ec1'), 'stream state');
  assert.ok(diffs.some((d) => /^17b[5-9a-f]/.test(d)), 'track records 0x17b520..');
});

test('negative control: a vehicle standing still (stat slot +0x17 bit 0 clear) is seen', async () => {
  const { diffs } = await pass(478, (g) => {
    const rec = g.m.u32(UNIT0 + 15 * 0xb8 + 8);
    g.m.w8(rec + 0x17, g.m.u8(rec + 0x17) & 0xfe);
  });
  assert.ok(diffs.includes('u15+2c') && diffs.includes('u15+2e'), 'unit 15 position');
});
