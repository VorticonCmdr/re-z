// Small main-loop steps: fort sprites/overlays, vehicle check, overlay animation, palette
// fade, recorder/replay idle paths, frame router (static addresses in comments).
import { S } from '../memory.js';
import { register } from '../pass.js';
import { Playfield, MemorySprites } from '../../render/playfield.js';
import { Framebuffer } from '../../render/framebuffer.js';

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
  if (g.d(0xf42ec) - CODE !== 0x3cf5a) g.unsupported(0x12fa8, `sprite draw entry [0xf42ec] = 0x${g.d(0xf42ec).toString(16)}`);
  const pf = new Playfield(g.m, new MemorySprites(g), { strict: g.strict });
  pf.g = g;
  pf.initState();
  pf.drawForts(new Framebuffer());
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

export function vehicleChecks(g) {
  vehicleList(g);
  if (g.b(0xff358) !== 0) g.unsupported(0x13628, 'vehicle proximity loop (FUN_0001375f, 0x28cce, 0x1368f)');
}

// ---- FUN_00042bbf: overlay animations (two 6-dword records 0x1d6271 / 0x1d6289)
// FUN_00042cb7: one record; idle when its position (0x1d6271/0x1d6275) is zero
function overlayAnim(g) {
  if ((g.d(0x1d6271) | g.d(0x1d6275)) === 0) return;
  g.unsupported(0x42cc5, 'overlay animation step (sprite list, 0x42e77, RNG)');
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

// ---- multi_frame_router 0x943b0: idle while [0x1f21bc] = 0
export function multiFrameRouter(g) {
  const s = g.b(0x1f21bc);
  if (s < 1) return;
  if (s === 1) g.unsupported(0x943bf, 'multi-frame router start (FUN_00094878, FUN_000946b7)');
  else g.unsupported(0x94419, 'multi-frame router step (FUN_000944dd)');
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
