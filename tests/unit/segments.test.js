import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions, segmentOf, stepDiff, strictEnv, withEnv } from './segment.js';
import { diffMemory } from './calls.js';
import '../../src/game/subsys/index.js';
import { IMPL, STEPS, keyboardDrain, marker } from '../../src/game/pass.js';
import { S } from '../../src/game/memory.js';
import { DRAW_CONTROL } from '../../src/game/subsys/draw.js';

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
  [0x15692, 0x99740], // computer player (odd pass: no turn; see cpuplayer.test.js)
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

const segmentDiff = (site, impl, capture = 'p200') => stepDiff(capture, site, impl);

// p400: idle pass 400 (a sample is playing; unit 6 arrives: state 0, then an object in range)
const P400_SKIP = new Set([0x17724]); // 0x17724: pass tail, see the dedicated test below

// (0x16481 and 0x16a6b were checked with exact sound-byte counts until the driver-owned
// channel block joined SOUND_ISR_RANGES; they are now ordinary byte-exact cases.)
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
    (g) => g.m.w8(S(0x162e54) + 0x79, 1), 'diff', 1], // list record + count (0x13628 then checks it)
  ['show_recorder_status: replay state 3', 0x1763c, 0x17d93, (g) => g.setb(0x1a4709, 3), 'throw'],
  // start: the graph is copied into the work buffer [0x1f2408] and its next hops cleared
  ['multi_frame_router: state 1 -> work buffer rebuilt', 0x15ad2, 0x943b0, (g) => g.setb(0x1f21bc, 1), 'diff', 1],
  ['do_replay: replay state 2', 0x15057, 0x95d54, (g) => g.setb(0x1a4709, 2), 'throw'],
  // the fader state 0x1fb7dc..0x1fc3e6 lies inside STACK_RANGE (excluded): only 0xff30a shows
  ['fly_fade: two steps left -> 0xff30a = 1', 0x175d4, 0x82629, (g) => g.setw(0x1fc3dc, 2), 'diff', 0],
  ['overlay animations: record position set', 0x15d19, 0x42bbf, (g) => g.setd(0x1d6271, 0x100), 'throw'],
  ['panel: radar blink phase 0x12a020 = 3 -> blink colours written', 0x170a2, 0x36b19,
    (g) => g.setb(0x12a020, 3), 'diff', 1],
  ['panel: view scroll x moved -> view rectangle', 0x170a2, 0x36b19,
    (g) => g.setw(0xf3f60, g.w(0xf3f60) + 0x40), 'diff', 1],
  // p200 caches equal the counts; 10 more bought guns -> digits and bar (FUN_0003286f) redrawn
  ['panel: bought guns 0xfe934 + 10 -> gun digits and bar redrawn', 0x170a2, 0x36b19,
    (g) => g.setb(0xfe934, g.b(0xfe934) + 10), 'diff', 1],
  // the radar tooltip path (FUN_00035513) runs instead of stopping: the cell under the pointer
  // is empty in this capture, so only the perturbed words differ (the tooltip's pixels are
  // checked against the oracle in tests/unit/panelbuttons.test.js)
  ['panel: mouse over the radar -> tooltip path runs', 0x170a2, 0x36b19, (g) => {
    g.setw(0xf3cdb, 0x21e + g.d(0x12a968) + (g.d(0x12a970) >>> 1));
    g.setw(0xf3cdd, g.d(0x12a96c) + (g.d(0x12a974) >>> 1));
  }, 'diff', 3],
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

// The same subsystems on the select_move passes (a squad selected at 200, a move ordered at
// 205, walking at 230). Not checked: 0x15d19 on seg_205, whose segment holds ~6000 bytes of
// the sound driver's periodic interrupt work (0x144c40.., 0x144f79, live 0x402038..: the
// same runs appear in every fifth segment of that pass, e.g. after check_CPU_queue and
// do_animals); 0x42bbf takes the same idle path there as on seg_200.
// 0x170a2 (panel) on seg_205/seg_230 runs the talking face and the speech scope (speech
// states 4 and 3) and the selection bar; on seg_200 the redraw of the selected-unit panel
// (layout strip, background, two digit glyphs) and the opening scope (speech state 1).
const SELECT_MOVE = [0x16ef9, 0x14e55, 0x15cbc, 0x156f6, 0x15d19, 0x17114, 0x175d4, 0x1763c, 0x15ad2,
  0x15057, 0x17032, 0x170a2];
for (const pn of ['seg_200', 'seg_205', 'seg_230']) {
  for (const site of SELECT_MOVE) {
    if (pn === 'seg_205' && site === 0x15d19) continue;
    test(`select_move ${pn} segment at 0x${site.toString(16)} is byte-exact`, async () => {
      const st = STEPS.find((s) => s[0] === site);
      const impl = (g) => IMPL.get(st[1] < 0 ? g.d(-st[1]) - (S(0x10000) - 0x10000) : st[1])(g);
      const d = await segmentDiff(site, withEnv(impl, strictEnv()), `../scenarios/select_move/${pn}`);
      const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
      assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
    });
  }
}

// seg_200 panel: a perturbed selected-unit kind (another layout record), a different number
// [0xf3d67] (other digit glyphs) and a later speech start (another scope opening step) are seen
for (const [name, perturb] of [
  ['unit number 0xf3d67 + 1', (g) => g.setb(0xf3d67, g.b(0xf3d67) + 1)],
  ['selection kind 0xf3d6c + 1', (g) => g.setb(0xf3d6c, g.b(0xf3d6c) + 1)],
  ['speech start time 0x129dac - 3 (scope opening step)', (g) => g.setw(0x129dac, g.w(0x129dac) - 3)],
]) {
  test(`negative control: select_move seg_200 panel with ${name} is detected`, async () => {
    const d = await segmentDiff(0x170a2, withEnv((g) => { perturb(g); return IMPL.get(0x36b19)(g); }, strictEnv()),
      '../scenarios/select_move/seg_200');
    assert.ok(d.count > 0, 'perturbation not detected');
  });
}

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

// p000 (level-1 pass 0): the first panel update after the level load clears the portrait
// (FUN_0002ec99, cache 0x12e9b2 -> -2) and the selection panel (FUN_0002f047, FUN_0002ee70;
// 0x12e9e8 = 1, 0x10cbf6 = 0xff) and draws both gun counters with their bars (FUN_0003286f,
// caches -1 -> 4).
const panelP000 = (perturb) => stepDiff('p000', 0x170a2, withEnv((g) => {
  if (perturb) perturb(g);
  return IMPL.get(0x36b19)(g);
}, strictEnv()));
const img = (g, i) => (g.d(0x129f20) + g.m.u32((g.d(0x129f20) + i * 8 + 4) >>> 0)) >>> 0;

test('p000 segment at 0x170a2 (control panel: portrait / selection clears, gun bars) is byte-exact', async () => {
  const d = await panelP000();
  const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
});

// Overwrite controls: the last byte of each block copy and corner bytes of both bars are
// perturbed before the call; the port rewrites them.
const lowBar = (g, pos, row, col) => (g.d(0x129f14) + g.d(pos) + row * 0x220 + col) >>> 0;
for (const [name, addr] of [
  ['portrait clear, last byte', (g) => g.d(0x129f10) + g.d(0x129e86) + 336 * 4 - 1],
  ['selection clear 0x73, last byte', (g) => g.d(0x129f10) + g.d(0x129e82) + 1872 * 4 - 1],
  ['selection clear 0x2e, last byte', (g) => g.d(0x129f10) + g.d(0x129e7e) + 336 * 4 - 1],
  ['gun bar 0, row 15 column 0', (g) => lowBar(g, 0x129e8a, 15, 0)],
  ['gun bar 1, row 15 last column', (g) => lowBar(g, 0x129e8e, 15, 0x4f)],
]) {
  test(`p000 panel overwrite control: ${name}`, async () => {
    const port = await panelP000((g) => g.m.w8(addr(g) >>> 0, g.m.u8(addr(g) >>> 0) ^ 0xff));
    assert.equal(port.count, 0, `port leaves ${port.count} differing bytes`);
  });
}

// Source-row controls of the bar (SVGA rows 0, 1, 2 x 12, then 4, 4 for the filled part and
// 3, 5 for the rest): a perturbed image byte differs by itself (1 byte), and by one more for
// each destination row that reads it. Image 0x45 row 3 and image 0x47 row 4 are never read.
for (const [name, i, row, col, n] of [
  ['image 0x45 row 4 column 0 (rows 14, 15)', 0x45, 4, 0, 3],
  ['image 0x45 row 3 column 0 (unread)', 0x45, 3, 0, 1],
  ['image 0x47 row 5 last column (bars 0 and 1, row 15)', 0x47, 5, 0x4f, 3],
  ['image 0x47 row 4 last column (unread)', 0x47, 4, 0x4f, 1],
]) {
  test(`p000 panel bar source control: ${name}`, async () => {
    const d = await panelP000((g) => {
      const a = img(g, i) + row * 0x50 + col;
      g.m.w8(a, g.m.u8(a) ^ 0xff);
    });
    assert.equal(d.count, n);
  });
}
