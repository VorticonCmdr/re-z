import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runStepSegment, segmentExclusions } from './segment.js';
import { diffMemory } from './calls.js';
import '../../src/game/subsys/index.js';
import { IMPL } from '../../src/game/pass.js';


// [site, static fn] of main-loop steps checked against pass 200 (idle level 1)
const CASES = [
  [0x148e7, 0x1b173],
  [0x1494e, 0x19f1b],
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
];

for (const [site, fn] of CASES) {
  test(`p200 segment at 0x${site.toString(16)} (fn 0x${fn.toString(16)}) is byte-exact`, async () => {
    const impl = IMPL.get(fn);
    assert.ok(impl, 'implementation registered');
    const { g, expected, lo } = await runStepSegment('p200', site, impl);
    const d = diffMemory(g.m, expected, segmentExclusions(), lo);
    const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  });
}
