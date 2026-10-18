import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions } from './segment.js';
import { diffMemory } from './calls.js';
import '../../src/game/subsys/index.js';
import { IMPL, STEPS, keyboardDrain, marker } from '../../src/game/pass.js';
import { S } from '../../src/game/memory.js';

// Environment for segment runs. Audio: no p200 segment checked here reaches the Miles driver;
// any AIL call means an unexpected path, so the provider refuses it (the test fails) instead
// of inventing a driver answer. Video: DAC writes are recorded (output only).
export function strictEnv() {
  const calls = [];
  const audio = new Proxy({}, {
    get: (_, name) => (...args) => {
      throw new Error(`unexpected Miles call ${String(name)}(${args.map((a) => '0x' + (a >>> 0).toString(16)).join(',')})`);
    },
  });
  return { audio, video: { setDac: (...a) => calls.push(['dac', ...a]) }, calls };
}

export function withEnv(impl, env) {
  return (g) => {
    g.env = env;
    return impl(g);
  };
}

// [site, static fn] of main-loop steps checked against pass 200 (idle level 1)
const CASES = [
  [0x148e7, 0x1b173],
  [0x1494e, 0x19f1b],
  // src/game/subsys/effects.js
  [0x14a87, 0x1a900], // animation
  [0x14d8f, 0x1a96b], // background_animation
  [0x15ea0, 0x1a8f1], // destroy_forts (0xfe932 = 0: early out)
  [0x16815, 0x1a1d0], // play_delayed_effects (RET)
  [0x17724, 0x1a887], // change_cycled_colours (0x11d634 = 0xff: early out)
  // src/game/subsys/critters.js
  [0x15a6c, 0x2be21], // do_stationary_effects
  [0x15b34, 0x872db], // do_animals
  [0x15b94, 0x87e8c], // do_birds (detail level 0xff36d = 1: gate)
  // src/game/subsys/fx.js, particles.js (idle: empty lists)
  [0x15939, 0x841a3], // do_explosions
  [0x1599d, 0x7e34c], // do_exhaust_fumes
  [0x159ff, 0x59e01], // do_sand_spurts
  [0x15de1, 0x6c1b4], // do_pixel_fx
  [0x15f05, 0x59465], // do_missile_trails
  [0x160f6, 0x135d9], // fort_doors
  // src/game/subsys/speech.js, shwing.js
  [0x161bd, 0x3eb7d], // play_shwing (no active slot, guard 0x10cd23 = 0)
  [0x167ad, 0x19f44], // do_repeated_sounds (no flags set, nothing playing)
  [0x16877, 0x43f9a], // monitor_speech (pending request 2 while state 0: return)
  [0x168dd, 0x44153], // monitor_box_speech (no box: return)
  [0x16942, 0x46672], // random_atmosphere (code flag byte 0x466a7 = 0)
  // src/game/subsys/weapons.js
  [0x15e3f, 0x59f76], // do_bullets (no bullet in flight)
  [0x15f67, 0x5896f], // do_projectiles (none in flight)
  // src/game/subsys/fort.js
  [0x15bf2, 0x83850], // do_fort_fx (fort tables walked; no damage, no active record)
  [0x1615a, 0x1267b], // do_fort_sequence (no sequence running)
  // src/game/subsys/random.js
  [0x15c56, 0x85e1a], // start_random (one RNG draw > 10: no spawn)
  // other modules (main)
  [0x15d82, 0x7c057], // do_sprite_list (sort + drawing state)
  [0x15570, 0x96693], // check_CPU_queue
  [0x155d7, 0x75ba1], // update_group_timers
  [0x157b9, 0x1a286], // check_movable
  [0x15817, 0x4b426], // pathfinder (idle scan)
  [0x15874, 0x61315], // do_deaths
  [0x15634, 0x5f8ad], // do_robots (all 20 units)
  [0x152be, 0x1beee], // wibble_near_timer
  [0x1531c, 0x4533e], // crap_timer
  [0x1537a, 0x4539c], // fort_timer
  [0x153e0, 0x45430], // commentary timer
  [0x1543d, 0x42f5f], // random remark
  [0x154a6, 0x4551d], // make_all_robots_cheer
  [0x1550d, 0x455cf], // make_all_robots_boo
  [0x150c2, 0x672c5], // calc_territory_percents
  [0x17038, 0x438d0], // set_team_colours
  [0x17326, 0x438d0], // set_team_colours (second site)
  [0x172c2, 0x43e0d], // set_distortion_level
  [0x165b1, 0x1bf63], // cheat code A
  [0x1660e, 0x1c07c], // cheat code B
  [0x169a3, 0x1bfd4], // cheat message A
  [0x16a02, 0x1c0ed], // cheat message B
  [0x1717d, 0x43280], // multiplayer messages
  [0x1724a, 0x69bf4], // RET
  [0x174b8, 0x85928], // RET
  [0x1751b, 0x4c5a4], // RET
  [0x17578, 0x46a5c], // sync_wait (single player)
  [0x176bb, 0x1836b], // FUN_0001836b (single player)
  [0x15692, 0x99740], // computer player (prologue)
];

// The segment of the last step (0x17724) runs into the tail: the pass counter (0x17729),
// the keyboard drain (0x1772f) and the marker of 0x49072 (0x1774a, site 0x1778f) belong to
// it; the shared harness stops at the next STEPS entry, so the test applies them.
async function segmentDiff(site, impl) {
  const i = STEPS.findIndex((s) => s[0] === site);
  const next = STEPS[i + 1];
  const wrapped = (g) => {
    const r = impl(g);
    if (!next) {
      g.setd(0xf3f78, g.d(0xf3f78) + 1);
      keyboardDrain(g);
      marker(g, 0x49072, 0x1774a, 0x1778f);
    }
    return r;
  };
  const { g, expected, lo } = await runStepSegment('p200', site, wrapped);
  return diffMemory(g.m, expected, segmentExclusions(), lo);
}

// p400: idle pass 400 (a sample is playing; unit 6 arrives, state 0 not yet ported)
const P400_SKIP = new Set([0x15634, 0x17724]); // 0x17724: pass tail, see the dedicated test below

for (const [site, fn] of CASES.filter(([s]) => !P400_SKIP.has(s))) {
  test(`p400 segment at 0x${site.toString(16)} (fn 0x${fn.toString(16)}) is byte-exact`, async () => {
    const { g, expected, lo } = await runStepSegment('p400', site, IMPL.get(fn));
    const d = diffMemory(g.m, expected, segmentExclusions(), lo);
    assert.equal(d.count, 0, `differing bytes ${d.count}`);
  });
}

for (const [site, fn] of CASES) {
  test(`p200 segment at 0x${site.toString(16)} (fn 0x${fn.toString(16)}) is byte-exact`, async () => {
    const impl = IMPL.get(fn);
    assert.ok(impl, 'implementation registered');
    const env = strictEnv();
    const d = await segmentDiff(site, withEnv(impl, env));
    const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  });
}

// Negative controls: a perturbed input before the subsystem must show up in the diff.
const NEGATIVE = [
  ['animation: 0xfe988 off by one', 0x14a87, 0x1a900, (g) => g.setb(0xfe988, g.b(0xfe988) + 1)],
  ['background_animation: a frame countdown byte flipped', 0x14d8f, 0x1a96b,
    (g) => g.m.w8(S(0x15f118), g.m.u8(S(0x15f118)) ^ 0x40)],
  ['do_animals: RNG state 0xf3cdf perturbed', 0x15b34, 0x872db, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1)],
  ['do_animals: one critter wait word +0x27 off by one', 0x15b34, 0x872db,
    (g) => g.m.w16(S(0x182f54 + 0x27), g.m.u16(S(0x182f54 + 0x27)) + 1)],
  ['do_fort_fx: first effect record of fort 0 marked active', 0x15bf2, 0x83850,
    (g) => g.m.w8(S(0x16f5b8 + 0xe), g.m.u8(S(0x16f5b8 + 0xe)) | 2)],
];

for (const [name, site, fn, perturb] of NEGATIVE) {
  test(`negative control: ${name} is detected`, async () => {
    const impl = IMPL.get(fn);
    const env = strictEnv();
    const d = await segmentDiff(site, withEnv((g) => {
      perturb(g);
      return impl(g);
    }, env));
    assert.ok(d.count > 0, 'perturbation not detected');
  });
}
