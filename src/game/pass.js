// One main-loop pass of ZED.EXE (head 0x14741 .. back-jump), single-player path.
// Each subsystem call is preceded (where the original has one) by its profiling marker:
// 60 bytes of the subsystem's embedded name copied to 0x67157 (in the code object) and the
// marker value (fn - 0x1001f, relocation-invariant) stored at 0x11d530 and 0x10cbe9.
// After most calls the original runs FUN_00047546 (serial link ring drain).
// Subsystems are looked up in `IMPL` by static address; anything missing stops in strict mode.
import { S } from './memory.js';
import { randAlt } from './core.js';
import { gameTick, pitInterruptsWithoutTick } from './miles.js';
import { applyPendingInput } from './input.js';
import { timePoint } from './timepoint.js';

// [site, fn (negative = indirect through that pointer variable), marker, namePtr, drain]
export const STEPS = [
  [0x148e7, 0x1b173, 0x1b173, 0x1489f, true], // purge_crap_waypoints
  [0x1494e, 0x19f1b, 0x19f1b, 0x14907, true], // reset_sounds_played
  [0x149b0, 0x68899, 0x68899, 0x1496e, false], // check_drag_box
  [0x149b5, 0x1830a, 0, 0, false], // 
  [0x149ba, 0x1833a, 0, 0, false], // 
  [0x149bf, 0x68b00, 0, 0, true], // 
  [0x14a2a, 0x266ee, 0x266ee, 0x149df, true], // check_drag_building_box
  [0x14a87, 0x1a900, 0x1a900, 0x14a4a, true], // animation
  [0x14ae7, 0x6730a, 0x6730a, 0x14aa7, true], // radar_scroll
  [0x14b48, 0x67a5c, 0x67a5c, 0x14b07, false], // scroll_screen
  [0x14bf3, -0xf4314, 0xf4314, 0x14bb5, true], // do_scr
  [0x14c58, 0x2b472, 0x2b472, 0x14c14, true], // draw_markers
  [0x14cc2, 0x3efca, 0x3efca, 0x14c78, true], // draw_building_shad
  [0x14d23, 0x7d876, 0x7d876, 0x14ce2, true], // do_tracks
  [0x14d8f, 0x1a96b, 0x1a96b, 0x14d43, true], // background_animation
  [0x14df3, 0x2a649, 0x2a649, 0x14daf, true], // draw_bridges
  [0x14e55, 0x12e2f, 0x12e2f, 0x14e13, true], // draw_forts
  [0x14ebe, 0x4d639, 0x4d639, 0x14e75, true], // 
  [0x14f24, 0x3f0a3, 0x3f0a3, 0x14ede, true], // draw_buildings
  [0x14f90, 0x495ea, 0x495ea, 0x14f44, true], // draw_squashed_robots
  [0x14ffa, 0x4d149, 0x4d149, 0x14fb0, true], // show_current_order
  [0x15057, 0x95d54, 0x95d54, 0x1501a, true], // do_replay
  [0x150c2, 0x672c5, 0x672c5, 0x15077, true], // calc_territory_percents
  [0x1512a, 0x192e2, 0x192e2, 0x150e2, false], // draw_cursor_type
  [0x15193, 0x69ae3, 0x69ae3, 0x15151, true], // check_hotspots
  [0x151fa, 0x18ebd, 0x18ebd, 0x151b3, true], // check_middle_button
  [0x15259, 0x69bf5, 0x69bf5, 0x1521a, true], // print_syncs
  [0x152be, 0x1beee, 0x1beee, 0x15279, true], // wibble_near_timer
  [0x1531c, 0x4533e, 0x4533e, 0x152de, true], // crap_timer
  [0x1537a, 0x4539c, 0x4539c, 0x1533c, true], // fort_timer
  [0x153e0, 0x45430, 0x45430, 0x1539a, true], // 
  [0x1543d, 0x42f5f, 0x42f5f, 0x15400, true], // 
  [0x154a6, 0x4551d, 0x4551d, 0x1545d, true], // make_all_robots_cheer
  [0x1550d, 0x455cf, 0x455cf, 0x154c6, true], // make_all_robots_boo
  [0x15570, 0x96693, 0x96693, 0x1552d, true], // check_CPU_queue
  [0x155d7, 0x75ba1, 0x75ba1, 0x15590, true], // update_group_timers
  [0x15634, 0x5f8ad, 0x5f8ad, 0x155f7, true], // do_robots
  [0x15692, 0x99740, 0x99740, 0x15654, true], // 
  [0x156f6, 0x13614, 0x13614, 0x156b2, true], // 
  [0x15758, 0x2b772, 0x2b772, 0x15716, true], // draw_flags
  [0x157b9, 0x1a286, 0x1a286, 0x15778, true], // check_movable
  [0x15817, 0x4b426, 0x4b426, 0x157d9, true], // pathfinder
  [0x15874, 0x61315, 0x61315, 0x15837, true], // do_deaths
  [0x158d8, 0x49b5e, 0x49b5e, 0x15894, true], // draw_objects
  [0x15939, 0x841a3, 0x841a3, 0x158f8, true], // do_explosions
  [0x1599d, 0x7e34c, 0x7e34c, 0x15959, true], // do_exhaust_fumes
  [0x159ff, 0x59e01, 0x59e01, 0x159bd, true], // do_sand_spurts
  [0x15a6c, 0x2be21, 0x2be21, 0x15a1f, true], // do_stationary_effects
  [0x15ad2, 0x943b0, 0x943b0, 0x15a8c, true], // multi_frame_router
  [0x15b34, 0x872db, 0x872db, 0x15af2, true], // do_animals
  [0x15b94, 0x87e8c, 0x87e8c, 0x15b54, true], // do_birds
  [0x15bf2, 0x83850, 0x83850, 0x15bb4, true], // do_fort_fx
  [0x15c56, 0x85e1a, 0x85e1a, 0x15c12, true], // start_random
  [0x15cbc, 0x12cc2, 0x12cc2, 0x15c76, true], // draw_fort_overlays
  [0x15d19, 0x42bbf, 0x42bbf, 0x15cdc, false], // 
  [0x15d82, 0x7c057, 0x7c057, 0x15d40, true], // do_sprite_list
  [0x15de1, 0x6c1b4, 0x6c1b4, 0x15da2, true], // do_pixel_fx
  [0x15e3f, 0x59f76, 0x59f76, 0x15e01, true], // do_bullets
  [0x15ea0, 0x1a8f1, 0x1a8f1, 0x15e5f, true], // destroy_forts
  [0x15f05, 0x59465, 0x59465, 0x15ec0, true], // do_missile_trails
  [0x15f67, 0x5896f, 0x5896f, 0x15f25, true], // do_projectiles
  [0x15fc9, 0x4c891, 0x4c891, 0x15f87, true], // set_radar_list
  [0x1602f, 0x67992, 0x67992, 0x15fe9, true], // test_lock_validity
  [0x16098, 0x18e5a, 0x18e5a, 0x1604f, true], // cancel_goto_or_attack
  [0x160f6, 0x135d9, 0x135d9, 0x160b8, true], // fort_doors
  [0x1615a, 0x1267b, 0x1267b, 0x16116, true], // do_fort_sequence
  [0x161bd, 0x3eb7d, 0x3eb7d, 0x1617a, true], // play_shwing
  [0x1621f, 0x5eb6a, 0x5eb6a, 0x161dd, true], // print_lock
  [0x16280, 0x68a38, 0x68a38, 0x1623f, true], // draw_drag_box
  [0x162e7, 0x1a23d, 0x1a23d, 0x162a0, true], // call_command_select
  [0x16349, 0x729c1, 0x729c1, 0x16307, true], // target_aquired
  [0x163af, 0x6a3ee, 0x6a3ee, 0x16369, true], // display_sprmem
  [0x16417, 0x192e2, 0x192e2, 0x163cf, true], // draw_cursor_type
  [0x16481, 0x19059, 0x19059, 0x16437, true], // show_selected_name
  [0x164ea, 0x19098, 0x19098, 0x164a1, true], // draw_pointed_name
  [0x16552, 0x19256, 0x19256, 0x1650a, true], // draw_object_name
  [0x165b1, 0x1bf63, 0x1bf63, 0x16572, true], // 
  [0x1660e, 0x1c07c, 0x1c07c, 0x165d1, true], // 
  [0x16678, 0x4d79b, 0x4d79b, 0x1662e, true], // draw_cursor_object
  [0x166de, -0xf435c, 0xf435c, 0x16698, true], // restore_barbit
  [0x16746, -0xf4368, 0xf4368, 0x166ff, true], // restore_all_bar
  [0x167ad, 0x19f44, 0x19f44, 0x16767, true], // do_repeated_sounds
  [0x16815, 0x1a1d0, 0x1a1d0, 0x167cd, true], // play_delayed_effects
  [0x16877, 0x43f9a, 0x43f9a, 0x16835, true], // monitor_speech
  [0x168dd, 0x44153, 0x44153, 0x16897, true], // monitor_box_speech
  [0x16942, 0x46672, 0x46672, 0x168fd, true], // random_atmosphere
  [0x169a3, 0x1bfd4, 0x1bfd4, 0x16962, true], // 
  [0x16a02, 0x1c0ed, 0x1c0ed, 0x169c3, true], // 
  [0x16a6b, 0x18c6a, 0x18c6a, 0x16a22, true], // display_waypoints
  [0x16ad4, 0x4d580, 0x4d580, 0x16a8b, true], // print_conf_cursor
  [0x16b36, 0x1b063, 0x1b063, 0x16af4, true], // show_speed
  [0x16b9e, 0x1aeea, 0x1aeea, 0x16b56, true], // show_unit_values
  [0x16c09, 0x2bce2, 0x2bce2, 0x16bbe, true], // show_objects_values
  [0x16c72, 0x9a100, 0x9a100, 0x16c29, true], // show_attack_ratio
  [0x16cde, 0x274a6, 0x274a6, 0x16c92, true], // print_made_guns_list
  [0x16d43, 0x1b212, 0x1b212, 0x16cfe, true], // show_resource
  [0x16dac, 0x25974, 0x25974, 0x16d63, true], // draw_building_box
  [0x16e1f, 0x27333, 0x27333, 0x16dcc, true], // print_hardware_manufactured
  [0x16e89, 0x4df71, 0x4df71, 0x16e3f, true], // stop_gun_placement
  [0x16ef9, 0x4591d, 0x4591d, 0x16ea9, true], // 
  [0x16f62, 0x2b6d8, 0x2b6d8, 0x16f19, true], // check_invisible_flags
  [0x16fc2, 0x69a06, 0x69a06, 0x16f82, false], // wait_message
  [0x16fc7, 0x1bd9a, 0, 0, true], // 
  [0x1702d, 0x4c6f4, 0x4c6f4, 0x16fe7, false], // update_status_vars
  [0x17032, -0xf436c, 0, 0, false], // 
  [0x17038, 0x438d0, 0, 0, true], // set_team_colours
  [0x170a2, 0x36b19, 0x36b19, 0x17058, false], // 
  [0x17114, 0x4366e, 0x4366e, 0x170c8, true], // 
  [0x1717d, 0x43280, 0x43280, 0x17134, true], // 
  [0x171e2, 0x698d7, 0x698d7, 0x1719d, true], // draw_edit_bar
  [0x1724a, 0x69bf4, 0x69bf4, 0x17202, false], // 
  [0x172c2, 0x43e0d, 0x43e0d, 0x1727a, true], // set_distortion_level
  [0x17326, 0x438d0, 0x438d0, 0x172e2, true], // set_team_colours
  [0x1738e, 0x46ce7, 0x46ce7, 0x17346, true], // check_pending_orders
  [0x173f5, 0x479bd, 0x479bd, 0x173ae, true], // check_command_queue
  [0x1745b, 0x47793, 0x47793, 0x17415, true], // check_for_commands
  [0x174b8, 0x85928, 0x85928, 0x1747b, true], // 
  [0x1751b, 0x4c5a4, 0x4c5a4, 0x174d8, true], // 
  [0x17578, 0x46a5c, 0x46a5c, 0x1753b, true], // sync_wait
  [0x175d4, 0x82629, 0x82629, 0x17598, true], // fly_fade
  [0x1763c, 0x17d93, 0x17d93, 0x175f4, false], // show_recorder_status
  [0x176b5, -0xf4348, 0xf4348, 0x17678, false], // swap_wait
  [0x176bb, 0x1836b, 0, 0, true], // 
  [0x17724, 0x1a887, 0x1a887, 0x176db, false], // change_cycled_colours
];

export const IMPL = new Map(); // static fn address -> (g) => void

export function register(addr, f) {
  // one translation per routine: a second registration is a merge error
  if (IMPL.has(addr)) throw new Error(`subsystem 0x${addr.toString(16)} registered twice`);
  IMPL.set(addr, f);
}

// Steps whose marker writes only 0x11d530, and only when [0xfe91e] == 0 (mostly drawing
// steps, e.g. 0x158bc before draw_objects); the name copy is unconditional.
const SINGLE_MARKER = new Set([0x14bf3, 0x14c58, 0x14cc2, 0x14d23, 0x14d8f, 0x14df3, 0x14e55,
  0x14ebe, 0x14f24, 0x14f90, 0x14ffa, 0x1512a, 0x15758, 0x158d8, 0x15a6c, 0x15b34, 0x15b94,
  0x15c56, 0x161bd, 0x1621f, 0x163af, 0x16417, 0x16481, 0x164ea, 0x16552, 0x16678, 0x166de,
  0x16746, 0x16a6b, 0x16ad4, 0x16b36, 0x16b9e, 0x16c09, 0x16c72, 0x16cde, 0x16d43, 0x16dac,
  0x16e1f, 0x16e89, 0x170a2, 0x17114, 0x1717d, 0x171e2, 0x1724a]);

// The profiling marker before the call at `site`
export function marker(g, value, namePtr, site = 0) {
  if (namePtr) g.m.copy(S(0x67157), S(namePtr), 60);
  // both immediates are relocated: a data-object marker (indirect calls) and the code-object
  // 0x1001f get different deltas, so compute with live addresses
  const v = (S(value) - S(0x1001f)) >>> 0;
  if (SINGLE_MARKER.has(site)) {
    if (g.b(0xfe91e) === 0) g.setd(0x11d530, v);
    return;
  }
  g.setd(0x11d530, v);
  g.setd(0x10cbe9, v);
}

function callFn(g, fn, site) {
  let target = fn;
  if (fn < 0) target = g.d(-fn) - 0x20f000; // indirect: live code pointer -> static
  const f = IMPL.get(target);
  if (!f) {
    g.unsupported(site, `main-loop subsystem 0x${target.toString(16)} not ported`);
    return undefined;
  }
  return f(g); // subsystems that signal CF return a boolean
}

// FUN_00047546: with [0x13c97c] < 2 drains the serial link's receive ring (FUN_00047576; its
// only writer is the UART IRQ handler 0x4863e, not the keyboard: docs/re/NOTES.md "Leaving a
// level"); empty in single player
export function keyboardDrain(g) {
  if (g.b(0x13c97c) >= 2) {
    if (g.b(0xfe91e) !== 0) g.unsupported(0x47559, 'multiplayer keyboard path');
    return;
  }
  const ebp = g.d(0xf4158);
  const m = g.m;
  const k = (o) => (ebp + S(o)) >>> 0; // [EBP + obj2 immediate]: wraps into the DOS-memory copy
  let cx = m.u16(k(0xc0c3c));
  while (cx !== m.u16(k(0xc0c3a))) {
    const al = m.u8((k(0xc07ba) + cx) >>> 0);
    if (g.b(0x1ede24) !== 0) g.unsupported(0x4759f, 'keyboard recorder path FUN_00095a69');
    let edi = g.d(0x134eac);
    m.w8(edi, al);
    edi = (((edi + 1 - S(0x1ec39c)) & 0x3ff) + S(0x1ec39c)) >>> 0;
    g.setd(0x134eac, edi);
    cx = (cx + 1) & 0x3ff;
  }
  m.w16(k(0xc0c3c), cx);
  if (g.b(0x1ede24) !== 0) g.unsupported(0x4756f, 'FUN_00095436');
}

// main-loop head 0x14741 .. 0x14884
export function head(g) {
  const copy = [[0x1dcce0, 0xf3d1b], [0x1dcce2, 0xf3d1f], [0x1dcce4, 0xf3d23], [0x1dcce6, 0xf3d27],
    [0x1dcce8, 0xf3d1d], [0x1dccea, 0xf3d21], [0x1dccec, 0xf3d25], [0x1dccee, 0xf3d29]];
  for (const [s, d] of copy) g.setw(d, g.w(s));
  g.setb(0x1dccdd, 0);
  g.setb(0x1d62f9, 0);
  g.setb(0x1d5f4c, 1);
  g.setd(0x10cbe5, g.d(0x129d94));
  if (g.d(0xf3f78) === g.d(0x115720)) g.setb(0x1d5b05, 0);
  callFn(g, 0x69fa4, 0x147d4);
  g.setd(0x11dd2a, S(0x11dd36));
  g.setd(0x1d5af6, 0);
  g.setb(0x107dc8, 0);
  g.setb(0x107dc9, 0);
  if (g.d(0xf3f78) === g.d(0x11d76a)) {
    const eax = randAlt(g) & 0x7f;
    g.setd(0x11d76a, (eax + g.d(0xf3f78)) >>> 0);
    g.m.w8(S(0x466a7), 1); // byte in the code object
  }
  if (g.b(0x11d63a) !== 0) g.unsupported(0x1482b, 'pause loop');
  g.setd(0x14385c, g.d(0x17e72c));
  // 0x14876: CALL 0x1b08c is a bare RET
}

// 0x14b4d..0x14b93: inline code after scroll_screen
function afterScroll(g) {
  g.setb(0xfe919, 0);
  g.setb(0xfe91a, 0);
  g.setd(0xf4010, S(0xf4978));
  g.setd(0xf401c, S(0xf55fa));
  for (let i = 0; i < 4; i++) g.setb(0x10570c + i, 0);
  g.setb(0x10570c + g.b(0xfe91d), 1);
}

export const INLINE_AFTER = new Map([
  [0x14b48, afterScroll],
  [0x1512a, (g) => g.setb(0x11566d, 1)],
  [0x15d19, (g) => g.setb(0x10cc16, 0)],
]);

// FUN_0006ea2c: quit/hotkey check on the last keypress; returns CF
export function checkQuitKeys(g) {
  if (g.b(0xd6877) || g.b(0x10d430) || g.b(0x10d431)) return false;
  const eax = g.d(0xf4158);
  const m = g.m;
  if (m.u8((eax + S(0xc00eb)) >>> 0) === 0) return false;
  const k = m.u8((eax + S(0xc00f0)) >>> 0);
  if (k === 0x77) {
    g.setb(0x1c4c13, 1);
    g.setb(0xfe96e, ~g.b(0xfe96e));
    g.setb(0x10d372, ~g.b(0x10d372));
    g.setb(0x115e67, ~g.b(0x115e67));
    return false;
  }
  if (k === 0x68) {
    if (g.b(0xfe91e) === 0) return false;
    g.setb(0xd6877, 1);
    return true;
  }
  if (g.b(0x1d5f4c) !== 0 && g.b(0xfe91e) !== 0) return false;
  if (k === 0x71) {
    g.setb(0x10d430, 1);
    return true;
  }
  return false;
}

// Run one pass. Returns 'continue' at the back jump to the loop head, 'modal' when the tail
// entered a dialog that waits for frames (g.modal; run it with runModalFrame), an exit
// object { exit: 0x13ae4, code } when the level is left (src/game/subsys/leave.js), or
// { levelEnd: 0x1a3a5, from } when the game ends the level (do_fort_sequence's JMP at 0x126d8;
// src/game/bootlevel.js levelEndToNextFrames continues there).
export function runPass(g) {
  if (g.modal) throw new Error('runPass while a dialog runs (use runModalFrame)');
  if (g.b(0xfe91e) !== 0) g.unsupported(0x14741, 'multiplayer main loop');
  // mouse driver events pending at the loop head (INT 33h callback 0x11ec3, src/game/input.js)
  applyPendingInput(g);
  head(g);
  const timing = g.env && g.env.timing;
  for (const [site, fn, mk, namePtr, drain] of STEPS) {
    // 70 Hz ticks that fall before this step (environment input; the original takes them
    // asynchronously, possibly inside a subsystem; this models them between subsystems).
    // Each tick brings the PIT interrupts before it (src/game/miles.js); pitBefore names
    // further PIT interrupts after the last tick (default: none, they come with the next tick).
    timeBefore(g, timing, site);
    if (mk) marker(g, mk, namePtr, site);
    callFn(g, fn, site);
    if (g.levelEnd) { // do_fort_sequence left the main loop (0x126d8: JMP 0x1a3a5)
      const r = g.levelEnd;
      g.levelEnd = null;
      return r;
    }
    if (drain) keyboardDrain(g);
    const inl = INLINE_AFTER.get(site);
    if (inl) inl(g);
    if (site === 0x17724) {
      // 0x17729: pass counter
      g.setd(0xf3f78, g.d(0xf3f78) + 1);
    }
  }
  return driveTail(g, tail(g), timing);
}

// The tail is a generator: it yields at each frame wait of a dialog it enters (pause, quit
// confirmation; the yielded value is the AL of that [0xf4348] swap, which runs when the dialog
// is resumed) and returns 'continue' or an exit object.
function driveTail(g, it, timing) {
  const s = it.next();
  if (!s.done) {
    g.modal = { it, al: s.value & 0xff };
    return 'modal';
  }
  g.modal = null;
  // ticks of the tail (after the last step, before the next loop head 0x14741)
  if (s.value === 'continue') timeBefore(g, timing, 0x14741);
  return s.value;
}

// One frame of the dialog the tail entered: the host's input of that frame (applied as at the
// loop head), then the code up to the next frame wait. Returns like runPass.
export function runModalFrame(g) {
  if (!g.modal) throw new Error('runModalFrame without a dialog');
  applyPendingInput(g);
  return driveTail(g, g.modal.it, g.env && g.env.timing);
}

// Ticks a frame waits for at least: swap_wait loops until [0xfe96a] > max(1, AL)
export function ticksPerFrame(g) {
  const al = g.modal ? g.modal.al : g.b(0xfe96c);
  return Math.max(1, al) + 1;
}

// Hooks of the tail filled by src/game/subsys/leave.js (keyboard commands and the paths that
// leave the main loop); without them those paths stop in strict mode.
export const TAIL = {};

function timeBefore(g, timing, site) {
  if (!timing) return;
  if (timing.ticksBefore) for (let n = timing.ticksBefore(g, site); n > 0; n--) gameTick(g);
  if (timing.pitBefore) pitInterruptsWithoutTick(g, timing.pitBefore(g, site));
}

// 0x1772f..: post-swap bookkeeping, end-of-level checks, keyboard commands
function* tail(g) {
  keyboardDrain(g); // 0x1772f
  marker(g, 0x49072, 0x1774a);
  callFn(g, 0x49072, 0x1778f);
  keyboardDrain(g);
  marker(g, 0x1b08f, 0x177af);
  callFn(g, 0x1b08f, 0x177f9);
  keyboardDrain(g);
  marker(g, 0x6956c, 0x17819);
  callFn(g, 0x6956c, 0x17857);
  // 0x1785c: the quit keys, unless [0x1cd2f6] or (multiplayer) this player is out
  if (g.b(0x1cd2f6) === 0 && !(g.b(0xfe91e) !== 0 && g.b(0x10d43d + g.b(0xfe91d)) === 0)) {
    g.setb(0x1d633b, 1);
    const quit = checkQuitKeys(g);
    g.setb(0x1d633b, 0);
    if (quit) {
      if (!TAIL.quitKeys) g.unsupported(0x178a0, 'quit/abort level from keyboard');
      else {
        timePoint(g, 0x178a0);
        const r = yield* TAIL.quitKeys(g); // 0x178a0: null = back at 0x17948
        if (r) return r;
      }
    }
  }
  if (callFn(g, 0x183e5, 0x17948) === true) return 'continue'; // CF set -> JMP 0x14741; NC -> 0x17954
  if (g.b(0x1e02b1) !== 0) {
    g.setb(0x1e02b1, g.b(0x1e02b1) - 1);
    if (g.b(0x1e02b1) === 1) { // 0x1796c: the menu button's countdown ended (FUN_0004cc00)
      if (!TAIL.menuCommand) g.unsupported(0x1796c, 'timed jump 0x17eb4');
      else return yield* TAIL.menuCommand(g);
    }
  }
  if (g.b(0x10cbf8) === 1) { // 0x17978: set by the bottom-bar button FUN_0004cc8a
    if (!TAIL.panelF3) g.unsupported(0x17978, 'jump 0x187de');
    else return yield* TAIL.panelF3(g);
  }
  const edi = S(0x1c48a1);
  g.m.w16(edi + 0xa, 0);
  g.m.w16(edi, 0xffff);
  g.setb(0x11566d, 1);
  keyboardDrain(g);
  marker(g, 0x6eb1d, 0x179b0);
  const key = inkey(g);
  if (key === null) {
    g.setb(0x11d76e, 0xff);
    return 'continue';
  }
  g.setb(0x11d76e, key & 0xff);
  if (!TAIL.keyCommand) {
    g.unsupported(0x17a01, `keyboard command handling (key 0x${key.toString(16)})`);
    return 'continue';
  }
  return yield* TAIL.keyCommand(g, key);
}

// FUN_0006eb1d inkey: returns the pending key word or null
export function inkey(g) {
  if (g.b(0x11566d) === 0) {
    if (checkQuitKeys(g)) {
      g.setd(0x11598d, 0x20);
      g.unsupported(0x6eb35, 'quit from inkey');
    } else {
      g.setd(0x11598d, 0x20);
    }
  }
  g.setb(0x11566d, 0);
  const edi = (g.d(0xf4158) + S(0xc00f0)) >>> 0;
  const ax = g.m.u16(edi);
  g.m.w16(edi, 0);
  return ax ? ax : null;
}
