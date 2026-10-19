// The level end by the game (0x1a3a5, the enemy fort taken: results screen, level advance, JMP
// 0x55cec) and the start of the next level, against the in-game Unicorn oracle from the same
// synthetic state (tests/unit/nextlevel.js; fixtures local/captures/oracle/nextlevel/NN.emu.bin,
// docs/evidence/levels.md "Next level") [oracle]. Every byte of live 0x21f000..0x860000 at the next
// level's main-loop head (after level 20: the new-game loop head 0x13ae4) is compared; the
// differing bytes are counted per environment class and asserted exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, INGAME_CLASSES, INGAME_ONLY_PASSES, classifyIngame } from './levels.js';
import { nextLevelState } from './nextlevel.js';

const NAMES = Object.keys(INGAME_CLASSES).filter((k) => !INGAME_ONLY_PASSES.includes(k));

function oracleNext(level) {
  const dir = path.join(DATA_ROOT, 'local/captures/oracle/nextlevel');
  const file = path.join(dir, `${String(level).padStart(2, '0')}.emu.bin`);
  if (!fs.existsSync(file) || !fs.existsSync(path.join(dir, 'meta.json'))) {
    throw new Error(`SETUP FAILURE: missing oracle fixture ${file} (docs/evidence/levels.md, "Next level")`);
  }
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.levels[level]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

const classify = (mem, o) => classifyIngame(mem, o, NAMES);

async function run(level, perturb) {
  const { c } = await levelSetupFromCapture(level);
  if (perturb) perturb(c.g);
  const r = await nextLevelState(c, 3);
  return { c, r, ...classify(c.mem.u8a, oracleNext(level)) };
}

// [level, result, counts per class (NAMES order)]
const EXPECTED = [
  [1, { level: 2 }, [20, 1, 0, 22, 7746, 2321, 7]],
  [4, { level: 5 }, [20, 1, 0, 22, 8163, 2317, 7]],
  [12, { level: 13 }, [20, 1, 0, 22, 8160, 2315, 7]],
  [19, { level: 20 }, [20, 1, 0, 22, 7742, 2312, 7]],
  [20, { exit: 0x13ae4, code: 0x2f }, [20, 1, 2, 16, 507, 437, 7]],
];

for (const [level, want, counts] of EXPECTED) {
  test(`level ${level} won: the level end and the next level equal the oracle outside the classified bytes`, async () => {
    const { r, counts: got, rest } = await run(level);
    if (process.env.NEXT_PRINT) console.log(level, JSON.stringify(r.result), JSON.stringify(NAMES.map((k) => got[k])), rest.length);
    assert.deepEqual(r.result, want);
    assert.deepEqual(rest.slice(0, 16).map((a) => a.toString(16)), [], `${rest.length} unclassified differing bytes`);
    assert.deepEqual(NAMES.map((k) => got[k]), counts);
  });
}

test('negative controls: the kill count, a replayed level and the RNG reach the compared state', async () => {
  const a = await run(1, (g) => g.setd(0xd6a50, g.d(0xd6a50) + 5)); // kills: the score [0xd6a5a]
  assert.ok(a.rest.length > 0);
  const b = await run(4, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1)); // RNG word
  assert.ok(b.rest.length > 0);
  const c = await run(12, (g) => g.setb(0x10cdd5, 12)); // a replayed level: [0x10cdd5] advances too
  assert.ok(c.rest.length > 0);
});
