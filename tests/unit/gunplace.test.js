// Placing a produced gun (src/game/subsys/gunplace.js): from run r260 loop head 100 with the fort
// factory (building record 7) poked to produce item 0xa (a gun, class 5) with its counter at
// 0x20 (in the oracle runs as well: emu_m2.py --poke 17c30f=a,17c32a=20,17c32b=0). The gun is
// finished in the first passes and queued (FUN_000424eb: "Gun Manufactured"); the factory panel
// is opened and Ok takes the gun (command 0xf7); the gun follows the pointer (0x4d79b, a red
// cross where it cannot stand); a click places it (0x6872b, command 0xfc, FUN_000472f8). Three
// scenarios: placed on open ground (gp1), two invalid clicks then the grid of free cells
// (FUN_0004d639) and a placement (gph), placed on a fort slot (gpf).
// Evidence [oracle]: tools/oracle/emu_m2.py --ingame --svga from the same dump with the same
// loop-head events: the displayed frames (sha256 below) and the new gun unit record. The port's
// memory equals the oracle's at the end except for timer counters, the stack, the pointer
// save-under, the Miles state and [0x13529a] (gunplace.js [approx]: the blitter's leftover DL).
// Loop head 25 is left out: the level clock's seconds digit changes one pass apart there (the
// oracle's ticks follow its instruction count).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../../src/game/memory.js';
import { dumpPath, sessionAtDump, runScript, sha } from './ingame.js';

const POKE = [[0x17c30f, 0xa], [0x17c32a, 0x20], [0x17c32b, 0]];
const OPEN_OK = 'L10:mouse:1,0,1056,712;L11:mouse:2,1,1056,712;L12:mouse:4,0,1056,712;' + // the factory
  'L18:mouse:1,0,1240,804;L19:mouse:2,1,1240,804;L20:mouse:4,0,1240,804;'; // Ok
const REC7 = S(0x17c0d8) + 7 * 0x50;
const UNIT = S(0x163cb4); // the new unit ([0x13635c])
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');

const SCEN = {
  gp1: {
    script: OPEN_OK + 'L24:mouse:1,0,800,500;L26:mouse:1,0,1240,804;L28:mouse:2,1,1240,804;L29:mouse:4,0,1240,804',
    until: 34,
    frames: {
      21: '51611695a70e087278259d159b3bda6e96bc68ad7d48fbace168a64fe002210f', // the gun at the pointer
      27: 'ebda8a116c88e1390b8589b34dd4b1d6780fc9af97f6c54bd8c07a906e080441',
      30: 'd0f978eff2779a66135895161c785b0c3e843eec5788173be5e034c8d0b2eb18', // placed
      34: '27879fc1f5f9e77a5bebe43604b33c6229cdf0437d1b48e5350d40d9b6b07b0a',
    },
  },
  gph: {
    script: OPEN_OK + 'L24:mouse:1,0,1040,960;L25:mouse:2,1,1040,960;L26:mouse:4,0,1040,960;L28:mouse:2,1,1040,960;L29:mouse:4,0,1040,960;' +
      'L36:mouse:1,0,1200,960;L37:mouse:2,1,1200,960;L38:mouse:4,0,1200,960',
    until: 42,
    frames: {
      31: 'c5a5e6c8b6f1f227479c38b19c86a873de5b9208cd5fd9282ec851b4d80ebdb5', // the grid
      32: '6f09889a38882f7434f7c68bbcae0dc0a67ae93c55c74fa75d08d823ac8a85d7',
      33: '63a22c037c405ed787cb3bbd09a5c15edb013a2f0857f412e3143aa2ab2d88d5',
      34: 'efdccb2e8b211c0589d7ba20414441335c4a3e1d84bc3bac89efbf115c916b95',
      37: '13ebe2f18652ad33b8145ed198fc05974729a069263b778dff7a4d5dafa3051f',
      40: '9629de3232ea2fcfc8b41e54f95eca9ba0a193880f566565603eb1ef8b6c4fb1', // placed
    },
    unit: '00 00 32 32 1e 1e 28 28 cc 5f 37 00 00 00 00 00 a8 ab 2f 00 00 00 00 00 91 43 30 00 b6 46 30 00 18 5f 30 00 78 56 34 12 00 00 00 00 80 01 50 04 16 04 00 00 ff 33 00 00 83 06 1e 1e 0f 00 32 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ff 04 0a 02 00 00 10 00 00 00 00 04 00 00 00 00 05 ff 00 00 00 00 00 00 00 61 0f 00 00 02 00 00 00 00 00 00 00 05 00 ff 00 00 00 80 04 00 00 05 00 00 00 00 00 00 00 00 07 00 00 00 00 ff 00 00 00 05 ff 00 00 47 72 bb 0a 00 18 5f 30 00 00 00 00 ff 00 ff 0d 00 18 5f 30 00 00 00',
  },
  gpf: {
    script: OPEN_OK + 'L24:mouse:1,0,1760,760;L28:mouse:2,1,1760,760;L29:mouse:4,0,1760,760',
    until: 36,
    frames: {
      27: 'c45588304a08d530a68fa08aa823f14d24276e1dd05ad74771bdd1aa9b055037', // on the fort's tower
      30: '326efd0c48ebec3c48ca0a1a3c5f5119ff53938aa2b5e6dd61bf7c851d450ffe',
      36: '424bdd06d2b77b5a3bdf86df4c055e771c0bf511aa379a48f0c2680650f1c2c6',
    },
    unit: '00 00 32 32 1e 1e 28 28 cc 5f 37 00 00 00 00 00 b2 a9 2f 00 00 00 00 00 91 43 30 00 b6 46 30 00 20 5f 30 00 78 56 34 12 00 00 00 00 20 02 17 04 16 04 00 00 ff 33 00 00 84 06 1e 1e 0e 00 32 32 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 ff 04 0a 02 01 00 10 00 00 00 00 04 00 00 00 00 08 ff 00 00 00 00 00 00 01 61 0f 00 00 02 00 00 00 00 00 00 00 ff ff ff 00 00 00 80 04 00 00 05 00 00 00 00 00 00 00 00 07 00 00 00 00 ff 00 00 00 05 ff 00 00 47 72 bb 0a 00 20 5f 30 00 00 00 00 ff 00 ff 0d 00 20 5f 30 00 00 00',
  },
};

async function run(name, script = SCEN[name].script, until = SCEN[name].until, poke = POKE) {
  const s = await sessionAtDump(dumpPath('r260', 100), { poke });
  const frames = {};
  const held = {};
  runScript(s, script, until, { at: (k, ss) => {
    if (SCEN[name].frames[k]) frames[k] = sha(ss.fb.pixels.subarray(0, 640 * 400));
    held[k] = ss.g.b(0xff37d);
  } });
  return { s, frames, held };
}

for (const name of Object.keys(SCEN)) {
  test(`gun placement ${name}: frames, the new gun unit and the factory equal the oracle`, async () => {
    const { s, frames, held } = await run(name);
    const g = s.g;
    for (const k of Object.keys(SCEN[name].frames)) assert.equal(frames[k], SCEN[name].frames[k], `frame at loop head ${k}`);
    assert.equal(held[19], 0xff, 'nothing held before Ok');
    assert.equal(held[21], 0xa, 'Ok: the gun (item 0xa) held by team 0');
    assert.equal(g.b(0xff37d), 0xff, 'placed');
    assert.equal(g.d(0x13635c), UNIT, '[oracle] the new unit');
    assert.equal(g.b(0xfe920), 0xb, '[oracle] team 0 units');
    assert.equal(g.m.u8(UNIT + 0x79), 2, 'a gun');
    if (SCEN[name].unit) assert.equal(hex(g.m.get(UNIT, 0xb8)), SCEN[name].unit, 'unit record');
    assert.deepEqual([...g.m.get(REC7 + 0x4b, 4)], [0xff, 0xff, 0xff, 0xff], 'factory queue empty');
    assert.equal(g.b(0x11ed93), 2);
    assert.equal(g.b(0x13529f), 0, 'grid off');
  });
}

test('gun placement negative controls: an invalid cell does not place; without Ok nothing is held', async () => {
  // gph without the final click: two clicks on the invalid cell switch the grid on, the gun stays held
  const a = await run('gph', SCEN.gph.script.replace(/;L36.*$/, ''), 34);
  assert.equal(a.s.g.b(0xff37d), 0xa, 'still held');
  assert.equal(a.s.g.b(0x13529f), 0x20, 'grid on after the second invalid click');
  assert.equal(a.frames[34], SCEN.gph.frames[34], 'the grid frames do not depend on the later click');
  assert.notEqual(a.s.g.d(0x13635c), UNIT);
  // without Ok: the gun stays queued in the factory
  const b = await run('gp1', OPEN_OK.replace(/L18.*$/, ''), 21);
  assert.equal(b.s.g.b(0xff37d), 0xff);
  assert.equal(b.s.g.m.u8(REC7 + 0x4b), 0xa, 'queued');
  assert.notEqual(b.frames[21], SCEN.gp1.frames[21]);
});
