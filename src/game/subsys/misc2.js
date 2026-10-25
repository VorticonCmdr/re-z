// Small main-loop steps: fort sprites/overlays, vehicle check, overlay animation, palette
// fade, recorder/replay idle paths, frame router (static addresses in comments).
import { S } from '../memory.js';
import { register } from '../pass.js';
import { rand } from '../core.js';
import { startMove } from './movement.js';
import { randRange } from './fxcommon.js';
import { buildingAt } from './unitsprites.js';
import { Playfield, MemorySprites } from '../../render/playfield.js';
import { drawPage } from '../svga.js';

const CODE = S(0x10000) - 0x10000; // live - static for obj1 (code pointers)

// FUN_0007b882: append a sprite-list entry (AX x, BX y, CX sprite, DX word). Returns CF
// (true = list full).
export function addSprite(g, ax, bx, cx, dx) {
  ax &= 0xffff;
  cx &= 0xffff;
  // 0x7b883: CMP AX,0 / JNZ over a NOP (no effect)
  if (cx > 0x1c2a) {
    // stores the caller's return address into the code object (0x6592c) and reports it
    g.unsupported(0x7b891, `sprite 0x${cx.toString(16)} out of range (FUN_00064675)`);
    return false;
  }
  const edi = g.d(0xf4010);
  if ((edi | 0) >= (S(0xf55f8) | 0)) return true;
  const m = g.m;
  m.w16(edi, ax);
  m.w16(edi + 2, bx & 0xffff);
  m.w16(edi + 4, cx);
  m.w16(edi + 6, dx & 0xffff);
  g.setd(0xf4010, (edi + 8) >>> 0);
  return false;
}

// 0x69ae2: RET (the idle entry of the video driver table, e.g. [0xf436c] at 0x17032)
export function ret69ae2() {}

// ---- draw_forts 0x12e2f: the pixels come from src/render/playfield.js (drawForts); here
// only the memory the drawing code writes (SVGA bank variables, sprite-core locals).
export function drawForts(g) {
  if (g.b(0xff352) !== 0 && g.d(0xf42ec) - CODE !== 0x3cf5a) g.unsupported(0x12fa8, `sprite draw entry [0xf42ec] = 0x${g.d(0xf42ec).toString(16)}`);
  const pf = new Playfield(g.m, new MemorySprites(g), { strict: g.strict });
  pf.g = g;
  pf.initState();
  pf.drawForts(drawPage(g));
  pf.commitDrawState();
}

// ---- draw_fort_overlays 0x12cc2: sprite-list entries over the enemy forts (no drawing)
function fortOverlay(g, xa, ya, flag) {
  const ax = (g.w(xa) + 0x30) & 0xffff;
  const bx = (g.w(ya) + 0x10) & 0xffff;
  const cx = g.b(flag) === 0 ? 0x69b : (g.b(0xfe92e) >> 2) + 0x699;
  addSprite(g, ax - g.w(0xf3f60), bx - g.w(0xf3f64), cx, 0);
}

export function drawFortOverlays(g) {
  fortOverlay(g, 0xf3d1f, 0xf3d21, 0x10d43d);
  if (g.b(0xfe91e) === 0) return;
  if (g.sw(0xf3d7f) < 3) return;
  fortOverlay(g, 0xf3d23, 0xf3d25, 0x10d43f);
}

// ---- FUN_00013614: vehicles (units with +0x79 = 1) list 0x17cbc8 and their checks
// FUN_00056c33: rebuild the list (20-byte records: unit, x, y, 0x20, 0x20) and its count
function vehicleList(g) {
  const m = g.m;
  let ebp = S(0x162e54);
  let edi = S(0x17cbc8);
  g.setb(0xff358, 0);
  for (let n = 0; n < 0xf0; n++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.u8(ebp + 0x79) !== 1) continue;
    if (m.u8(ebp + 0x6f) & 2) continue;
    m.w32(edi, ebp);
    m.w32(edi + 4, m.u16(ebp + 0x2c));
    m.w32(edi + 8, m.u16(ebp + 0x2e));
    m.w32(edi + 0xc, 0x20);
    m.w32(edi + 0x10, 0x20);
    edi += 0x14;
    g.setb(0xff358, g.b(0xff358) + 1);
  }
}

// FUN_0001375f: the record of a listed vehicle other than EBP (of EBP's team; EBP = -1: any)
// whose listed position is within 8 pixels of (eax, ebx): dx^2 + dy^2 <= 0x40 (16-bit IMUL
// squares). Returns the list record address or 0 (CF clear).
function vehicleNear(g, ebp, eax, ebx) {
  const m = g.m;
  const sq = (v) => { const s = (v << 16) >> 16; return s * s; };
  let esi = S(0x17cbc8);
  let cl = g.b(0xff358);
  do {
    const u = m.u32(esi);
    if (ebp !== u && (ebp === 0xffffffff || (m.u8(u + 0x31) & 3) === (m.u8(ebp + 0x31) & 3))) {
      if (((sq(eax - m.u32(esi + 4)) + sq(ebx - m.u32(esi + 8))) >>> 0) <= 0x40) return esi;
    }
    esi += 0x14;
    cl = (cl - 1) & 0xff;
  } while (cl !== 0);
  return 0;
}

// FUN_0001368f: move vehicle EDI to the first free spot of 8 around it (offset pairs at
// 0x11c1cc, starting at a random one): no listed vehicle within 8 pixels and the 2x2 plane-1
// cells passable by table 0x106ab1; then FUN_0007a04e (start the move).
function vehicleStepAside(g, edi) {
  const m = g.m;
  g.setd(0x1dec68, rand(g, 0x13695) & 0x38);
  for (let cl = 8; cl > 0; cl--) {
    const edx = g.d(0x1dec68);
    const eax = (m.u16(edi + 0x2c) + g.d(0x11c1cc + edx)) >>> 0;
    const ebx = (m.u16(edi + 0x2e) + g.d(0x11c1d0 + edx)) >>> 0;
    if (!vehicleNear(g, 0xffffffff, eax, ebx)) {
      g.setd(0xf4138, eax);
      g.setd(0xf413c, ebx);
      if (eax > 0xfff0) { g.unsupported(0x136dc, 'vehicle spot outside the map'); return; }
      const cell = S(0xfa910) + ((eax + 8) >>> 4) + ((ebx + 8) & 0xfff0) * 8;
      const open = [0, 1, 0x80, 0x81].every((o) => g.b(0x106ab1 + (m.u8(cell + o) & 0x7f)) === 0);
      if (open) {
        startMove(g, edi, eax & 0xffff, ebx & 0xffff);
        return;
      }
    }
    g.setd(0x1dec68, (g.d(0x1dec68) + 8) & 0x38);
  }
}

// FUN_00028cce: CF when (x, y) is inside an alive building of type 0 (memory effects of
// FUN_00028e6e remain)
function inBuilding0(g, x, y) {
  return !!buildingAt(g, x, y, false) && g.m.u8(g.d(0xf4154) + 4) === 0;
}

// 0x13628: two vehicles of a team that stand (stat slot +0x17 bit 0 clear) without a group
// order (+0x3a) within 8 pixels: the second one steps aside unless it is in a type-0 building.
export function vehicleChecks(g) {
  const m = g.m;
  vehicleList(g);
  let cl = g.b(0xff358);
  if (cl === 0) return;
  const idle = (u) => g.b(0x1857de + ((0x48 * m.u8(u + 0x5d)) & 0xffff)) === 0 && !(m.u8((m.u32(u + 8) + 0x17) >>> 0) & 1);
  let esi = S(0x17cbc8);
  do {
    const ebp = m.u32(esi);
    if (idle(ebp)) {
      const hit = vehicleNear(g, ebp, m.u32(esi + 4), m.u32(esi + 8));
      if (hit) {
        const edi = m.u32(hit);
        if (idle(edi) && !inBuilding0(g, m.u16(edi + 0x2c), m.u16(edi + 0x2e))) vehicleStepAside(g, edi);
      }
    }
    esi += 0x14;
    cl = (cl - 1) & 0xff;
  } while (cl !== 0);
}

// ---- FUN_00042bbf: overlay animations (two 6-dword records 0x1d6271 / 0x1d6289)
// FUN_00042cb7: one record; idle when its position (0x1d6271/0x1d6275) is zero
// The request (words 0x1d6271..: x, y, frame, sequence, countdown, table at 0x1d6285 of sequence records: +0 base sprite, +4 delay,
// +8.. frame offsets, -1 ends): each pass the frame sprite (base + offset) is listed at the point (FUN_0007b882); the pointer within 12 pixels
// right / below the sprite with a button down (or a unit of another team within 0x8d00 squared: FUN_00042e77) ends it ([0x1da47d] = 1),
// else the delay counts down and the frame advances; at the end of a sequence the next one is chosen (0 -> 3, 1 -> 2, others 4..7; 3 ends it)
// [static: the request is made by FUN_00042fbc (timers.js remarkEvent, rare); oracle: poke scenario random-remark-*]
const s32 = (v) => v | 0;
function nearestForeign(g, px, py) { // FUN_00042e77: the squared distance to the nearest unit of teams 1..3 (kinds 0 / 1 / 3 / 0xf / 0x10), sorted list at 0x1da47e
  const m = g.m;
  g.setd(0x11d6f7, px);
  g.setd(0x11d6fb, py);
  g.setb(0x1dc27e, 0);
  let edi = S(0x1da47e);
  const sq = (v) => { const d = (v << 16) >> 16; return d * d; };
  for (let i = 0, esi = S(0x162e54); i < 0xf0; i++, esi += 0xb8) {
    if ((m.u8(esi + 0x31) & 3) === 0 || !(m.u8(esi + 0x31) & 4)) continue;
    const k = m.u8(esi + 0x79);
    if (k !== 1 && k !== 0 && k !== 3 && k !== 0xf && k !== 0x10) continue;
    const d = (sq(m.u16(esi + 0x2c) - s32(g.d(0x11d6f7))) + sq(m.u16(esi + 0x2e) - s32(g.d(0x11d6fb)))) | 0;
    m.w32(edi, esi);
    m.w32(edi + 4, d >>> 0);
    g.setb(0x1dc27e, g.b(0x1dc27e) + 1);
    edi += 8;
  }
  const n = g.b(0x1dc27e);
  if (n === 0) return -1;
  if (n > 1) {
    for (let cl = n; cl > 0; cl--) {
      let esi = S(0x1da47e);
      for (let ch = n - 1; ch > 0; ch--, esi += 8) {
        if (s32(m.u32(esi + 4)) < s32(m.u32(esi + 0xc))) continue;
        const a = m.u32(esi + 4), p = m.u32(esi);
        m.w32(esi + 4, m.u32(esi + 0xc));
        m.w32(esi + 0xc, a);
        m.w32(esi, m.u32(esi + 8));
        m.w32(esi + 8, p);
      }
    }
  }
  return s32(m.u32(S(0x1da47e) + 4));
}

function overlayAnim(g) {
  const m = g.m;
  if ((g.d(0x1d6271) | g.d(0x1d6275)) === 0) return;
  for (;;) {
    const seq = () => m.u32(g.d(0x1d6285) + g.d(0x1d627d) * 4);
    let esi = seq();
    let ecx = m.u32(esi);
    g.setd(0xf413c, m.u32(esi + 4));
    const ebx = m.u32(esi + g.d(0x1d6279) * 4 + 8);
    if (ebx === 0xffffffff) { // 0x42df5: the sequence is over
      const st = g.d(0x1d627d);
      if (st === 3) { // 0x42e5e
        g.setd(0x1d6271, 0);
        g.setd(0x1d6275, 0);
        return;
      }
      let eax;
      if (st === 0) eax = 3;
      else if (st === 1) eax = 2;
      else eax = randRange(g, 4, 8); // FUN_0006f2ec
      eax &= 0xf;
      g.setd(0x1d627d, eax);
      g.setd(0x1d6279, 0);
      esi = seq();
      g.setd(0x1d6281, m.u32(esi + 4));
      continue;
    }
    ecx = (ecx + ebx) >>> 0;
    const sx = (g.d(0x1d6271) - g.w(0xf3f60)) & 0xffff, sy = (g.d(0x1d6275) - g.w(0xf3f64)) & 0xffff;
    addSprite(g, sx, sy, ecx, 0); // FUN_0007b882
    const [cx0, cy0] = g.b(0xfe97b) !== 0 ? [g.w(0xf3d51), g.w(0xf3d53)] : [g.w(0xf3cdb), g.w(0xf3cdd)]; // FUN_00067d72
    const dx = (((sx - cx0) << 16) >> 16), dy = (((sy - cy0) << 16) >> 16);
    let caught = false;
    if (dx < 0 && dy < 0 && -dx <= 0xc && -dy <= 0xc) {
      addSprite(g, sx, (sy - 0xc) & 0xffff, g.b(0x1da47c) + 0x189, 0);
      if (g.d(0x1d627d) !== 3 && (g.b(0xfe968) & 3) !== 0) caught = true;
    }
    if (!caught && g.d(0x1d627d) !== 3 && g.d(0x1d627d) !== 0) {
      const e = nearestForeign(g, g.d(0x1d6271), g.d(0x1d6275));
      if (e !== -1 && e <= 0x8d00) caught = true;
    }
    if (caught) { g.setb(0x1da47d, 1); return; }
    let delay = 0;
    g.setd(0x1d6281, g.d(0x1d6281) - 1);
    if (g.d(0x1d6281) !== 0) return;
    delay = g.d(0xf413c);
    if (g.d(0x1d627d) >= 4) delay = (rand(g, 0x42de0) & 7) + 8;
    g.setd(0x1d6281, delay);
    g.setd(0x1d6279, g.d(0x1d6279) + 1);
    return;
  }
}

export function overlayAnimations(g) {
  if (g.b(0xfe91e) !== 0) return;
  g.setb(0x1da47c, 0);
  g.setb(0x1da47d, 0);
  overlayAnim(g);
  const saved = [];
  for (let i = 0; i < 6; i++) saved.push(g.d(0x1d6271 + i * 4));
  g.setb(0x1da47c, 1);
  for (let i = 0; i < 6; i++) g.setd(0x1d6271 + i * 4, g.d(0x1d6289 + i * 4));
  overlayAnim(g);
  for (let i = 0; i < 6; i++) g.setd(0x1d6289 + i * 4, g.d(0x1d6271 + i * 4));
  for (let i = 0; i < 6; i++) g.setd(0x1d6271 + i * 4, saved[i]);
  if (g.b(0x1da47d) !== 0) {
    // FUN_0004313f
    g.setd(0x1d6279, 0);
    g.setd(0x1d627d, 0);
    g.setd(0x1d6281, 2);
    g.setd(0x1d6291, 0);
    g.setd(0x1d6295, 0);
    g.setd(0x1d6299, 2);
  }
}

// ---- FUN_0004366e: panel message lines (records of 0x49 bytes at 0x1c4734)
export function panelMessages(g) {
  const saved = g.d(0xf4108);
  g.setw(0xf4108, 0xc8);
  if (g.b(0xff352) !== 0) g.setw(0xf4108, g.d(0xf412c));
  const m = g.m;
  let edi = S(0x1c4734) + 0x16d;
  if (m.u16(edi) !== 0xffff) {
    if (g.b(0xff352) !== 0) g.setb(0x1d5b1c, 1);
    if (g.b(0x11587b) !== 0) g.unsupported(0x436e9, 'message line draw FUN_00043755');
    g.setb(0x1d5b1c, 0);
  }
  if (g.d(0x1c5177) !== 0) {
    g.setd(0x1c5177, g.d(0x1c5177) - 1);
    edi = S(0x1c4734) + 0x49 * (g.d(0x1c517b) & 0xff);
    if (m.u16(edi) !== 0xffff) g.unsupported(0x43749, 'message line draw FUN_00043755');
  }
  g.setd(0xf4108, saved);
}

// ---- fly_fade 0x82629: one step of the palette fader (FUN_0009cdf7), DAC upload on change
// FUN_0009cdf7: buffer 0x1fb7dc (256 x 12 bytes: r, g, b current 9.7 values, then deltas);
// [0x1fc3dc] steps left (negative: see below), [0x1fc3e0] wait steps. Returns 0/1.
function fadeStep(g) {
  if (g.w(0x1fc3dc) === 0) return 0;
  if (g.sw(0x1fc3e0) > 0) {
    g.setw(0x1fc3e0, g.w(0x1fc3e0) - 1);
    return 1;
  }
  if (g.sw(0x1fc3dc) < 0) {
    g.setw(0x1fc3dc, g.w(0x1fc3dc) + 1);
    if (g.w(0x1fc3dc) === 0) {
      g.unsupported(0x9ce75, 'fade turn-around: FUN_0009cb2a set-up');
      return 1;
    }
  }
  g.setw(0x1fc3dc, g.w(0x1fc3dc) - 1);
  const m = g.m;
  for (let i = 0, p = S(0x1fb7dc); i < 0x100; i++, p += 12) {
    m.w16(p, m.u16(p) + m.u16(p + 6));
    m.w16(p + 2, m.u16(p + 2) + m.u16(p + 8));
    m.w16(p + 4, m.u16(p + 4) + m.u16(p + 0xa));
  }
  return 1;
}

// FUN_00082640: [0xf4350] (0x82476 SVGA / 0x82445 VGA: the vertical retrace wait, one frame
// of the environment), then the 256 DAC entries from the fader buffer (value >> 7), each after
// a display-enable wait (port reads only).
function uploadDac(g) {
  const w = g.d(0xf4350) - CODE;
  if (w !== 0x82476 && w !== 0x82445) g.unsupported(0x82640, `video entry [0xf4350] = 0x${w.toString(16)}`);
  if (g.env.frame) g.env.frame(g); // the retrace wait: one frame of the environment (screen.envFrame)
  const v = g.env.video;
  if (!v || typeof v.setDac !== 'function') {
    g.unsupported('env.video', 'DAC upload has no environment provider');
    return;
  }
  const m = g.m;
  for (let i = 0, p = S(0x1fb7dc); i < 0x100; i++, p += 12) {
    v.setDac(i, (m.u16(p) >> 7) & 0xff, (m.u16(p + 2) >> 7) & 0xff, (m.u16(p + 4) >> 7) & 0xff);
  }
}

export function flyFade(g) {
  const r = fadeStep(g);
  g.setb(0xff30a, r);
  if (r !== 0) uploadDac(g);
}

// ---- show_recorder_status 0x17d93: recorder icon while recording/replaying
export function showRecorderStatus(g) {
  const s = g.b(0x1a4709);
  if (s === 1) {
    if (g.b(0xfe92e) & 4) g.unsupported(0x17da5, 'recorder icon draw (record)');
    return;
  }
  if (g.sb(0x1a4709) < 2) return;
  if (s === 3 || (g.b(0xfe92e) & 4)) g.unsupported(0x17ddb, 'recorder icon draw (replay)');
}

// ---- do_replay 0x95d54: replay playback (gated); otherwise only FUN_0009600f
function clearReplayKeys(g) { // FUN_0009600f
  const esi = S(0x1cceac);
  g.setd(0x1cd2ac, esi);
  for (let i = 0; i < 0x80; i++) {
    g.m.w32(esi + i * 8, 0);
    g.m.w32(esi + i * 8 + 4, 0);
  }
}

export function doReplay(g) {
  if (g.sb(0x1a4709) >= 2 && g.d(0xf3f68) === 0) {
    g.unsupported(0x95d6e, 'replay playback');
    return;
  }
  clearReplayKeys(g);
}

// ---- multi_frame_router 0x943b0: the next-hop table of the route graph, rebuilt over
// several passes. The graph [0xf40a8] has 0x60 nodes of 0x88 bytes: +0..+6 a rectangle
// (x0, y0, x1, y1 words; +0 = 0: unused node), +8 the centre cell (y * 128 + x), +0xa
// neighbour indices (0xff-terminated), +0x19 the neighbour distances, +0x28 the next hop
// towards each of the 0x60 nodes (0xff = none). [0x1f21bc] = 1 (set by level start and
// by bridge/building changes): copy the graph into the work buffer [0x1f2408], rebuild the
// links there (start); 2: one row of next hops per pass (0x1f2400 = row, 0x1f2404 = its
// node); after row 0x5f the buffer is copied back, [0x1f21bc] = 0, [0x1f21bd] = 1.
// All routines run with [0xf40a8] temporarily pointing at the work buffer.
const ROUTE_DIST = S(0x1f21fc); // 0x60 dwords: best distance per node
const ROUTE_FIRST = S(0x1f237c); // 0x60 bytes: first hop of that best path
const ROUTE_LINKS = S(0x1f21c0); // neighbour pointers of FUN_00094797
const routeNode = (g, i) => (Math.imul(0x88, i & 0xff) + g.d(0xf40a8)) >>> 0;

// FUN_00094878: all next hops = 0xff
function routeClearHops(g) {
  let esi = g.d(0xf40a8);
  for (let n = 0; n < 0x60; n++, esi += 0x88) g.m.fill(esi + 0x28, 0x60, 0xff);
}

// FUN_00094797 (inner test): rectangles EBP and ESI share an edge (signed overlap tests)
function routeTouches(m, esi, ebp) {
  const ax = m.u16(esi), bx = m.u16(esi + 4);
  if (ax === m.u16(ebp) || bx === m.u16(ebp + 4)) { // 0x94862
    return m.u16(esi + 2) === m.u16(ebp + 6) || m.u16(esi + 6) === m.u16(ebp + 2);
  }
  if (bx === m.u16(ebp) || ax === m.u16(ebp + 4)) { // 0x9484c
    return !(m.s16(esi + 6) < m.s16(ebp + 2)) && !(m.s16(esi + 2) > m.s16(ebp + 6));
  }
  const a2 = m.u16(esi + 2), b6 = m.u16(esi + 6);
  if (a2 === m.u16(ebp + 2) || b6 === m.u16(ebp + 6)) { // 0x94837
    return ax === m.u16(ebp + 4) || bx === m.u16(ebp);
  }
  if (b6 === m.u16(ebp + 2) || a2 === m.u16(ebp + 6)) { // 0x94822
    return !(m.s16(esi + 4) < m.s16(ebp)) && !(m.s16(esi) > m.s16(ebp + 4));
  }
  return false;
}

// FUN_00094797: pointers to the nodes touching node ESI into 0x1f21c0, count [0x143820]
function routeNeighbours(g, esi) {
  const m = g.m;
  g.setd(0x143820, 0);
  if (m.u16(esi) === 0) return;
  let edi = ROUTE_LINKS;
  let ebp = g.d(0xf40a8);
  for (let cl = 0x60; cl > 0; cl--, ebp = (ebp + 0x88) >>> 0) {
    if (m.u16(ebp) === 0 || ebp === esi) continue;
    if (!routeTouches(m, esi, ebp)) continue;
    m.w32(edi, ebp);
    edi += 4;
    g.setd(0x143820, g.d(0x143820) + 1);
  }
}

// FUN_000946b7: neighbour lists (+0xa) and distances (+0x19: the square-root table [0xf4028]
// at (dx/2)^2 + (dy/2)^2 of the centre cells, capped at 0x3ff) of every node
function routeLinks(g) {
  const m = g.m;
  let esi = g.d(0xf40a8);
  for (let cl = 0x60; cl > 0; cl--, esi = (esi + 0x88) >>> 0) {
    g.setd(0x1f23e4, 0);
    routeNeighbours(g, esi);
    let ebp = ROUTE_LINKS;
    for (let ch = g.b(0x143820); ch > 0; ch--, ebp += 4) {
      const nb = m.u32(ebp);
      const ax = (nb - g.d(0xf40a8)) & 0xffff; // DIV DL divides AX
      const q = Math.floor(ax / 0x88);
      if (q > 0xff) return g.divideError(0x946f0, 'route graph neighbour outside the graph (DIV DL 0x88)');
      const k = g.d(0x1f23e4);
      m.w8((esi + k + 0xa) >>> 0, q);
      const sq = (v) => { const a = (v << 16) >> 16; return Math.imul(a, a) >>> 0; }; // IMUL AX -> DX:AX
      const dx = ((m.u16(esi + 8) & 0x7f) - (m.u16(nb + 8) & 0x7f)) >> 1;
      const dy = ((m.u16(esi + 8) >>> 7) - (m.u16(nb + 8) >>> 7)) >> 1;
      let ebx = (sq(dx) + sq(dy)) >>> 0;
      if (!((ebx | 0) < 0x400)) ebx = 0x3ff;
      m.w8((esi + k + 0x19) >>> 0, m.u8((ebx + g.d(0xf4028)) >>> 0));
      g.setd(0x1f23e4, k + 1);
    }
    m.w8((esi + g.d(0x1f23e4) + 0xa) >>> 0, 0xff);
  }
}

// FUN_0009463d: relax the paths through first hop DL from node [0x1f23dc] at distance
// [0x1f23e0]. Depth-first with the CPU stack as the work list (12 bytes per entry; the
// entry ESP is kept in 0x1f23fc), written to the same stack memory as the original.
function routeSearch(g, dl, esp) {
  const m = g.m;
  g.setd(0x1f23fc, esp);
  g.setb(0x1f21bb, dl);
  let sp = esp;
  const push = (v) => { sp = (sp - 4) >>> 0; m.w32(sp, v); };
  const pop = () => { const v = m.u32(sp); sp = (sp + 4) >>> 0; return v; };
  push(g.d(0x1f23dc));
  push(g.d(0x1f23e0));
  push(dl);
  let ecx = 2;
  for (;;) {
    ecx = (ecx - 1) >>> 0;
    if (ecx === 0) break;
    const edx = pop();
    const ebp = pop();
    const esi = pop();
    if (ebp > m.u32(ROUTE_DIST + edx * 4)) continue;
    for (let edi = 0; ; edi++) {
      const nb = m.u8((esi + edi + 0xa) >>> 0);
      if (nb === 0xff) break;
      const ebx = (m.u8((esi + edi + 0x19) >>> 0) + ebp) >>> 0;
      if (ebx >= m.u32(ROUTE_DIST + nb * 4)) continue;
      m.w32(ROUTE_DIST + nb * 4, ebx);
      m.w8(ROUTE_FIRST + nb, g.b(0x1f21bb));
      push(routeNode(g, nb));
      push(ebx);
      push(nb);
      ecx++;
    }
  }
  // MOV ESP,[0x1f23fc]
}

// FUN_000944dd: next hop from node AL to node AH (returned in AL). The first call of a row
// runs one search per neighbour of AL; [0x1f21ba] = 1 then lets the other targets of the row
// read the first-hop table (FUN_000944ce). Equal or unused nodes return the stale low byte
// of [0x1f23f4].
function routeHop(g, al, ah, esp) {
  const m = g.m;
  if (al === ah) return g.b(0x1f23f4);
  g.setb(0x1f21b8, al);
  g.setb(0x1f21b9, ah);
  const esi = routeNode(g, al);
  const edi = routeNode(g, ah);
  if (m.u16(esi) === 0 || m.u16(edi) === 0) return g.b(0x1f23f4);
  if (g.b(0x1f21ba) !== 0) return m.u8(ROUTE_FIRST + g.b(0x1f21b9)); // FUN_000944ce
  g.setd(0x1f23e8, esi);
  g.setd(0x1f23ec, edi);
  m.fill(ROUTE_DIST, 0x60 * 4, 0xff); // FUN_0009449e
  m.fill(ROUTE_FIRST, 0x60, 0xff); // FUN_000944b6
  m.w32(ROUTE_DIST + g.b(0x1f21b8) * 4, 0);
  m.w32(ROUTE_DIST + g.b(0x1f21b9) * 4, 0xffffff);
  g.setd(0x1f23f0, 0xffffffff);
  g.setd(0x1f23f4, 0xffffffff);
  g.setd(0x1f23f8, 0);
  for (;;) {
    let p = (g.d(0x1f23e8) + g.d(0x1f23f8)) >>> 0;
    if (m.u8(p + 0xa) === 0xff) {
      g.setb(0x1f21ba, 1);
      return g.b(0x1f23f4);
    }
    const dl = m.u8(p + 0xa);
    const node = routeNode(g, dl);
    g.setd(0x1f23dc, node);
    const ebx = m.u8(p + 0x19);
    g.setd(0x1f23e0, ebx);
    m.w32(ROUTE_DIST + dl * 4, ebx);
    m.w8(ROUTE_FIRST + dl, dl);
    if (node === g.d(0x1f23ec)) {
      g.setb(0x1f23f4, g.b(0x1f21b9));
      return g.b(0x1f23f4);
    }
    routeSearch(g, dl, esp);
    p = (g.d(0x1f23e8) + g.d(0x1f23f8)) >>> 0;
    const eax = m.u8(p + 0xa);
    const d = m.u32(ROUTE_DIST + g.b(0x1f21b9) * 4);
    if (d === 0xffffffff) return g.b(0x1f23f4);
    if (d < g.d(0x1f23f0)) {
      g.setd(0x1f23f0, d);
      g.setd(0x1f23f4, eax);
    }
    g.setd(0x1f23f8, g.d(0x1f23f8) + 1);
  }
}

export function multiFrameRouter(g) {
  const s = g.b(0x1f21bc);
  if (s < 1) return;
  const m = g.m;
  const size = 0xcc4 * 4;
  // ESP at the entry of a main-loop subsystem is [0xf4034] - 4 (CALL from the loop body);
  // FUN_0009463d runs 0x18 bytes lower (PUSH [0xf40a8], PUSH ECX/EDX/ESI, two CALLs)
  const esp = (g.d(0xf4034) - 4 - 0x18) >>> 0;
  if (s === 1) {
    g.setb(0x1f21bc, 2);
    g.setd(0x1f2400, 0);
    g.setd(0x1f2404, g.d(0x1f2408));
    m.copy(g.d(0x1f2408), g.d(0xf40a8), size);
    const saved = g.d(0xf40a8);
    g.setd(0xf40a8, g.d(0x1f2408));
    routeClearHops(g);
    routeLinks(g);
    g.setb(0x1f21ba, 0);
    g.setd(0xf40a8, saved);
    return;
  }
  const saved = g.d(0xf40a8);
  g.setd(0xf40a8, g.d(0x1f2408));
  const ecx = g.d(0x1f2400);
  if (ecx === 0x60) {
    g.setd(0xf40a8, saved);
    m.copy(g.d(0xf40a8), g.d(0x1f2408), size);
    g.setb(0x1f21bc, 0);
    g.setb(0x1f21bd, 1);
    return;
  }
  const esi = g.d(0x1f2404);
  g.setb(0x1f21ba, 0);
  for (let dl = 0; dl < 0x60; dl++) {
    m.w8((esi + dl + 0x28) >>> 0, routeHop(g, ecx & 0xff, dl, esp));
  }
  g.setd(0x1f2404, g.d(0x1f2404) + 0x88);
  g.setd(0x1f2400, g.d(0x1f2400) + 1);
  g.setd(0xf40a8, saved);
}

// 0x69ae2 (RET) is registered in draw.js (RET_STUB)
register(0x12e2f, drawForts);
register(0x12cc2, drawFortOverlays);
register(0x13614, vehicleChecks);
register(0x42bbf, overlayAnimations);
register(0x4366e, panelMessages);
register(0x82629, flyFade);
register(0x17d93, showRecorderStatus);
register(0x95d54, doReplay);
register(0x943b0, multiFrameRouter);
