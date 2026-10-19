// The level set-up of every campaign level (1..20: the Replay Level list's range, FUN_0008f5f4
// stops at 0x14; level 20 ends the campaign, 0x1a3a5) against the Unicorn oracle running the
// original code from the same start state: the level_load capture's entry (DOSBox, level 1's
// New Game) with [0xf3d63] = level, through FUN_0005637a and 0x56018 to the main-loop head
// 0x14741 [oracle]. Port: loadLevel + startLevel in strict mode. Every byte of live
// 0x2ce000..0x860000 is compared; the bytes that differ are counted per class and asserted
// exactly (tests/unit/levels.js ORACLE_CLASSES: where the oracle models the environment
// differently; 'exclusion': tests/unit/level-exclusions.js 'chain', as for the DOSBox chain test).
// docs/evidence/levels.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelSetupFromCapture, levelOracleDiff, oracleLevelEnd, ORACLE_CLASSES } from './levels.js';

const CLASSES = ['exclusion', ...new Set(ORACLE_CLASSES.map((k) => k.name))];
assert.deepEqual(CLASSES, ['exclusion', 'retrace', 'ailHandle', 'videoDetect', 'ailTimb', 'dpmiHeader']);
// [level, differing bytes outside the classes, hidden bytes per class (CLASSES order)]
const EXPECTED = [
  [1, 0, [3713, 1, 3, 10, 0, 7]], // planet 0 (desert), 20 units
  [2, 0, [3718, 1, 3, 10, 0, 7]], // planet 0, 26 units
  [3, 0, [3716, 1, 3, 10, 0, 8]], // planet 0, 24 units
  [4, 0, [3720, 1, 3, 10, 0, 7]], // planet 0, 27 units
  [5, 0, [3712, 1, 3, 10, 7, 7]], // planet 3 (volcanic), 28 units
  [6, 0, [3741, 1, 3, 10, 7, 8]], // planet 3, 26 units
  [7, 0, [3716, 1, 3, 10, 7, 8]], // planet 3, 25 units
  [8, 0, [3712, 1, 3, 10, 7, 7]], // planet 3, 28 units
  [9, 0, [3714, 1, 3, 10, 0, 6]], // planet 1 (arctic), 34 units
  [10, 0, [3711, 1, 3, 10, 0, 6]], // planet 1, 33 units
  [11, 0, [3712, 1, 3, 10, 0, 7]], // planet 1, 26 units
  [12, 0, [3713, 1, 3, 10, 0, 8]], // planet 1, 38 units
  [13, 0, [3714, 1, 3, 10, 6, 7]], // planet 4 (jungle), 36 units
  [14, 0, [3714, 1, 3, 10, 6, 7]], // planet 4, 34 units
  [15, 0, [3715, 1, 3, 10, 6, 6]], // planet 4, 28 units
  [16, 0, [3721, 1, 3, 10, 6, 6]], // planet 4, 33 units
  [17, 0, [3711, 1, 3, 10, 7, 7]], // planet 2 (city), 25 units
  [18, 0, [3721, 1, 3, 10, 7, 6]], // planet 2, 38 units
  [19, 0, [3709, 1, 3, 10, 7, 7]], // planet 2, 36 units
  [20, 0, [3708, 1, 3, 10, 7, 7]], // planet 2, 37 units
];

for (const [level, want, hidden] of EXPECTED) {
  test(`level ${level}: set-up equal to the oracle outside the classified bytes`, async () => {
    const { c, error } = await levelSetupFromCapture(level);
    assert.equal(error, null, error?.message);
    const r = levelOracleDiff(c, oracleLevelEnd(level));
    const runs = r.runs.slice(0, 8).map(([a, n]) => `${a.toString(16)}+${n}`).join(' ');
    assert.equal(r.count, want, `differing bytes ${r.count}: ${runs}`);
    assert.deepEqual(CLASSES.map((k) => r.classes[k] || 0), hidden);
  });
}

test('negative controls: another level, a perturbed RNG word and a perturbed building record are detected', async () => {
  // the port's level 3 against the oracle's level 2
  const a = await levelSetupFromCapture(3);
  assert.ok(levelOracleDiff(a.c, oracleLevelEnd(2)).count > 1000);
  // the RNG state word before the set-up (level 12: buildings of types 0 and 1 draw from it)
  const b = await levelSetupFromCapture(12, { perturb: (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1) });
  assert.ok(levelOracleDiff(b.c, oracleLevelEnd(12)).count > 0);
  // FUN_0004039f's stamp pattern (building type 0, levels 11+): one byte of the table 0x1328e4
  const c = await levelSetupFromCapture(17, { perturb: (g) => g.setb(0x1328e4, g.b(0x1328e4) ^ 0x11) });
  assert.ok(levelOracleDiff(c.c, oracleLevelEnd(17)).count > 0);
});
