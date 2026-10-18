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
  [0x15692, 0x99740], // computer player (prologue)
  // src/game/subsys/music.js, misc2.js
  [0x16ef9, 0x4591d], // music mood (both fort scans, same mood: countdown 0x115ea6)
  [0x14e55, 0x12e2f], // draw_forts (drawing state only)
  [0x15cbc, 0x12cc2], // draw_fort_overlays (one sprite-list entry)
  [0x156f6, 0x13614], // vehicle list 0x17cbc8 (no unit with +0x79 = 1)
  [0x15d19, 0x42bbf], // overlay animations (both records idle)
  [0x17114, 0x4366e], // panel message lines (none)
  [0x175d4, 0x82629], // fly_fade (no fade running)
  [0x1763c, 0x17d93], // show_recorder_status (recorder off)
  [0x15ad2, 0x943b0], // multi_frame_router (idle)
  [0x15057, 0x95d54], // do_replay (not replaying: key table cleared)
  [0x17032, 0x69ae2], // [0xf436c] = 0x69ae2 (RET; asserted below)
  // src/game/subsys/panel.js
  [0x170a2, 0x36b19], // control panel: dirty checks, radar redraw, SVGA bank of the copies
];

// The segment of the last step (0x17724) runs into the tail: the pass counter (0x17729),
// the keyboard drain (0x1772f) and the marker of 0x49072 (0x1774a, site 0x1778f) belong to
// it; the shared harness stops at the next STEPS entry, so the test applies them.
async function segmentDiff(site, impl, passName = 'p200') {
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
  const { g, expected, lo } = await runStepSegment(passName, site, wrapped);
  return diffMemory(g.m, expected, segmentExclusions(), lo);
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

// ---- music.js / misc2.js / panel.js controls ----
// Overwrite controls: a byte the subsystem rewrites (with the same value on p200) is
// perturbed before the call; the port must still be byte-exact and a no-op must not be.
const OVERWRITE = [
  ['music mood: distance scratch 0xf40c0', 0x16ef9, 0x4591d, (g) => g.setd(0xf40c0, 0x12345678)],
  ['vehicle list count 0xff358', 0x156f6, 0x13614, (g) => g.setb(0xff358, 5)],
  ['overlay animations: 0x1da47c', 0x15d19, 0x42bbf, (g) => g.setb(0x1da47c, 0)],
  ['fly_fade: 0xff30a', 0x175d4, 0x82629, (g) => g.setb(0xff30a, 1)],
  ['do_replay: key table 0x1cceac and pointer 0x1cd2ac', 0x15057, 0x95d54, (g) => {
    g.setd(0x1cceac + 0x3f8, 0xdeadbeef);
    g.setd(0x1cd2ac, 0);
  }],
  ['draw_fort_overlays: the list slot at [0xf4010]', 0x15cbc, 0x12cc2, (g) => g.m.w32(g.d(0xf4010), 0x55aa55aa)],
  ['draw_forts: SVGA bank 0x1e6652', 0x14e55, 0x12e2f, (g) => g.setw(0x1e6652, g.w(0x1e6652) ^ 1)],
  ['panel: a radar pixel in the panel buffer', 0x170a2, 0x36b19,
    (g) => g.m.w8((g.d(0x12a95c) + g.d(0x12a964) + 5 * g.d(0x12a954) + 7) >>> 0, 0xee)],
  ['panel: a radar marker pixel', 0x170a2, 0x36b19, (g) => {
    const xt = g.m.u32(S(0x12a982) + g.m.u16(S(0x1851c8)) * 4);
    const yt = g.m.u32(S(0x12c986) + g.m.u16(S(0x1851c8) + 2) * 4);
    g.m.w8((g.d(0x12a95c) + g.d(0x12a964) + yt * g.d(0x12a954) + xt) >>> 0, 0x3e);
  }],
  ['panel: the hover map [0x129f28]', 0x170a2, 0x36b19, (g) => g.m.w8(g.d(0x129f28) + 0x100, 0x12)],
  ['panel: a building block in the radar layer [0x129f40]', 0x170a2, 0x36b19,
    (g) => g.m.w8((g.d(0x129f40) + g.m.u32(S(0x12a024))) >>> 0, 0x99)],
  ['panel: SVGA bank 0x1e6652', 0x170a2, 0x36b19, (g) => g.setw(0x1e6652, g.w(0x1e6652) ^ 3)],
];

for (const [name, site, fn, perturb] of OVERWRITE) {
  test(`overwrite control: ${name} is rewritten by the port, not by a no-op`, async () => {
    const impl = IMPL.get(fn);
    const port = await segmentDiff(site, withEnv((g) => { perturb(g); return impl(g); }, strictEnv()));
    assert.equal(port.count, 0, `port leaves ${port.count} differing bytes`);
    const noop = await segmentDiff(site, (g) => perturb(g));
    assert.ok(noop.count > 0, 'a no-op is not detected');
  });
}

// Input controls: a perturbed input must reach a gate (throw) or make the port differ in more
// bytes than the perturbed input itself (diff, N = bytes of the perturbation).
const INPUT = [
  ['music mood: countdown 0x115ea6 at 1 -> new track (RNG, 0xd7969)', 0x16ef9, 0x4591d,
    (g) => g.setd(0x115ea6, 1), 'diff', 2],
  ['music mood: level progress 0xd6a58 = 5 -> mood 7', 0x16ef9, 0x4591d, (g) => g.setw(0xd6a58, 5), 'diff', 1],
  ['music mood: multiplayer flag', 0x16ef9, 0x4591d, (g) => g.setb(0xfe91e, 1), 'throw'],
  ['draw_fort_overlays: fort flag 0x10d43d clear -> sprite 0x69b', 0x15cbc, 0x12cc2,
    (g) => g.setb(0x10d43d, 0), 'diff', 1],
  ['vehicle list: unit 0 made a vehicle', 0x156f6, 0x13614,
    (g) => g.m.w8(S(0x162e54) + 0x79, 1), 'throw'],
  ['show_recorder_status: replay state 3', 0x1763c, 0x17d93, (g) => g.setb(0x1a4709, 3), 'throw'],
  ['multi_frame_router: state 1', 0x15ad2, 0x943b0, (g) => g.setb(0x1f21bc, 1), 'throw'],
  ['do_replay: replay state 2', 0x15057, 0x95d54, (g) => g.setb(0x1a4709, 2), 'throw'],
  // the fader state 0x1fb7dc..0x1fc3e6 lies inside STACK_RANGE (excluded): only 0xff30a shows
  ['fly_fade: two steps left -> 0xff30a = 1', 0x175d4, 0x82629, (g) => g.setw(0x1fc3dc, 2), 'diff', 0],
  ['overlay animations: record position set', 0x15d19, 0x42bbf, (g) => g.setd(0x1d6271, 0x100), 'throw'],
  ['panel: radar blink phase 0x12a020 = 3 -> blink colours written', 0x170a2, 0x36b19,
    (g) => g.setb(0x12a020, 3), 'diff', 1],
  ['panel: view scroll x moved -> view rectangle', 0x170a2, 0x36b19,
    (g) => g.setw(0xf3f60, g.w(0xf3f60) + 0x40), 'diff', 1],
  ['panel: gun cache 0x12e9c2 stale -> digit redraw gate', 0x170a2, 0x36b19, (g) => g.setd(0x12e9c2, 0x31), 'throw'],
  ['panel: mouse over the radar -> tooltip gate', 0x170a2, 0x36b19, (g) => {
    g.setw(0xf3cdb, 0x21e + g.d(0x12a968) + 4);
    g.setw(0xf3cdd, g.d(0x12a96c) + 4);
  }, 'throw'],
];

for (const [name, site, fn, perturb, kind, n] of INPUT) {
  test(`input control: ${name}`, async () => {
    const impl = IMPL.get(fn);
    const env = strictEnv();
    env.video.setDac = () => {};
    const run = () => segmentDiff(site, withEnv((g) => { perturb(g); return impl(g); }, env));
    if (kind === 'throw') await assert.rejects(run, /unsupported original code path/);
    else {
      const port = await run();
      assert.ok(port.count > n, `port differs in ${port.count} bytes, perturbation ${n}`);
    }
  });
}

// The same subsystems on the select_move passes (a squad selected at 200, a move ordered at
// 205, walking at 230). Not checked: 0x15d19 on seg_205, whose segment holds ~6000 bytes of
// the sound driver's periodic interrupt work (0x144c40.., 0x144f79, live 0x402038..: the
// same runs appear in every fifth segment of that pass, e.g. after check_CPU_queue and
// do_animals); 0x42bbf takes the same idle path there as on seg_200.
// 0x170a2 (panel) on seg_205/seg_230 runs the talking face and the speech scope (speech
// states 4 and 3) and the selection bar; on seg_200 it reaches the gated redraw of the
// selected-unit panel (asserted below).
const SELECT_MOVE = [0x16ef9, 0x14e55, 0x15cbc, 0x156f6, 0x15d19, 0x17114, 0x175d4, 0x1763c, 0x15ad2,
  0x15057, 0x17032, 0x170a2];
for (const pn of ['seg_200', 'seg_205', 'seg_230']) {
  for (const site of SELECT_MOVE) {
    if (pn === 'seg_205' && site === 0x15d19) continue;
    if (pn === 'seg_200' && site === 0x170a2) continue;
    test(`select_move ${pn} segment at 0x${site.toString(16)} is byte-exact`, async () => {
      const st = STEPS.find((s) => s[0] === site);
      const impl = (g) => IMPL.get(st[1] < 0 ? g.d(-st[1]) - (S(0x10000) - 0x10000) : st[1])(g);
      const d = await segmentDiff(site, withEnv(impl, strictEnv()), `../scenarios/select_move/${pn}`);
      const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
      assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
    });
  }
}

test('select_move seg_200 panel step stops at the selected-unit panel redraw gate (0x2ea06)', async () => {
  await assert.rejects(segmentDiff(0x170a2, withEnv(IMPL.get(0x36b19), strictEnv()), '../scenarios/select_move/seg_200'),
    /0x2ea06/);
});

// Overwrite controls on seg_230: the scope row and the face buffer are redrawn by the port.
for (const [name, perturb] of [
  ['first scope row pixel', (g) => g.m.w8((g.d(0x129f10) + 0xfc2 + 4) >>> 0, 0xee)],
  ['LCG 0x120a24', (g) => g.setw(0x120a24, g.w(0x120a24) ^ 0x100)],
]) {
  test(`select_move seg_230 panel: ${name} perturbed is detected or rewritten`, async () => {
    const pn = '../scenarios/select_move/seg_230';
    const port = await segmentDiff(0x170a2, withEnv((g) => { perturb(g); return IMPL.get(0x36b19)(g); }, strictEnv()), pn);
    const noop = await segmentDiff(0x170a2, (g) => perturb(g), pn);
    assert.ok(noop.count > 0, 'a no-op is not detected');
    if (name.startsWith('LCG')) assert.ok(port.count > 0, 'an LCG perturbation is not detected');
    else assert.equal(port.count, 0, `port leaves ${port.count} differing bytes`);
  });
}

test('the indirect step 0x17032 calls [0xf436c] = 0x69ae2 (RET) in p200', async () => {
  const { g } = await runStepSegment('p200', 0x17032, () => {});
  assert.equal(g.d(0xf436c) - (S(0x10000) - 0x10000), 0x69ae2);
});
