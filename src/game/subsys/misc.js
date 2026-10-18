// Small main-loop subsystems (static addresses in comments).
import { S } from '../memory.js';
import { register } from '../pass.js';

// FUN_00069fa4: track the low-water mark of free sprite-cache space
export function spriteCacheLowWater(g) {
  const eax = (g.d(0xf400c) - g.d(0xf4014)) | 0;
  const cur = g.d(0x1e02b3) | 0;
  if (cur === -1 || eax > cur) g.setd(0x1e02b3, eax >>> 0);
}

// FUN_0001b173 purge_crap_waypoints: free waypoint records (pool 0xd7adb, 0x12c0 x 8 bytes)
// that are neither chained from another record (+4) nor referenced by a unit (+0x14).
export function purgeCrapWaypoints(g) {
  const m = g.m;
  const mark = S(0x11c26c);
  const pool = S(0xd7adb);
  m.fill(mark, 0x12c0, 0);
  for (let i = 0; i < 0x12c0; i++) {
    const p = m.u32(pool + i * 8 + 4);
    if (p === 0xffffffff) m.w8(mark + i, 1);
    else if (p !== 0) m.w8(mark + ((((p - pool) >>> 0) >>> 3) >>> 0), 1);
  }
  let ebp = S(0x162e54);
  for (let n = 0; n < 0xf0; n++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    const p = m.u32(ebp + 0x14);
    if (p !== 0 && p !== 0xffffffff) m.w8(mark + ((((p - pool) >>> 0) >>> 3) >>> 0), 1);
  }
  for (let i = 0; i < 0x12c0; i++) if (m.u8(mark + i) === 0) m.w32(pool + i * 8 + 4, 0xffffffff);
}

// FUN_00019f1b reset_sounds_played (+ FUN_0001a1d1: is the ambient water tile in view?)
export function resetSoundsPlayed(g) {
  g.setb(0x11d736, 0);
  g.setb(0xff35d, 0);
  g.setb(0xff35e, 0);
  g.setb(0xff35f, 0);
  g.setb(0x11d739, 0);
  waterInView(g);
}

function waterInView(g) {
  const m = g.m;
  // FUN_0005f36d: map plane0 cell of the scroll position
  let edi = S(0xf6910) + (g.w(0xf3f60) >> 4) + (g.w(0xf3f64) & 0xfff0) * 8 + 0x4000; // plane1
  let rows = g.w(0xf4108) >> 4;
  const cols = g.w(0xf4104) >> 4;
  const set = g.b(0xd2402 + 0xf0 * g.b(0xf3d63));
  const want = set === 3 ? 0x28 : 0x9d;
  for (; rows > 0; rows--) {
    for (let c = 0; c < cols; c++) {
      if (m.u8(edi + c) === want) {
        g.setb(0xff35e, 1);
        return;
      }
    }
    edi += 0x80;
  }
  g.setb(0xff35e, 0);
}

register(0x69fa4, spriteCacheLowWater);
register(0x1b173, purgeCrapWaypoints);
register(0x19f1b, resetSoundsPlayed);
