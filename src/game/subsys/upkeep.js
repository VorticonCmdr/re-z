// Small per-pass unit subsystems (static addresses in comments).
import { S } from '../memory.js';
import { register } from '../pass.js';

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
    g.unsupported(0x966ae, 'queued computer order due (FUN_000966c1)');
    m.w8(esi + 0xe, 0xff);
  }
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

// FUN_0001a286 check_movable: computer-player helpers for teams 1..4 (gated)
export function checkMovable(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0x10d439) !== 0 && g.b(0xfe934) === 0) { g.unsupported(0x1a30e, 'FUN_00012832'); return; }
  if (g.b(0x10d43a) !== 0 && g.b(0xfe935) === 0) { g.unsupported(0x1a31a, 'FUN_00012935'); return; }
  if (g.b(0xfe91e) === 0) return;
  if (s16(g.w(0xf3d7f)) <= 2) return;
  if (g.b(0x10d43b) !== 0 && g.b(0xfe936) === 0) { g.unsupported(0x1a326, 'FUN_00012a3a'); return; }
  if (s16(g.w(0xf3d7f)) <= 3) return;
  if (g.b(0x10d43c) !== 0 && g.b(0xfe937) === 0) g.unsupported(0x1a332, 'FUN_00012b38');
}

// FUN_0004b426 pathfinder: a coroutine ([0xf3fbc] = resume address, -1 when idle). When idle
// it looks for the next unit (round robin from [0xf3f90]) waiting for a path (+0x31 bit 6).
export function pathfinder(g) {
  const m = g.m;
  if (g.d(0xf3fbc) !== 0xffffffff) {
    g.unsupported(0x4b433, 'pathfinder search in progress');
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

// FUN_000967dc: percentage of live entries in the 64 records at 0x17de88 (0x1e bytes) whose
// +8 is 1, among those whose +8 is 0 or 1
function cpuShare(g) {
  const m = g.m;
  let al = 0;
  let bl = 0;
  for (let i = 0; i < 0x40; i++) {
    const e = S(0x17de88) + i * 0x1e;
    if (m.s16(e) <= 0) continue;
    if (m.u8(e + 8) === 0) bl = (bl + 1) & 0xff;
    if (m.u8(e + 8) === 1) al = (al + 1) & 0xff;
  }
  const ebx = bl + al;
  if (ebx === 0) return 0;
  return Math.floor((al * 100) / ebx) & 0xff; // DIV BX with DX = 0
}

// FUN_00099740: computer player. Only the per-pass prologue is ported.
export function cpuPlayer(g) {
  const m = g.m;
  if (g.b(0xfe91e) === 0) { // FUN_00096824: music tension from the share above
    let dl = g.b(0x17e608);
    if (cpuShare(g) > 0x28) g.setb(0x1f94b0, dl); // FUN_0001355c is a RET
    else {
      dl += dl >> 1;
      if (dl > 0x7f) dl = 0x7f;
      g.setb(0x1f94b0, dl);
      g.setw(0xf3d57, 1); // FUN_00013552
    }
  }
  m.w32(S(0x67193), S(0x99749));
  for (let i = 0; i < 0x40; i++) { // FUN_0009b09c
    const e = S(0x17de88) + i * 0x1e;
    if (m.u16(e + 0x16) !== 0) m.w16(e + 0x16, m.u16(e + 0x16) - 1);
  }
  if (g.b(0xfe91e) !== 0 || g.w(0xf3f39) === 0 || g.b(0xfe91b) !== 0) return;
  g.unsupported(0x9979f, 'computer player turn (FUN_0009bb0f ...)');
}

register(0x99740, cpuPlayer);
register(0x75ba1, updateGroupTimers);
register(0x96693, checkCpuQueue);
register(0x61315, doDeaths);
register(0x1a286, checkMovable);
register(0x4b426, pathfinder);
