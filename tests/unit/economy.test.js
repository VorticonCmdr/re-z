// Production and repair (src/game/subsys/draw.js productionDone / productionDoneVehicle,
// gunplace.js cpuPlaceGun, repairbay.js) against the in-game Unicorn oracle [oracle]: the port
// starts from an oracle loop-head dump of a campaign level (local/captures/oracle/play/NN_pN.emu.bin,
// docs/evidence/levels.md "Play"), runs N passes strictly (Session, no input, 4 ticks per pass at
// the swap wait) and its whole memory (live 0x21f000..0x860000) is compared with the oracle's loop
// head after the same N passes (tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741
// --ingame --swapticks 4 --tickins 2000000 --headsnaps N; fixtures local/captures/oracle/eco/*.bin,
// sha256 in eco/meta.json). 0 differing bytes outside the classes of tests/unit/levels.js
// INGAME_CLASSES; the per-class counts are asserted. What each run exercises is in `what`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { classifyIngame, INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import '../../src/game/level.js';
import { Session } from '../../src/host/session.js';

const NAMES = Object.keys(INGAME_CLASSES);
const ORACLE = path.join(DATA_ROOT, 'local/captures/oracle');
const LO = 0x21f000;

function fixture(rel) {
  const [dir, name] = rel.split('/');
  const file = path.join(ORACLE, dir, name);
  const metaPath = path.join(ORACLE, dir, 'meta.json');
  if (!fs.existsSync(file) || !fs.existsSync(metaPath)) {
    throw new Error(`SETUP FAILURE: missing oracle fixture ${file} (docs/evidence/levels.md "Economy")`);
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const buf = fs.readFileSync(file);
  const want = dir === 'play' ? meta.runs[name] : meta.files[name];
  if (crypto.createHash('sha256').update(buf).digest('hex') !== want) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

let exe;
// the port at the oracle's loop head `start`, `passes` passes later; after = [p, fn(g)] after pass p
async function run(start, passes, perturb, after) {
  exe ??= await gameFile('hd:ZED.EXE');
  const { mem } = buildMemory(exe);
  mem.set(LO, fixture(start));
  const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
  if (perturb) perturb(s.g);
  for (let p = 0; p < passes; p++) {
    s.addTicks(4);
    s.pass();
    if (after && after[0] === p) after[1](s.g);
  }
  return s;
}

const S3 = (a) => a + 0x1fe000;
const UNIT = (i) => S3(0x162e54) + 0xb8 * i;
const BUILDING = (i) => S3(0x17c0d8) + 0x50 * i;

// [name, start, passes, oracle head, counts per class (INGAME_CLASSES order) | null, what]
const CASES = [];
export function addCase(c) { CASES.push(c); }
const meta = path.join(ORACLE, 'eco/meta.json');
if (fs.existsSync(meta)) for (const c of JSON.parse(fs.readFileSync(meta, 'utf8')).cases) CASES.push(c);

for (const c of CASES) {
  test(`economy ${c.name}: ${c.passes} passes from ${c.start} equal to the oracle outside the classified bytes (${c.what})`, async () => {
    const s = await run(c.start, c.passes);
    const r = classifyIngame(s.g.m.u8a, fixture('eco/' + c.oracle), NAMES);
    if (process.env.PLAY_PRINT) console.log(c.name, JSON.stringify(NAMES.map((k) => r.counts[k])));
    assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
    assert.deepEqual(NAMES.map((k) => r.counts[k]), c.counts);
  });
}

// Negative controls: each production path leaves bytes the comparison depends on.
const byName = (n) => CASES.find((c) => c.name === n);
test('negative controls: the vehicle factory completion, the later item choice and the computer gun placement are detected when undone', async () => {
  const rest = (s, c) => classifyIngame(s.g.m.u8a, fixture('eco/' + c.oracle), NAMES).rest.length;
  const need = (n) => { const c = byName(n); assert.ok(c, `case ${n} in eco/meta.json`); return c; };
  // level 2: the vehicle factory 1 finishes at pass 1 (FUN_0004236f): the order marker word the
  // produced vehicle was sent with (+0xa3) undone after that pass
  const a = need('l2-vehicle');
  const sa = await run(a.start, a.passes, null, [1, (g) => g.setw(UNIT(g.m.u8(g.d(0xf3f7c) + 0x13)) + 0xa3, 0)]);
  assert.ok(rest(sa, a) > 0);
  // level 6: the computer player's later item choice (FUN_00097f41 / 00027779 / 0009c791): the
  // candidate list byte it leaves at 0x1fb390 undone at the first pass after it
  const b = need('l6-later');
  const sb = await run(b.start, b.passes, (g) => g.setb(0x1437ea, g.b(0x1437ea) ^ 1));
  assert.ok(rest(sb, b) > 0);
  // level 6 pass 167 after its head 1000: the fort's gun placed by the computer (FUN_0009c4ab /
  // 0009c653): the new gun's +0x81 (set to 0 by FUN_0009c653) changed
  const c = need('l6-cpugun');
  const sc = await run(c.start, c.passes, null, [166, (g) => g.m.w16(g.d(0x13635c) + 0x81, 1)]);
  assert.ok(rest(sc, c) > 0);
});
