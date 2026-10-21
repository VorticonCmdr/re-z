// Production, the computer player's item choice and gun placement, the repair facility and
// destroyed buildings against the Unicorn oracle [oracle]. Fixtures are in local/captures/oracle
// (never committed): the starts are oracle loop-head dumps (play/NN_pN.emu.bin, docs/evidence/levels.md
// "Play"), the results come from tools/oracle/emu_m2.py --start-mem DUMP --lo 21f000 --entry 14741
// --ingame --swapticks 4 --tickins 2000000 --headsnaps N (loop heads) or --entry FUNC --regs ..
// --retaddr .. (one function called with registers, tools/dev/fn_cmp.mjs); sha256 in eco/meta.json.
//   run cases: the port starts from the dump, runs N passes strictly (Session, no input, 4 ticks per
//   pass at the swap wait) and its whole memory (live 0x21f000..0x860000) is compared with the
//   oracle's loop head after N passes outside the classes of tests/unit/levels.js INGAME_CLASSES
//   (counts asserted) and the two classes below; each run ends one pass before the level's
//   first untranslated path (docs/STATUS.md).
//   call cases: FUN_0003ea87 (a building destroyed) called on a building of the dump.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import '../../src/game/level.js';
import { S } from '../../src/game/memory.js';
import { Session } from '../../src/host/session.js';
import { buildingDestroyed } from '../../src/game/subsys/destroy.js';
import { buildingDamage, objectDamage } from '../../src/game/subsys/blast.js';
import { unitDies } from '../../src/game/subsys/damage.js';

const ORACLE = path.join(DATA_ROOT, 'local/captures/oracle');
const LO = 0x21f000;
const D3 = 0x1fe000;

// classes of the oracle's stubbed Miles / sprite blitter (as INGAME_CLASSES: static addresses + D3)
const CLASSES = {
  ...INGAME_CLASSES,
  // the looped ambient samples' channel bytes 0x11d730..0x11d73b, the speech countdown 0x11d630 and the
  // atmosphere counters 0x13c96e: they follow the sample status the oracle's Miles stub never changes
  speechStub: [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]],
  // [0x136354] = ESI at FUN_0004fb02: the building type record, or, for a building drawn this pass, what the
  // sprite blitter FUN_0003cf5a left in ESI (a pointer behind the last sprite's pixels; not modelled)
  scratchEsi: [[0x136354 + D3, 0x136358 + D3]],
};
const NAMES = Object.keys(CLASSES);

function classify(mem, o) {
  const cls = new Int8Array(o.length).fill(-1);
  NAMES.forEach((k, i) => { for (const [a, b] of CLASSES[k]) cls.fill(i, Math.max(a, LO) - LO, Math.max(Math.min(b, LO + o.length) - LO, 0)); });
  const counts = Object.fromEntries(NAMES.map((k) => [k, 0]));
  const rest = [];
  for (let i = 0; i < o.length; i++) {
    if (mem[LO + i] === o[i]) continue;
    if (cls[i] >= 0) counts[NAMES[cls[i]]]++;
    else rest.push(LO + i);
  }
  return { counts, rest };
}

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
async function session(start) {
  exe ??= await gameFile('hd:ZED.EXE');
  const { mem } = buildMemory(exe);
  mem.set(LO, fixture(start));
  return new Session(mem, { strict: true, fs: await nodeSyncFS() });
}

// the port at the oracle's loop head `start`, `passes` passes later; after = [p, fn(g)] after pass p
async function run(start, passes, perturb, after) {
  const s = await session(start);
  if (perturb) perturb(s.g);
  for (let p = 0; p < passes; p++) {
    s.addTicks(4);
    s.pass();
    if (after && after[0] === p) after[1](s.g);
  }
  return s;
}

const UNIT = (i) => 0x162e54 + 0xb8 * i; // static
const BUILDING = (i) => 0x17c0d8 + 0x50 * i;

// [name, start, passes, oracle result, counts per class (CLASSES order), what]
const RUNS = [
  ['l2-vehicle', 'play/02_p2881.emu.bin', 60, 'l2_vehicle_p60.emu.bin', [0,0,0,0,562,2,0,252,3,6,1,0,0,0], 'level 2: the vehicle factory finishes a vehicle at passes 1 and 41 (FUN_0004236f)'],
  ['l6-later', 'play/06_p2720.emu.bin', 250, 'l6_later_p250.emu.bin', [0,0,0,0,1391,0,0,251,3,11,1,0,0,0], 'level 6: the computer player\'s later item choice (FUN_00097f41, 00027779, 0009c791) at pass ~210'],
  ['l6-cpugun', 'eco/g6_h1000.emu.bin', 170, 'l6_cpugun_p170.emu.bin', [0,0,0,0,2625,2,0,251,3,16,1,0,0,0], 'level 6: the computer player places a finished gun on a fort slot at pass 167 (FUN_0009c4ab)'],
  ['damaged-building', 'eco/dm1.start.bin', 60, 'dm1_p60.emu.bin', [0,0,0,0,114,0,0,251,3,0,1,0,0,0], 'level 6 factory (building 6) with 300 of 2000 hit points (poked): the damage effect records spawn explosions (FUN_00082e0c) and smoke (FUN_0002c251) in FUN_00082b15'],
  ['rebuild', 'eco/rb2.start.bin', 300, 'rb2_p300.emu.bin', [0,0,0,0,1371,60,0,251,3,11,1,0,0,0], 'level 6 factory destroyed (the oracle called FUN_0003ea87, hit points 0, rebuild counter +0x45 = 3990 poked): the rebuild effect (FUN_00025682) at pass 0 and 30, the build-up record (FUN_0003f715), its animation and the completion at pass 284 (FUN_00025837, the type initialiser FUN_00040ff3)'],
  ['barrel-pieces', 'eco/barrel_hit.emu.bin', 200, 'barrel_p200.emu.bin', [0,0,0,0,1370,143,0,251,3,10,1,0,0,0], 'the oracle state after the barrel was hit, 200 passes: its 20 pieces land (callback 0x6b87f, explosions, sparks, debris)'],
  ['repair-own', 'eco/bay1.start.bin', 400, 'bay1_p400.emu.bin', [0,0,0,0,1417,80,0,254,3,16,1,0,0,0], 'level 13: the damaged team-1 vehicle 35 (hit points 66 of 200, poked) on the bay cell of the team-1 repair facility 13: enters (FUN_00078287 / 00078531), the repair steps every 0x11 passes (0x40587), is sent off at pass 31 (0x40629)'],
  ['repair-enemy', 'eco/bay2.start.bin', 120, 'bay2_p120.emu.bin', [0,0,0,0,189,1,0,254,3,2,1,0,0,0], 'the same with the player\'s damaged vehicle 6: it is sent away (command 1, 0x7adf1: a waypoint in front of the building)'],
  ['rebuild-first', 'eco/rb1.start.bin', 300, 'rb1_p300.emu.bin', [0,0,0,0,1371,60,0,251,3,11,1,0,0,0], 'as rebuild without poking the build-up record: its +0x10 = 0, the completion speech reads the vector table byte 0x31 (0x13)'],
  ['l2', 'play/02_p2881.emu.bin', 1377, 'l2_p1377.emu.bin', [0,0,0,0,7467,56,0,252,3,14,1,0,0,0], 'level 2 to the gun path 0x76af4'],
  ['l6', 'play/06_p2720.emu.bin', 2439, 'l6_p2439.emu.bin', [0,0,0,0,7937,53,0,251,3,19,1,0,4,0], 'level 6 to the attack order 0x7ae1d (3330 passes in: the losing commentary FUN_000456ae)'],
  ['l7', 'play/07_p2326.emu.bin', 954, 'l7_p954.emu.bin', [0,0,0,0,4569,56,0,244,3,14,1,0,0,0], 'level 7 to state 0x13'],
  ['l8', 'play/08_p2100.emu.bin', 1847, 'l8_p1847.emu.bin', [0,0,0,0,7919,55,0,252,3,20,1,0,4,3], 'level 8 to the gun path 0x76af4'],
  ['l10', 'play/10_p2521.emu.bin', 1879, 'l10_p1879.emu.bin', [0,0,0,0,4025,70,0,253,3,14,1,0,3,3], 'level 10 to state 0x13'],
  ['l13', 'play/13_p2589.emu.bin', 2016, 'l13_p2016.emu.bin', [0,0,0,0,7203,81,0,254,3,18,1,0,3,0], 'level 13 to state 0x47'],
  ['l14', 'play/14_p2321.emu.bin', 2549, 'l14_p2549.emu.bin', [0,0,0,0,1428,132,0,250,3,13,1,1,1,0], 'level 14 to state 0x4a'],
  ['l15', 'play/15_p3011.emu.bin', 444, 'l15_p444.emu.bin', [0,0,0,0,1440,50,0,251,3,12,1,0,0,0], 'level 15 to the gun path 0x76af4'],
  ['l16', 'play/16_p2123.emu.bin', 718, 'l16_p718.emu.bin', [0,0,0,0,8547,5,0,251,3,16,1,0,4,0], 'level 16 to the gun path 0x76af4'],
  ['l18', 'play/18_p2843.emu.bin', 1840, 'l18_p1840.emu.bin', [0,0,0,0,8387,176,0,247,3,17,1,1,0,0], 'level 18 to the gun path 0x76af4'],
];

for (const [name, start, passes, oracle, counts, what] of RUNS) {
  test(`economy ${name}: ${passes} passes from ${start} equal to the oracle outside the classified bytes (${what})`, async () => {
    const s = await run(start, passes);
    const r = classify(s.g.m.u8a, fixture('eco/' + oracle));
    if (process.env.PLAY_PRINT) console.log(name, JSON.stringify(NAMES.map((k) => r.counts[k])));
    assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
    if (counts || !process.env.PLAY_PRINT) assert.deepEqual(NAMES.map((k) => r.counts[k]), counts);
  });
}

// one function called on a dump (the oracle called with registers, tools/oracle/emu_m2.py --entry FUNC
// --regs .. --retaddr 60000); [name, start, call(g), oracle result, counts, what]
const BUILD = (i) => S(BUILDING(i));
const CALLS = [
  ['destroy-type4', 'play/06_p2720.emu.bin', (g) => buildingDestroyed(g, BUILD(6)), 'destroy_t4.emu.bin', [0,0,0,0,0,60,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on a factory (type 4)'],
  ['destroy-type1', 'play/06_p2720.emu.bin', (g) => buildingDestroyed(g, BUILD(0)), 'destroy_t1.emu.bin', [0,0,0,0,0,61,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on a vehicle factory (type 1)'],
  ['destroy-type8', 'play/06_p2720.emu.bin', (g) => buildingDestroyed(g, BUILD(8)), 'destroy_t8.emu.bin', [0,0,0,0,0,61,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on a power station (type 8)'],
  ['destroy-type2', 'play/06_p2720.emu.bin', (g) => buildingDestroyed(g, BUILD(10)), 'destroy_t2.emu.bin', [0,0,0,0,0,3,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on a fort factory record (type 2)'],
  ['destroy-type0', 'play/13_p2589.emu.bin', (g) => buildingDestroyed(g, BUILD(13)), 'destroy_t0.emu.bin', [0,0,0,0,0,61,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on a repair facility (type 0)'],
  ['destroy-units', 'eco/destroy_k1.start.bin', (g) => buildingDestroyed(g, BUILD(6)), 'destroy_k1.emu.bin', [0,0,0,0,0,159,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on the level 6 factory with a soldier, a vehicle and a gun inside (poked into its footprint)'],
  ['destroy-repair', 'eco/destroy_k2.start.bin', (g) => buildingDestroyed(g, BUILD(13)), 'destroy_k2.emu.bin', [0,0,0,0,0,61,0,0,0,0,0,0,0,0], 'FUN_0003ea87 on the level 13 repair facility holding vehicle 6 (+8 poked)'],
  ['wreck-free', 'eco/wr1.start.bin', (g) => unitDies(g, S(UNIT(3))), 'wreck_free.emu.bin', [0,0,0,0,0,85,0,0,0,0,0,0,0,0], 'FUN_000604cc on a destroyed vehicle (level 17 unit 3, hit points -1, poked): the wreck object on snapped, free ground (FUN_00060901 / FUN_000786ab)'],
  ['wreck-blocked', 'eco/wr2.start.bin', (g) => unitDies(g, S(UNIT(3))), 'wreck_blocked.emu.bin', [0,0,0,0,0,112,0,0,0,0,0,0,0,0], 'the same with another vehicle (unit 4) under the wreck: 0x7882e, four object hits of 0x7f'],
  ['barrel-hit', 'play/06_p2720.emu.bin', (g) => objectDamage(g, 1068, 1328, 0x7f, S(0x1c0000)), 'barrel_hit.emu.bin', [0,0,0,0,0,143,0,0,0,0,0,0,0,0], 'FUN_000838df on the barrel 14 (0x15f at (1072, 1344)): FUN_00083cda, the explosion, 20 pieces'],
  ['gun-object-hit', 'eco/q1f.start.bin', (g) => objectDamage(g, 1196, 1664, 0x7f, S(0x1c0000)), 'q1f_hit.emu.bin', [0,0,0,0,0,45,0,0,0,0,0,0,0,0], 'FUN_000838df on object 15 of level 17 (type 0x1f) with a unit manning it (poked): FUN_00083c05 kills it'],
];
for (const [name, start, call, oracle, counts, what] of CALLS) {
  test(`economy ${name}: ${what} equals the oracle outside the classified bytes`, async () => {
    const s = await session(start);
    call(s.g);
    const r = classify(s.g.m.u8a, fixture('eco/' + oracle));
    if (process.env.PLAY_PRINT) console.log(name, JSON.stringify(NAMES.map((k) => r.counts[k])));
    assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
    assert.deepEqual(NAMES.map((k) => r.counts[k]), counts);
  });
}

// FUN_0003f7cb (an explosion's damage to a building): level 6 factory with 200 hit points (poked) takes
// 255 at (600, 1050) from an attacker record at 0x1c0000 (a zero area: unit 0, the player's): destroyed,
// "building destroyed" speech (FUN_000462a4) and FUN_0003ea87
test('economy building-damage: FUN_0003f7cb destroys a building and equals the oracle outside the classified bytes', async () => {
  const s = await session('eco/dm2.start.bin');
  buildingDamage(s.g, 600, 1050, 255, S(0x1c0000));
  const r = classify(s.g.m.u8a, fixture('eco/dm2_damage.emu.bin'));
  if (process.env.PLAY_PRINT) console.log('building-damage', JSON.stringify(NAMES.map((k) => r.counts[k])));
  assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${r.rest.length} unclassified differing bytes`);
  assert.deepEqual(NAMES.map((k) => r.counts[k]), [0, 0, 0, 0, 0, 118, 0, 0, 0, 0, 0, 0, 0, 0]);
});

// Negative controls: each path leaves bytes the comparison depends on; undoing one is detected.
const rest = (s, oracle) => classify(s.g.m.u8a, fixture('eco/' + oracle)).rest.length;
test('negative controls: vehicle production, the later item choice, the computer gun placement', async () => {
  // level 2, pass 1 (the last of 2): the factory's vehicle leaves (FUN_0004236f): the new group's +0x3f
  // (set to 4 by the join) undone right after it
  const a = await run('play/02_p2881.emu.bin', 2, null, [1, (g) => g.m.w8(g.d(0xf3f7c) + 0x3f, 0)]);
  assert.ok(rest(a, 'l2_vehicle_p2.emu.bin') > 0, 'vehicle production');
  // level 6, 15 passes from its loop head 200: the later choice at pass 10 (FUN_00097f41 / 00027779 /
  // 0009c791): the candidate list FUN_0009c896 built (0x1fb390) changed after the last pass
  const b = await run('eco/l6_h200.start.bin', 15, null, [14, (g) => g.setb(0x1fb390, g.b(0x1fb390) ^ 1)]);
  assert.ok(rest(b, 'l6_later_p15.emu.bin') > 0, 'later choice');
  // level 6 pass 167: the placed gun's +0x81 (FUN_0009c653 sets it to 0) changed after the last pass
  const c = await run('eco/g6_h1000.emu.bin', 170, null, [169, (g) => g.m.w16(g.d(0x13635c) + 0x81, 1)]);
  assert.ok(rest(c, 'l6_cpugun_p170.emu.bin') > 0, 'cpu gun');
});

test('negative controls: repair, rebuild, barrel pieces and the wreck on blocked ground', async () => {
  // repair-own pass 399: the repaired vehicle's hit points (stat record +8) lowered again
  const a = await run('eco/bay1.start.bin', 400, null, [399, (g) => { const r = g.m.u32(S(UNIT(35)) + 8); g.m.w16(r + 8, g.m.u16(r + 8) - 1); }]);
  assert.ok(rest(a, 'bay1_p400.emu.bin') > 0, 'repair');
  // rebuild: the finished building's hit points (+0x1c) lowered after the last pass
  const b = await run('eco/rb2.start.bin', 300, null, [299, (g) => g.m.w16(S(BUILDING(6)) + 0x1c, 1)]);
  assert.ok(rest(b, 'rb2_p300.emu.bin') > 0, 'rebuild');
  // barrel pieces: a piece's lifetime word changed after the last pass
  const c = await run('eco/barrel_hit.emu.bin', 200, null, [199, (g) => g.setw(0x149714 + 0x12, g.w(0x149714 + 0x12) ^ 1)]);
  assert.ok(rest(c, 'barrel_p200.emu.bin') > 0, 'barrel');
  // wreck on blocked ground: an object's +0xf (hit points) restored after the hits
  const d = await session('eco/wr2.start.bin');
  unitDies(d.g, S(UNIT(3)));
  for (let i = 0; i < 0xc8; i++) { const o = S(0x1b188c) + 0x28 * i; if (d.g.m.u16(o) !== 0xffff) d.g.m.w8(o + 0xf, d.g.m.u8(o + 0xf) ^ 1); }
  assert.ok(rest(d, 'wreck_blocked.emu.bin') > 0, 'wreck');
});

test('negative controls: a destroyed building', async () => {
  // the terrain under the destroyed factory (the stamp FUN_0003f786): a map byte under it flipped
  const a = await session('play/06_p2720.emu.bin');
  buildingDestroyed(a.g, S(BUILDING(6)));
  const m = a.g.m;
  const x = m.u16(S(BUILDING(6))), y = m.u16(S(BUILDING(6)) + 2);
  m.w8(S(0xf6910) + 0x4000 + (x >>> 4) + ((y + 0x20) & 0xfff0) * 8, 0x55);
  assert.ok(rest(a, 'destroy_t4.emu.bin') > 0, 'terrain stamp');
  // the units in the footprint (FUN_000638dc / FUN_0008479d): the soldier alive again
  const b = await session('eco/destroy_k1.start.bin');
  buildingDestroyed(b.g, S(BUILDING(6)));
  b.g.m.w8(S(UNIT(12)) + 0x31, b.g.m.u8(S(UNIT(12)) + 0x31) | 4);
  assert.ok(rest(b, 'destroy_k1.emu.bin') > 0, 'units in the footprint');
});
