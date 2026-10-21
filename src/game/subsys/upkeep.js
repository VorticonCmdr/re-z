// Small per-pass unit subsystems (static addresses in comments).
import { fortTaken } from './fort.js';
import { S } from '../memory.js';
import { register } from '../pass.js';
import { executeCommand } from './orders.js';
import { resumeSearch } from './pathfind.js';

const s16 = (v) => (v << 16) >> 16;

// FUN_00075ba1 update_group_timers: count down the 240 bytes at 0x10d567; [0x10d657] =
// number still running, [0x10d659] = its minimum (JL: kept while smaller)
export function updateGroupTimers(g) {
  const m = g.m;
  let n = 0;
  for (let i = 0; i < 0xf0; i++) {
    const a = S(0x10d567) + i;
    if (m.u8(a) !== 0) {
      m.w8(a, m.u8(a) - 1);
      n++;
    }
  }
  g.setw(0x10d657, n);
  if (!(s16(g.w(0x10d659)) < s16(n))) g.setw(0x10d659, n);
}

// FUN_00096693 check_CPU_queue: per unit, a delayed computer-player order (0xd6a68, 16 bytes;
// +0xe = 0xff when empty) and a parallel dword counter at 0xd0c74
export function checkCpuQueue(g) {
  const m = g.m;
  let edi = S(0xd0c74);
  let esi = S(0xd6a68);
  for (let n = 0xf0; n > 0; n--, esi += 0x10, edi += 0x10) {
    if (m.u8(esi + 0xe) === 0xff) continue;
    m.w32(edi, m.u32(edi) - 1);
    m.w32(esi, m.u32(esi) - 1);
    if (!(m.u32(esi) & 0x80000000)) continue;
    queuedOrderDue(g, esi, edi); // FUN_000966c1
    m.w8(esi + 0xe, 0xff);
  }
}

// FUN_000966c1: execute a due queue entry (+4 group, +8 x/y dwords, +0xc extra word, +0xe
// command) for the group's leader. The copy at 0xd0c74 must agree and the leader must be on
// team 1, else FUN_000967d5 (FUN_000648c9: a stack switch out of the main loop, not
// translated). Quirk: the last comparison is dead (JZ tests the flags of the +8 comparison,
// MOV does not change them) and [0xf3e13] takes the copy's +0xc word.
function queuedOrderDue(g, esi, edi) {
  const m = g.m;
  const al = m.u8(esi + 0xe);
  if (m.u8(edi + 0xe) !== al) { g.unsupported(0x966d0, 'CPU queue copy mismatch (+0xe, FUN_000967d5)'); return; }
  g.setb(0xff210, al);
  const ebx = m.u32(esi + 4);
  if (ebx !== m.u32(edi + 4)) { g.unsupported(0x966e9, 'CPU queue copy mismatch (+4, FUN_000967d5)'); return; }
  if (m.u8(ebx + 0x13) === 0xff || m.u8(ebx + 0x12) === 0) return;
  const ebp = S(0x162e54) + ((0xb8 * m.u8(ebx + 0x13)) & 0xffff);
  g.setd(0xf4048, ebp);
  if ((m.u8(ebp + 0x31) & 3) !== 1) { g.unsupported(0x96726, 'queued order for a unit not on team 1 (FUN_000967d5)'); return; }
  const xy = m.u32(esi + 8);
  if (xy !== m.u32(edi + 8)) { g.unsupported(0x9673a, 'CPU queue copy mismatch (+8, FUN_000967d5)'); return; }
  g.setd(0xf3e0f, xy);
  g.setw(0xf3e13, m.u16(edi + 0xc));
  executeCommand(g); // FUN_00046e55
}

// FUN_00061315 do_deaths: 15 death animations at 0xf4740 (8 bytes: sprite word, frames
// left, colour, x, y). Visible ones get a sprite-list entry; while running they advance.
export function doDeaths(g) {
  const m = g.m;
  let edi = g.d(0xf4010);
  for (let i = 0; i < 0xf; i++) {
    const e = S(0xf4740) + i * 8;
    const spr = m.u16(e);
    if (spr === 0xffff) continue;
    const x = (m.u16(e + 4) - g.w(0xf3f60)) & 0xffff;
    const y = (m.u16(e + 6) - g.w(0xf3f64)) & 0xffff;
    if (s16(x) > -0x10 && s16(x) < s16(g.w(0xf4104)) && s16(y) > -0x10 && s16(y) < s16(g.w(0xf4108))) {
      m.w16(edi, x);
      m.w16(edi + 2, y);
      m.w16(edi + 4, spr);
      m.w16(edi + 6, m.u8(e + 3));
      edi += 8;
      g.setd(0xf4010, edi);
    }
    if (g.b(0xfe91b) !== 0) {
      m.w16(e, m.u16(e) + 1);
      m.w8(e + 2, m.u8(e + 2) - 1);
      if (m.u8(e + 2) === 0) m.w16(e, 0xffff);
    }
  }
}

// FUN_0001a286 check_movable: a team still in the game ([0x10d439 + team]) without groups
// ([0xfe934 + team], counted by FUN_000762d7 / FUN_00075d85) loses its fort to team 4
// (FUN_00012832 / 12935 / 12a3a / 12b38 with EAX = 4: src/game/subsys/fort.js fortTaken)
export function checkMovable(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0x10d439) !== 0 && g.b(0xfe934) === 0) { fortTaken(g, 1, 4); return; }
  if (g.b(0x10d43a) !== 0 && g.b(0xfe935) === 0) { fortTaken(g, 2, 4); return; }
  if (g.b(0xfe91e) === 0) return;
  if (s16(g.w(0xf3d7f)) <= 2) return;
  if (g.b(0x10d43b) !== 0 && g.b(0xfe936) === 0) { fortTaken(g, 3, 4); return; }
  if (s16(g.w(0xf3d7f)) <= 3) return;
  if (g.b(0x10d43c) !== 0 && g.b(0xfe937) === 0) fortTaken(g, 4, 4);
}

// FUN_0004b426 pathfinder: a coroutine ([0xf3fbc] = resume address, -1 when idle). When idle
// it looks for the next unit (round robin from [0xf3f90]) waiting for a path (+0x31 bit 6).
export function pathfinder(g) {
  const m = g.m;
  if (g.d(0xf3fbc) !== 0xffffffff) {
    resumeSearch(g); // 0x4b433
    return;
  }
  let ebp = g.d(0xf3f90);
  for (let n = 0xf0; n > 0; n--) {
    ebp += 0xb8;
    if (ebp >= S(0x16dad4)) ebp = S(0x162e54);
    if (m.u8(ebp + 0x31) & 0x40) {
      g.setd(0xf3f90, ebp);
      g.setd(0xf3fbc, S(0x4a150));
      g.setb(0xff338, 0x7f);
      return;
    }
  }
}

register(0x75ba1, updateGroupTimers);
register(0x96693, checkCpuQueue);
register(0x61315, doDeaths);
register(0x1a286, checkMovable);
register(0x4b426, pathfinder);
