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
import { levelSetupFromCapture } from './levels.js';
import { nextLevelState } from './nextlevel.js';

const LO = 0x21f000;
const D1 = 0x20f000; // obj1 static -> live
const D3 = 0x1fe000; // obj3 static -> live
// classes (live ranges) where the oracle models the environment differently from the port
const CLASSES = {
  // the LE fixups of types 2 / 6 (selector words; local/le/ZED.fixups.json): DOS/4GW's selectors
  // in the oracle, the object numbers in the port's image
  codeSel: [0x1391b, 0x13927, 0x42baa, 0x42bb6, 0x48643, 0x6e4dd, 0x6e5dc, 0x6e85a, 0x6e985, 0x6f3bd].map((a) => [a + D1, a + D1 + 2]),
  // [0xf3d8d] retrace calibration (the oracle's port-0x3da model)
  retrace: [[0xf3d8d + D3, 0xf3d8f + D3]],
  // INT 33h function 3 (the results screen's wait): the oracle's mouse model position
  mouse: [[0xf3cdb + D3, 0xf3cdf + D3]],
  // Watcom run-time stdio / heap data (the oracle emulates stdio at the library boundary)
  stdio: [[0x143c00 + D3, 0x143d40 + D3], [0x1fc600 + D3, 0x1fca20 + D3], [0x1fe14c + D3, 0x1fe152 + D3]],
  // Miles AIL: driver state, XMIDI state and the TIMB copy, the C heap (sequence records), the
  // Watcom heap segment of the HSAMPLEs / mixer and its end sentinel (the oracle stubs the API)
  ail: [[0x144150 + D3, 0x144156 + D3], [0x144188 + D3, 0x14418a + D3], [0x1fe380 + D3, 0x1fe5b0 + D3],
    [0x402000, 0x40a000], [0x84c000, 0x855000]],
  // the stack below [0xf4034] (the original's frames)
  stack: [[0x3fd000, 0x401630]],
  // DOS/4GW bookkeeping at the freed DPMI block
  dpmiHeader: [[0x855000, 0x855008]],
};
const NAMES = Object.keys(CLASSES);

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

function classify(mem, o) {
  const cls = new Int8Array(o.length).fill(-1);
  NAMES.forEach((k, i) => { for (const [a, b] of CLASSES[k]) cls.fill(i, Math.max(a, LO) - LO, Math.min(b, LO + o.length) - LO); });
  const counts = Object.fromEntries(NAMES.map((k) => [k, 0]));
  const rest = [];
  for (let i = 0; i < o.length; i++) {
    if (mem[LO + i] === o[i]) continue;
    if (cls[i] >= 0) counts[NAMES[cls[i]]]++;
    else rest.push(LO + i);
  }
  return { counts, rest };
}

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
