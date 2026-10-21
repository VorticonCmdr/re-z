// Whole passes of the campaign levels against the in-game Unicorn oracle [oracle]: from a
// level's first main-loop head (set up from the level_load capture entry with [0xf3d63] = level,
// tests/unit/levels.js; equal to the oracle's own set-up outside classified bytes, levels.test.js)
// the port runs N passes strictly (src/host/session.js, no input, 4 ticks per pass at the swap
// wait) and its whole memory (live 0x21f000..0x860000) is compared with the oracle's after the
// same N passes (tools/oracle/emu_m2.py --ingame --swapticks 4; fixtures
// local/captures/oracle/play/NN_pN.emu.bin, docs/evidence/levels.md "Play"). The differing bytes
// are counted per environment class (tests/unit/levels.js INGAME_CLASSES) and asserted exactly;
// none may differ outside them. The fixtures NN_pN.emu.bin replay the sound card's answers (the port's
// AIL_allocate_sample_handle / AIL_sample_status results, emu_m2.py --ail-returns, NN_pN.ail.json: the
// oracle's Miles stub would choose other sample channels). N is the pass before the level's first untranslated path (or the
// length of the oracle run) as listed in docs/STATUS.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';

const NAMES = Object.keys(INGAME_CLASSES);

function oraclePlay(name) {
  const dir = path.join(DATA_ROOT, 'local/captures/oracle/play');
  const file = path.join(dir, name);
  if (!fs.existsSync(file) || !fs.existsSync(path.join(dir, 'meta.json'))) {
    throw new Error(`SETUP FAILURE: missing oracle fixture ${file} (docs/evidence/levels.md, "Play")`);
  }
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.runs[name]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

// perturb(g): before the first pass; after = [p, fn]: fn(g) after pass p (0-based)
export async function playLevel(level, passes, perturb, after) {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
  if (perturb) perturb(s.g);
  for (let p = 0; p < passes; p++) {
    s.addTicks(4);
    s.pass();
    if (after && after[0] === p) after[1](s.g);
  }
  return s;
}

// [level, passes, counts per class (INGAME_CLASSES order)]; pixels: the pointer save-under reads
// the host's last frame before the pointer (src/host/session.js framePixels), so some bytes agree
const EXPECTED = [
  [2, 2882, [20, 0, 0, 0, 7522, 359, 0, 252, 3, 10, 1, 1]],
  [3, 2983, [20, 0, 0, 0, 2632, 322, 0, 239, 3, 12, 1, 1]],
  [4, 2690, [20, 0, 0, 0, 7489, 366, 0, 241, 3, 12, 1, 1]],
  [5, 2515, [20, 0, 0, 0, 1881, 315, 0, 255, 3, 9, 1, 1]],
  [6, 2721, [20, 0, 0, 0, 2614, 258, 0, 251, 3, 10, 1, 1]],
  [7, 2327, [20, 0, 0, 0, 2655, 205, 0, 244, 3, 8, 1, 1]],
  [8, 2258, [20, 0, 0, 0, 4884, 256, 0, 252, 3, 11, 1, 1]],
  [9, 2128, [20, 0, 0, 0, 7736, 379, 0, 254, 3, 7, 1, 1]],
  [10, 2522, [20, 0, 0, 0, 7378, 270, 0, 253, 3, 6, 1, 1]],
  [11, 2274, [20, 0, 0, 0, 2596, 312, 0, 254, 3, 8, 1, 1]],
  [12, 2439, [20, 0, 0, 0, 5308, 330, 0, 247, 3, 8, 1, 1]],
  [13, 2590, [20, 0, 0, 0, 2677, 254, 0, 254, 3, 10, 1, 1]],
  [14, 2322, [20, 0, 0, 0, 2686, 314, 0, 250, 3, 9, 1, 1]],
  [15, 3012, [20, 0, 0, 0, 2695, 319, 0, 251, 3, 8, 1, 1]],
  [16, 2124, [20, 0, 0, 0, 7723, 264, 0, 251, 3, 10, 1, 1]],
  [17, 2394, [20, 0, 0, 0, 7686, 410, 0, 250, 3, 10, 1, 1]],
  [18, 2844, [20, 0, 0, 0, 7406, 253, 0, 247, 3, 8, 1, 1]],
  [19, 2377, [20, 0, 0, 0, 4206, 257, 0, 248, 3, 9, 1, 1]],
  [20, 2202, [20, 0, 0, 0, 7522, 307, 0, 252, 3, 8, 1, 1]],
];

for (const [level, passes, counts] of EXPECTED) {
  test(`level ${level}: ${passes} passes equal to the oracle outside the classified bytes`, async () => {
    const s = await playLevel(level, passes);
    const name = `${String(level).padStart(2, '0')}_p${passes}.emu.bin`;
    const r = classifyIngame(s.g.m.u8a, oraclePlay(name), NAMES);
    if (process.env.PLAY_PRINT) console.log(level, passes, JSON.stringify(NAMES.map((k) => r.counts[k])));
    assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
    if (counts || !process.env.PLAY_PRINT) assert.deepEqual(NAMES.map((k) => r.counts[k]), counts);
  });
}

test('negative controls: the RNG word and a unit position perturbed at the start are detected', async () => {
  const a = await playLevel(5, 228, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1));
  assert.ok(classifyIngame(a.g.m.u8a, oraclePlay('05_p228.emu.bin'), NAMES).rest.length > 0);
  const b = await playLevel(4, 307, (g) => g.setw(0x162e54 + 0x2c, g.w(0x162e54 + 0x2c) + 1));
  assert.ok(classifyIngame(b.g.m.u8a, oraclePlay('04_p307.emu.bin'), NAMES).rest.length > 0);
});

// Each newly translated gate path leaves a byte the comparison depends on: undoing it after the
// pass that ran it (or changing what only that path reads) must be detected at the level's N.
const UNIT = (i) => 0x162e54 + 0xb8 * i; // static addresses (g.b / g.setb)
const CPUREC = (i) => 0x17e734 + 0x16 * i;
test('negative controls of the gate paths: gun (0x79690), new leader, gathering, CPU split', async () => {
  const rest = (s, name) => classifyIngame(s.g.m.u8a, oraclePlay(name), NAMES).rest.length;
  // level 2, pass 55: unit 18 mans a gun; FUN_00062fba's +0x9d = 5 undone
  const a = await playLevel(2, 73, null, [55, (g) => g.setb(UNIT(18) + 0x9d, 0)]);
  assert.ok(rest(a, '02_p73.emu.bin') > 0);
  // level 5, pass 536: unit 17 leads group 121 (FUN_00076143); the copied word +0x50 cleared
  const b = await playLevel(5, 705, null, [536, (g) => g.setw(UNIT(17) + 0x50, 0)]);
  assert.ok(rest(b, '05_p705.emu.bin') > 0);
  // level 13: the gathering's place table 0x1395aa (read only by FUN_0005fb8d) one pixel off
  const c = await playLevel(13, 321, (g) => g.setw(0x1395aa, g.w(0x1395aa) + 1));
  assert.ok(rest(c, '13_p321.emu.bin') > 0);
  // level 17, pass 233: unit 24 split off into group 131 (FUN_00075bdb); its CPU record +0x11 = 5
  // (0x98bd9) undone
  const d = await playLevel(17, 328, null, [233, (g) => g.setb(CPUREC(131) + 0x11, 0)]);
  assert.ok(rest(d, '17_p328.emu.bin') > 0);
});

// the blocked-robot slide (FUN_00063367) and the robot pathfinder search (0x4a388): undoing one
// byte they write after the pass that ran them must be detected at the level's N
test('negative controls of the movement gates: robot search trace, robot slide flag', async () => {
  const rest = (s, name) => classifyIngame(s.g.m.u8a, oraclePlay(name), NAMES).rest.length;
  const a = await playLevel(11, 383, null, [382, (g) => g.setb(0x135060, g.b(0x135060) ^ 1)]);
  assert.ok(rest(a, '11_p383.emu.bin') > 0);
  const b = await playLevel(3, 457, null, [456, (g) => g.setb(0x138aff, g.b(0x138aff) ^ 1)]);
  assert.ok(rest(b, '03_p457.emu.bin') > 0);
});

// Negative controls of the combat gates (attack order FUN_0007ae1d, state 8, rocket aim state 0x13,
// gun attack FUN_00076af4, fire jets, fire states 0x49, "enemy destroyed" speech): one byte that only
// the path writes, undone after the last pass that ran it, must be detected at the level's N
test('negative controls of the combat gates: attack order, gun attack, enemy destroyed speech, fire jet', async () => {
  const rest = (s, name) => classifyIngame(s.g.m.u8a, oraclePlay(name), NAMES).rest.length;
  // level 11, pass 1726 (before the first attack order of unit 11, a rocket soldier): its x one off
  const a = await playLevel(11, 2274, null, [1726, (g) => g.setw(UNIT(11) + 0x2c, g.w(UNIT(11) + 0x2c) ^ 1)]);
  assert.ok(rest(a, '11_p2274.emu.bin') > 0, 'attack order');
  // level 11, pass 1827: FUN_0004602f's used-phrase bits 0x10d2b5
  const b = await playLevel(11, 2274, null, [1827, (g) => g.setw(0x10d2b5, g.w(0x10d2b5) ^ 0x10)]);
  assert.ok(rest(b, '11_p2274.emu.bin') > 0, 'enemy destroyed speech');
  // level 3, pass 2673: the gun attack's saved aim point 0x1f21a0
  const c = await playLevel(3, 2983, null, [2673, (g) => g.setw(0x1f21a0, g.w(0x1f21a0) ^ 1)]);
  assert.ok(rest(c, '03_p2983.emu.bin') > 0, 'gun attack');
  // level 12, pass 2155: the last burning-ground object (types 0x47..0x4d) a fire jet left: its +0x22 flipped
  const d = await playLevel(12, 2439, null, [2155, (g) => {
    let last = null;
    for (let i = 0; i < 0xc8; i++) {
      const e = 0x1b188c + i * 0x28; // static
      if (g.w(e) & 0x8000) continue;
      const t = (g.d(e + 4) - 0xd5974 - 0x1fe000) / 0x19; // live pointer
      if (t >= 0x47 && t <= 0x4d) last = e;
    }
    g.setb(last + 0x22, g.b(last + 0x22) ^ 1);
  }]);
  assert.ok(rest(d, '12_p2439.emu.bin') > 0, 'fire jet impact');
});

// Scenarios: a level's state at a loop head with bytes poked (tools/dev/poke_dump.mjs), the oracle run
// from the same bytes (tools/dev/ail_script.mjs + emu_m2.py --ail-returns), for paths the level's own
// play does not reach before the economy gates stop it.
// level 3 after 1000 passes, level clock [0xd6a5c] = 0xc0 s: the player holds under 25 % of the
// territory, so FUN_0004533e's losing commentary (FUN_000456ae: a random unused phrase of 10, the computer
// voice FUN_000463b2) runs within the next 40 passes
test('scenario: losing commentary (level 3, clock 0xc0, 40 passes)', async () => {
  const s = await playLevel(3, 1040, null, [999, (g) => g.setd(0xd6a5c, 0xc0)]);
  const r = classifyIngame(s.g.m.u8a, oraclePlay('scen_losing_commentary.emu.bin'), NAMES);
  assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), []);
  assert.ok(s.g.w(0x10d2bb) !== 0, 'the losing commentary ran (used-phrase bits)');
  const t = await playLevel(3, 1040, null, [999, (g) => { g.setd(0xd6a5c, 0xc0); g.setw(0x10d2bb, 0x40); }]);
  assert.ok(classifyIngame(t.g.m.u8a, oraclePlay('scen_losing_commentary.emu.bin'), NAMES).rest.length > 0, 'negative control');
});
