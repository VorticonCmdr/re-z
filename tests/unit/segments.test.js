import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions, segmentOf } from './segment.js';
import { diffMemory } from './calls.js';
import '../../src/game/subsys/index.js';
import { IMPL, STEPS, keyboardDrain, marker } from '../../src/game/pass.js';
import { S } from '../../src/game/memory.js';
import { DRAW_CONTROL } from '../../src/game/subsys/draw.js';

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
  // drawing / HUD (src/game/subsys/draw.js)
  [0x14ae7, 0x6730a], // radar_scroll (idle: no target)
  [0x14b48, 0x67a5c], // scroll_screen
  [0x15259, 0x69bf5], // print_syncs
  [0x16ad4, 0x4d580], // print_conf_cursor (idle: no cursor)
  [0x16b36, 0x1b063], // show_speed (idle: off)
  [0x163af, 0x6a3ee], // display_sprmem (idle: off)
  [0x171e2, 0x698d7], // draw_edit_bar (RET)
  [0x16c72, 0x9a100], // show_attack_ratio (RET)
  [0x166de, 0x69ae2], // restore_barbit = [0xf435c] (SVGA RET)
  [0x16746, 0x69ae2], // restore_all_bar = [0xf4368] (SVGA RET)
  [0x17032, 0x69ae2], // [0xf436c] (SVGA RET)
  [0x14bf3, 0x3c257], // do_scr = [0xf4314] (bank, row-drawer pointers, 0x131361)
  [0x14c58, 0x2b472], // draw_markers
  [0x14cc2, 0x3efca], // draw_building_shad
  [0x14f90, 0x495ea], // draw_squashed_robots
  [0x16cde, 0x274a6], // print_made_guns_list
  [0x16e1f, 0x27333], // print_hardware_manufactured
  [0x1512a, 0x192e2], // draw_cursor_type (first site; pointer in view, nothing under it)
  [0x16417, 0x192e2], // draw_cursor_type (second site)
  [0x16481, 0x19059], // show_selected_name (counter only)
  [0x164ea, 0x19098], // draw_pointed_name (idle: none)
  [0x16552, 0x19256], // draw_object_name (idle: none)
  [0x16678, 0x4d79b], // draw_cursor_object (idle: none)
  [0x14ebe, 0x4d639], // gun placement (idle: off)
  [0x14ffa, 0x4d149], // show_current_order (clears 0x13527c; no selection)
  [0x1621f, 0x5eb6a], // print_lock (idle: no selection)
  [0x16280, 0x68a38], // draw_drag_box (idle: none)
  [0x16a6b, 0x18c6a], // display_waypoints (idle: off)
  [0x16b9e, 0x1aeea], // show_unit_values (debug off)
  [0x16c09, 0x2bce2], // show_objects_values (debug off)
  [0x16d43, 0x1b212], // show_resource (off)
  [0x16dac, 0x25974], // draw_building_box (idle: none)
  [0x15fc9, 0x4c891], // set_radar_list
  [0x14d23, 0x7d876], // do_tracks (idle: no track)
  [0x158d8, 0x49b5e], // draw_objects (frames, ground sprites, sprite-list entries)
  [0x15758, 0x2b772], // draw_flags (flag poles and fort flags into the sprite list)
  [0x14f24, 0x3f0a3], // draw_buildings (power station parts, two factories producing, fort factory)
  [0x14df3, 0x2a649], // draw_bridges (level 1: no bridge; list reset)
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
async function segmentDiff(site, impl, capture = 'p200') {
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
  const { g, expected, lo } = await runStepSegment(capture, site, wrapped);
  return diffMemory(g.m, expected, segmentExclusions(), lo);
}

// p400: idle pass 400 (a sample is playing; unit 6 arrives: state 0, then an object in range)
const P400_SKIP = new Set([0x17724, 0x16481, 0x16a6b]); // 0x17724: pass tail, see the dedicated test below

// 0x16481 (show_selected_name: only 0x11d6e0 += 1 here) and 0x16a6b (display_waypoints: off)
// run while the playing sample's interrupt updates Miles bytes outside SOUND_ISR_RANGES:
// live 0x84c03c / 0x84c050 (next to the excluded 0x84c051) and the channel block
// 0x342ba0..0x342c3e (static 0x144ba0..). Neither subsystem writes there. Checked with the
// exact counts instead of widening the shared exclusions (coordinator decision).
for (const [site, fn, count, lo, hi] of [[0x16481, 0x19059, 2, 0x84c03c, 0x84c051], [0x16a6b, 0x18c6a, 68, 0x342ba0, 0x342c40]]) {
  test(`p400 segment at 0x${site.toString(16)}: only ${count} sound-interrupt bytes differ`, async () => {
    const { g, expected, lo: base } = await runStepSegment('p400', site, IMPL.get(fn));
    const d = diffMemory(g.m, expected, segmentExclusions(), base);
    assert.equal(d.count, count);
    for (const [a, n] of d.runs) assert.ok(a >= lo && a + n <= hi, `run 0x${a.toString(16)}+${n} outside the sound bytes`);
  });
}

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
// the list-full flag 0x1c4c6c set while the subsystem runs: no sprite-list entries
const listFullDuring = (g) => {
  const v = g.b(0x1c4c6c);
  g.setb(0x1c4c6c, 1);
  return () => g.setb(0x1c4c6c, v);
};

const NEGATIVE = [
  // drawing / HUD (draw.js). A perturbation may return an undo applied after the subsystem,
  // so that only the subsystem's reaction is left in the diff.
  ['draw_buildings: sprite list full, no building top entry', 0x14f24, 0x3f0a3, listFullDuring],
  ['draw_flags: sprite list full', 0x15758, 0x2b772, listFullDuring],
  ['draw_objects: sprite list full', 0x158d8, 0x49b5e, listFullDuring],
  ['set_radar_list: another player team', 0x15fc9, 0x4c891, (g) => { g.setb(0xfe91d, g.b(0xfe91d) ^ 1); return () => g.setb(0xfe91d, g.b(0xfe91d) ^ 1); }],
  ['scroll_screen: scroll speed 0xf3db3 = 2', 0x14b48, 0x67a5c, (g) => g.setw(0xf3db3, 2)],
  ['radar_scroll: a radar target at (0, 0)', 0x14ae7, 0x6730a, (g) => { g.setw(0xf3ce3, 0); g.setw(0xf3ce5, 0); }],
  ['show_selected_name: early return (0xf3f68 set) skips the counter', 0x16481, 0x19059, (g) => { g.setd(0xf3f68, 1); return () => g.setd(0xf3f68, 0); }],
  ['animation: 0xfe988 off by one', 0x14a87, 0x1a900, (g) => g.setb(0xfe988, g.b(0xfe988) + 1)],
  ['background_animation: a frame countdown byte flipped', 0x14d8f, 0x1a96b,
    (g) => g.m.w8(S(0x15f118), g.m.u8(S(0x15f118)) ^ 0x40)],
  ['do_animals: RNG state 0xf3cdf perturbed', 0x15b34, 0x872db, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1)],
  ['do_animals: one critter wait word +0x27 off by one', 0x15b34, 0x872db,
    (g) => g.m.w16(S(0x182f54 + 0x27), g.m.u16(S(0x182f54 + 0x27)) + 1)],
  ['do_fort_fx: first effect record of fort 0 marked active', 0x15bf2, 0x83850,
    (g) => g.m.w8(S(0x16f5b8 + 0xe), g.m.u8(S(0x16f5b8 + 0xe)) | 2)],
];

// Omission controls: the drawing state (bank, sprite core locals, ...) not written back
for (const [name, site, fn] of [['do_scr', 0x14bf3, 0x3c257], ['draw_buildings', 0x14f24, 0x3f0a3]]) {
  test(`negative control: ${name} without commitDrawState is detected`, async () => {
    const impl = IMPL.get(fn);
    DRAW_CONTROL.commit = false;
    try {
      const d = await segmentDiff(site, withEnv(impl, strictEnv()));
      assert.ok(d.count > 0, 'omission not detected');
    } finally {
      DRAW_CONTROL.commit = true;
    }
  });
}

for (const [name, site, fn, perturb] of NEGATIVE) {
  test(`negative control: ${name} is detected`, async () => {
    const impl = IMPL.get(fn);
    const env = strictEnv();
    const d = await segmentDiff(site, withEnv((g) => {
      const undo = perturb(g);
      const r = impl(g);
      if (typeof undo === 'function') undo();
      return r;
    }, env));
    assert.ok(d.count > 0, 'perturbation not detected');
  });
}

// select_move scenario, pass 200 (tools/dosbox/capture_scenario.py): the squad of unit 0 is
// selected during this pass with the pointer over it, so the selection drawers run: the
// pointed name (every pass while hovering), the selected name (first pass), the lock markers
// (line drawers), and the pointer tests over a unit (before and after the selection).
const SELECT_200 = '../scenarios/select_move/seg_200';
const SELECT_CASES = [
  [0x1512a, 0x192e2], // draw_cursor_type: pointer over an own unit, no selection yet
  [0x16417, 0x192e2], // draw_cursor_type: pointer over the selected unit (select pointer 0xae8)
  [0x1621f, 0x5eb6a], // print_lock: lock markers of the selected squad
  [0x16481, 0x19059], // show_selected_name: name of the selected unit
  [0x164ea, 0x19098], // draw_pointed_name: name of the unit under the pointer
  [0x14bf3, 0x3c257], [0x14c58, 0x2b472], [0x14cc2, 0x3efca], [0x14d23, 0x7d876], [0x14df3, 0x2a649],
  [0x14f24, 0x3f0a3], [0x14f90, 0x495ea], [0x14ffa, 0x4d149], [0x15758, 0x2b772], [0x158d8, 0x49b5e],
  [0x15fc9, 0x4c891], [0x16280, 0x68a38], [0x16552, 0x19256], [0x16678, 0x4d79b], [0x16a6b, 0x18c6a],
  [0x16cde, 0x274a6], [0x16e1f, 0x27333], [0x14ae7, 0x6730a], [0x14b48, 0x67a5c],
];

for (const [site, fn] of SELECT_CASES) {
  test(`select_move pass 200 segment at 0x${site.toString(16)} (fn 0x${fn.toString(16)}) is byte-exact`, async () => {
    const d = await segmentDiff(site, withEnv(IMPL.get(fn), strictEnv()), SELECT_200);
    const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  });
}

// negative controls for the selection drawers: without the drawing state (bank of the lock
// lines / of the name text)
for (const [name, site, fn] of [['print_lock', 0x1621f, 0x5eb6a], ['show_selected_name', 0x16481, 0x19059]]) {
  test(`negative control: select_move ${name} without commitDrawState is detected`, async () => {
    DRAW_CONTROL.commit = false;
    try {
      const d = await segmentDiff(site, withEnv(IMPL.get(fn), strictEnv()), SELECT_200);
      assert.ok(d.count > 0, 'omission not detected');
    } finally {
      DRAW_CONTROL.commit = true;
    }
  });
}


// swap_wait (0x176b5, pointer step [0xf4348] = 0x816a4): presentation + tick wait. Ticks
// before the call are already in the captured memory (0xfe96a = 8 under the debugger); one
// more tick fell into the presentation's retrace waits in each capture (0xfe96d = 9 after),
// so ticksElapsed = 1 [obs: p200, p400, select_move 200/230]. The pointer
// save-under pixels (16x16 at [0x1a4200]+0x12) come from the screen, which the harness does
// not render: they are fed back from the expected state, so those 256 bytes are NOT verified.
for (const pass of ['p200', 'p400', '../scenarios/select_move/seg_200', '../scenarios/select_move/seg_230']) {
  test(`${pass} segment at 0x176b5 (swap_wait) is byte-exact except the fed-back save-under`, async () => {
    let expectedRef;
    const impl = (g) => {
      const dst = g.m.u32(S(0x1a4200)) + 0x12;
      g.env = {
        timing: { ticksElapsed: () => 1 },
        video: {
          setDac() {},
          framePixels: (x, y, w, h) => expectedRef.slice(dst - expectedLo, dst - expectedLo + w * h),
        },
      };
      IMPL.get(0x816a4)(g);
    };
    let expectedLo;
    const { loadPass } = await import('./passes.js');
    const p = loadPass(pass);
    expectedLo = p.lo;
    expectedRef = p.stateAt(segmentOf(p, 0x176b5) + 1);
    const { g, expected, lo } = await runStepSegment(pass, 0x176b5, impl);
    const d = diffMemory(g.m, expected, segmentExclusions(), lo);
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${d.runs.slice(0, 8).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ')}`);
  });
}
