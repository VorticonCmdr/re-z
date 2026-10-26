// Main-loop drawing subsystems: their memory/state effects (static addresses in comments).
// Pixels are produced by src/render/playfield.js from the game state; here each routine
// reproduces every write the original makes outside the frame buffer: counters, scratch
// globals, the sprite list, the drawing globals of the sprite core (remap, clip, SVGA bank,
// the code-object locals of FUN_0003cf5a), through Playfield + commitDrawState() like
// do_sprite_list (src/game/subsys/unitsprites.js).
import { S } from '../memory.js';
import { register } from '../pass.js';
import { randAlt, rand } from '../core.js';
import { randAltEax } from './fxcommon.js';
import { spawnProduced } from '../spawn.js';
import { setOrderCursor, issueCommand } from './orders.js';
import { compMessage } from './speech.js';
import { gunFinished } from './gunplace.js';
import { orderHere } from './repairbay.js';
import { releaseSlots, freeShwing } from './kind24.js';
import { dropChains } from './movement.js';
import { stampTerrain } from '../screen-panel.js';
import { loadSprite } from '../sprites.js';
import { fn96c38 } from '../territory.js';
import { smoke } from './fort.js';
import { nearView, playSample, panToScreenX } from './sound.js';
import { blastObject, explosion, objectDamage } from './blast.js';
import { buildingAt } from './unitsprites.js';
import { Playfield, MemorySprites } from '../../render/playfield.js';
import { Framebuffer } from '../../render/framebuffer.js';
import { drawPage, svgaOf } from '../svga.js';
import { hline as hlinePixels, vline as vlinePixels } from '../../render/selection.js';
import { cover } from '../cover.js';

export const s16 = (v) => (v << 16) >> 16;
const s8 = (v) => (v << 24) >> 24;
const SCRATCH_FB = new Framebuffer(); // pixels are discarded

// Static targets of the video driver entries that are the sprite core (0x3cf5a and its
// thunks 0x3d415/0x3d41a/0x3d41f)
const SPRITE_CORE = new Set([0x3cf5a, 0x3d415, 0x3d41a, 0x3d41f]);
export const RET_STUB = 0x69ae2; // SVGA [0xf436c]/[0xf435c]/[0xf4368]: a bare RET

export const codeTarget = (g, ptr) => (g.d(ptr) - S(0x10000) + 0x10000) >>> 0;

// Negative controls only (tests/unit/segments.test.js): false skips commitDrawState
export const DRAW_CONTROL = { commit: true };

// Drawing context: a Playfield seeded from memory whose draw state is written back by
// done() (commitDrawState). Every blit goes through the driver pointer the original calls.
// Screen drawing: routines that draw straight onto the draw page during a pass or a dialog
// frame (the building panel, the dialog boxes), whose pixels the loop-head renderer cannot
// reproduce, pass { screen: true }; their blits then go to the host's screen target
// (g.env.video.screen(): a 640x400 layer over the frame drawn this pass, or the dialog's draw
// page; src/host/session.js), else they are discarded like all other in-pass blits.
export function screenTarget(g) {
  if (svgaOf(g)) return drawPage(g); // the SVGA model: the draw page itself
  const v = g.env && g.env.video;
  return (v && v.screen && v.screen()) || SCRATCH_FB;
}

export class Draw {
  constructor(g, { screen = false } = {}) {
    this.g = g;
    this.fb = screen ? screenTarget(g) : drawPage(g); // discarded without the SVGA model
    const pf = new Playfield(g.m, new MemorySprites(g), { strict: g.strict });
    pf.g = g;
    pf.loadSprite = (i) => loadSprite(g, i); // FUN_000438ed in the sprite core (0x3cf67)
    pf.initState();
    this.pf = pf;
  }
  // CALL [ptr] with AX, BX, CX
  sprite(ptr, ax, bx, cx) {
    if (this.g.b(0xff352) === 0) { // VGA mode: the driver's own entries (src/game/screen.js, vgadraw.js)
      if (this.log) this.log.push([0, ax & 0xffff, bx & 0xffff, cx & 0xffff]);
      this.g.vgaCallPtr(ptr, ax & 0xffff, bx & 0xffff, cx & 0xffff);
      return;
    }
    const t = codeTarget(this.g, ptr);
    if (!SPRITE_CORE.has(t)) {
      this.g.unsupported(ptr, `video driver entry -> 0x${t.toString(16)}`);
      return;
    }
    if (this.log) this.log.push([0, ax & 0xffff, bx & 0xffff, cx & 0xffff]);
    if (this.g.fxLog) this.g.fxLog.push([0, ax & 0xffff, bx & 0xffff, cx & 0xffff]);
    this.pf.blit(this.fb, ax & 0xffff, bx & 0xffff, cx & 0xffff);
  }
  // the line drawers [0xf432c] = 0x3d673 (horizontal) and [0xf4330] = 0x3d70d (vertical):
  // AX, BX, length CX, colour DL; state effect = the SVGA bank (row window table 0x131cd1,
  // row bank 0x131371 + the carry of offset + x; straddling rows 0x131551 switch on wrap)
  hline(ax, bx, cx, dl = null) {
    if (this.g.b(0xff352) === 0) { this.g.vgaCallPtr(0xf432c, ax & 0xffff, bx & 0xffff, cx & 0xffff, dl ?? 0); return; }
    this.lineTarget(0xf432c, 0x3d673);
    const g = this.g;
    if (dl !== null) hlinePixels(this.pf, drawPage(g), ax, bx, cx, dl);
    let eax = s16(ax & 0xffff);
    let ebx = s16(bx & 0xffff);
    let ecx = s16(cx & 0xffff);
    if (ecx === 0) return;
    if ((ebx >>> 0) >= g.d(0xf4108)) return;
    if (eax < 0) {
      ecx += eax;
      if (ecx <= 0) return;
      eax = 0;
    }
    const ebp = (eax + ecx - (g.d(0xf4104) | 0)) | 0;
    if (ebp >= 0) {
      ecx -= ebp;
      if (ecx <= 0) return;
    }
    let di = this.lineStart(eax, ebx);
    if (g.w(0x131551 + 2 * (ebx + (g.d(0x13134d) | 0))) === 0) return;
    for (let k = 0; k < ecx; k++) {
      di = (di + 1) & 0xffff;
      if (di === 0) this.pf.selectBank((this.pf.st.bank + 1) & 0xffff);
    }
  }
  vline(ax, bx, cx, dl = null) {
    if (this.g.b(0xff352) === 0) { this.g.vgaCallPtr(0xf4330, ax & 0xffff, bx & 0xffff, cx & 0xffff, dl ?? 0); return; }
    this.lineTarget(0xf4330, 0x3d70d);
    const g = this.g;
    if (dl !== null) vlinePixels(this.pf, drawPage(g), ax, bx, cx, dl);
    const eax = s16(ax & 0xffff);
    let ebx = s16(bx & 0xffff);
    let ecx = s16(cx & 0xffff);
    if (ecx === 0) return;
    if ((eax >>> 0) >= g.d(0xf4104)) return;
    if (ebx < 0) {
      ecx += ebx;
      if (ecx <= 0) return;
      ebx = 0;
    }
    const ebp = (ebx + ecx - (g.d(0xf4108) | 0)) | 0;
    if (ebp >= 0) {
      const c = (ecx - ebp) & 0xffff; // SUB CX,BP
      ecx = (ecx & ~0xffff) | c;
      if (s16(c) <= 0) return;
    }
    let di = this.lineStart(eax, ebx);
    for (let k = 0; k < ecx; k++) {
      di += 0x280;
      if (di > 0xffff) {
        di &= 0xffff;
        this.pf.selectBank((this.pf.st.bank + 1) & 0xffff);
      }
    }
  }
  lineTarget(ptr, want) {
    const t = codeTarget(this.g, ptr);
    if (t !== want) this.g.unsupported(ptr, `line drawer -> 0x${t.toString(16)}`);
  }
  // 0x3d6aa..0x3d6d0: window offset of the first pixel and its bank
  lineStart(eax, ebx) {
    const g = this.g;
    eax = (eax + g.d(0x131349)) | 0;
    ebx = (ebx + g.d(0x13134d)) | 0;
    const sum = (g.m.u32(S(0x131cd1) + ebx * 4) & 0xffff) + (eax & 0xffff);
    const carry = sum > 0xffff ? 1 : 0;
    this.pf.selectBank((g.b(0x131371 + ebx) + carry + g.d(0x131365)) & 0xffff);
    return sum & 0xffff;
  }
  // CALL [0xf4308] (= 0x466a8, rotated/zoomed sprite) with AX, BX, CX; angle [0xf4130] and
  // zoom [0xd052c] are taken from memory when the Draw is created (set them before)
  rotozoom(ax, bx, cx) {
    const t = codeTarget(this.g, 0xf4308);
    if (t !== 0x466a8) {
      this.g.unsupported(0xf4308, `rotozoom entry -> 0x${t.toString(16)}`);
      return;
    }
    this.rotozoomDirect(ax, bx, cx);
  }
  // CALL 0x466a8 itself
  rotozoomDirect(ax, bx, cx) {
    if (this.g.fxLog) this.g.fxLog.push([2, ax & 0xffff, bx & 0xffff, cx & 0xffff, this.pf.st.f4130, this.pf.st.d052c]);
    this.pf.rotozoom(this.fb, ax & 0xffff, bx & 0xffff, cx & 0xffff);
  }
  // CALL [0xf44dc + slot*4]
  colour(slot) {
    if (this.log) this.log.push([1, slot]);
    if (this.g.fxLog) this.g.fxLog.push([1, slot]);
    this.pf.setColour(slot);
    // VGA: the sprite core reads the remap table 0xd0008 from game memory, which the original's colour function has just written (SVGA draws
    // from the playfield state and commit at the end)
    if (this.g.b(0xff352) === 0) this.pf.commitDrawState();
  }
  done() {
    if (DRAW_CONTROL.commit) this.pf.commitDrawState();
  }
}

// The effect draws of a pass (do_pixel_fx .. play_shwing, after do_sprite_list) are recorded in
// g.fxLog (= g.fxDraws, opened by do_pixel_fx, closed after play_shwing) for the renderer
// (src/render/playfield.js drawFx): [0, ax, bx, cx] sprite, [1, slot] colour, [2, ax, bx, cx,
// angle, zoom] rotozoom, [3, x, y, colour] one pixel of the SVGA put-pixel FUN_0003d5d9.
export function fxPixel(g, x, y, dl) {
  if (g.fxLog) g.fxLog.push([3, (x << 16) >> 16, (y << 16) >> 16, dl & 0xff]);
}

// FUN_0005b998 / 0x5b988: text with the sprite font [0xf3e55] + char via [0xf42ec]; the
// advance per char from the byte table 0x138dc7. ESI = live address of the string.
export function text(d, ax, bx, esi, base = 0x214) {
  const g = d.g;
  g.setw(0xf3e55, base); // 0x5b988
  for (;;) {
    let dl = g.m.u8(esi++);
    if (dl & 0x80 || dl === 0) return;
    if (dl > 0x5a) dl -= 0x20;
    d.sprite(0xf42ec, ax, bx, (dl + g.w(0xf3e55)) & 0xffff);
    ax = (ax + g.b(0x138dc7 + dl)) & 0xffff;
  }
}

// FUN_00069c7e: CX decimal digits of EDX (unsigned) into 0xff397, NUL terminated
export function digits69c7e(g, edx, cx) {
  cx &= 0xffff;
  if (cx === 0) g.loopWrap(0x69ca7, 'LOOP with ECX = 0');
  let edi = S(0xff397) + cx;
  g.m.w8(edi--, 0);
  let v = edx >>> 0;
  for (let n = cx; n > 0; n--) {
    g.m.w8(edi--, 0x30 + (v % 10));
    v = Math.floor(v / 10);
  }
}

// FUN_00069cfe: CX digits of DX (16-bit DIV) into 0xff397
export function digits69cfe(g, dx, cx) {
  cx &= 0xffff;
  if (cx === 0) g.loopWrap(0x69d23, 'LOOP with ECX = 0');
  let edi = S(0xff397) + cx;
  g.m.w8(edi--, 0);
  let v = dx & 0xffff;
  for (let n = cx; n > 0; n--) {
    g.m.w8(edi--, 0x30 + (v % 10));
    v = Math.floor(v / 10);
  }
}

// FUN_00069d5a: signed, CX characters (a '-' takes one) into 0xff397; flag 0x1ef16e
export function digits69d5a(g, edx, cx) {
  cx &= 0xffff;
  let edi = S(0xff397) + cx;
  let v = edx >>> 0;
  g.setb(0x1ef16e, 0);
  if (edx & 0x80000000) {
    v = (-edx) >>> 0;
    cx = (cx - 1) >>> 0;
    g.setb(0x1ef16e, 1);
  }
  g.m.w8(edi--, 0);
  if (cx === 0) g.loopWrap(0x69d93, 'LOOP with ECX = 0');
  for (let n = cx; n > 0; n--) {
    g.m.w8(edi--, 0x30 + (v % 10));
    v = Math.floor(v / 10);
  }
  if (g.b(0x1ef16e) !== 0) g.m.w8(edi, 0x2d);
}

// FUN_00044211: text at (AX, BX); the character loop (0x44249) has no drawing left (it only walks the string,
// [static]): the SVGA path ([0xf436c] = RET) stores the position, the VGA path also runs FUN_00081513
export function text44211(g, ax, bx) {
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  if (g.b(0xff352) === 0) { g.vgaCallPtr(0xf436c); return; } // VGA: FUN_00081513 (GC write mode 0, no set/reset, no rotation, all bits)
  if (codeTarget(g, 0xf436c) !== RET_STUB) g.unsupported(0x4421f, 'VGA text [0xf436c]');
}

// ---------------------------------------------------------------------------------------

// FUN_0006730a radar_scroll: glide the view a quarter of the way to the radar target
// (0xf3ce3/0xf3ce5, -1 = none) per pass; FUN_00067625/00067641 move and clamp
export function radarScroll(g) {
  if (g.w(0xf3ce3) === 0xffff) return;
  // PUSH ECX / POP EAX around the call restores 0xfe97d and 0xd6876 unchanged
  let cx = g.w(0xf3ce7);
  let dx = g.w(0xf3ce9);
  const ax = s16((g.w(0xf3ce3) - cx) & 0xffff) >> 2;
  const bx = s16((g.w(0xf3ce5) - dx) & 0xffff) >> 2;
  cx = (cx + ax) & 0xffff;
  dx = (dx + bx) & 0xffff;
  if (cx & 0x8000) cx = 0;
  if (dx & 0x8000) dx = 0;
  let si = (g.w(0xf3d17) - g.w(0xf4104)) & 0xffff;
  if (s16(cx) > s16(si)) cx = si;
  si = (g.w(0xf3d19) - g.w(0xf4108)) & 0xffff;
  if (s16(dx) > s16(si)) dx = si;
  g.setw(0xf3ce7, cx);
  g.setw(0xf3ce9, dx);
  if (g.w(0xf3d3f) === 0) {
    cx &= 0xfffc;
    dx &= 0xfffc;
  }
  g.setw(0xf3f60, cx);
  g.setw(0xf3f64, dx);
  if (cx === g.w(0xf3ce3) && dx === g.w(0xf3ce5)) g.setw(0xf3ce3, 0xffff);
}

// FUN_00067a5c scroll_screen: keyboard/edge scroll speed (0xf3db3/0xf3db5, through the
// acceleration table 0x13970f or the per-setting table [0x139738 + [0x140f1d]*4]), decay of
// the speed, or (0xfe984 = 0/2 with a followed unit 0xf3de9) a new radar target
export function scrollScreen(g) {
  const m = g.m;
  const mode = g.b(0xfe984);
  if ((mode === 2 || mode === 0) && g.w(0xf3de9) !== 0) {
    followUnit(g);
    return;
  }
  if (g.w(0xf3ce3) !== 0xffff) return;
  const bx = (g.w(0xf3d17) - g.w(0xf4104)) & 0xffff;
  let ecx = s16(g.w(0xf3db3));
  let edx = s16(g.w(0xf3db5));
  if (g.b(0x1dc99e) === 0) {
    ecx = m.s8((S(0x13970f) + ecx) >>> 0);
    edx = m.s8((S(0x13970f) + edx) >>> 0);
  } else {
    const t = m.u32(S(0x139738) + g.b(0x140f1d) * 4);
    ecx = m.s8((t + ecx) >>> 0);
    edx = m.s8((t + edx) >>> 0);
  }
  if ((ecx & 0xffff) !== 0) {
    let ax = (g.w(0xf3f60) + ecx) & 0xffff;
    if (ax & 0x8000) ax = 0;
    if (s16(ax) > s16(bx)) ax = bx;
    g.setw(0xf3f60, ax);
  }
  if ((edx & 0xffff) !== 0) {
    let ax = (g.w(0xf3f64) + edx) & 0xffff;
    if (ax & 0x8000) ax = 0;
    const bp = (g.w(0xf3d19) - g.w(0xf4108)) & 0xffff;
    if (s16(ax) > s16(bp)) ax = bp;
    g.setw(0xf3f64, ax);
  }
  let cx = g.w(0xf3db3);
  let dx = g.w(0xf3db5);
  if (g.b(0xfe919) === 0 && cx !== 0) {
    cx = (s16(cx) >> 1) & 0xffff;
    if (g.b(0x1dc99e) !== 0) cx = (s16(cx) >> 1) & 0xffff;
    if (cx === 0xffff) cx = 0;
  }
  g.setw(0xf3db3, cx);
  if (g.b(0xfe91a) === 0 && dx !== 0) {
    dx = (s16(dx) >> 1) & 0xffff;
    if (g.b(0x1dc99e) !== 0) dx = (s16(dx) >> 1) & 0xffff;
    if (dx === 0xffff) dx = 0;
  }
  g.setw(0xf3db5, dx);
}

// 0x67ba4: keep the followed unit [0xf3de9]-1 in view
function followUnit(g) {
  const m = g.m;
  if (g.b(0xfe92c) !== 0) return;
  if (g.b(0xd6876) !== 0 && g.b(0xfe968) & 1) return;
  const ebp = S(0x162e54) + ((((g.w(0xf3de9) - 1) & 0xffff) * 0xb8) & 0xffff); // MUL BX: AX only
  let ax = (m.u16(ebp + 0x2c) - 0x88) & 0xffff;
  let bx = (m.u16(ebp + 0x2e) - 0x54) & 0xffff;
  if (g.b(0xff352) !== 0) {
    ax = (ax - 0xa0) & 0xffff;
    bx = (bx - 0x64) & 0xffff;
  }
  let cx = ax;
  let dx = bx;
  ax = s16((ax - g.w(0xf3f60)) & 0xffff);
  bx = s16((bx - g.w(0xf3f64)) & 0xffff);
  let set = false;
  if (g.w(0xf3f60) !== 0 && ax < -0x20) set = true;
  else if (((g.w(0xf3d17) - 0x120) & 0xffff) !== g.w(0xf3f60) && ax > 0x20) set = true;
  else if (g.w(0xf3f64) !== 0 && bx < -0x20) set = true;
  else if (((g.w(0xf3d19) - 0xb8) & 0xffff) === g.w(0xf3f64)) return;
  else if (bx > 0x20) set = true;
  if (!set) return;
  if (cx & 0x8000) cx = 0;
  if (dx & 0x8000) dx = 0;
  g.setw(0xf3ce3, cx);
  g.setw(0xf3ce5, dx);
  g.setw(0xf3ce7, g.w(0xf3f60));
  g.setw(0xf3ce9, g.w(0xf3f64));
}

// FUN_00069bf5 print_syncs: PUSH/POP of [0xf4104] around an empty test - no state effect
export function printSyncs() {}

// FUN_0001b063 show_speed: with 0xff378 formats [0x107e46] as 2 digits into 0xff397
// (FUN_00069c7e; nothing is drawn)
export function showSpeed(g) {
  if (g.b(0xff378) === 0) return;
  digits69c7e(g, g.d(0x107e46), 2);
}

// FUN_0004d580 print_conf_cursor: sprite [0x13527c] at ([0x135274], [0x135278])
export function printConfCursor(g) {
  const ecx = g.d(0x13527c);
  if (ecx === 0xffffffff) return;
  const d = new Draw(g);
  d.sprite(0xf42ec, g.d(0x135274), g.d(0x135278), ecx);
  d.done();
}

// FUN_0006a3ee display_sprmem: sprite-memory debug bars (planar VGA, port 0x3c4)
export function displaySprmem(g) {
  if (g.b(0xff30f) === 0) return;
  g.unsupported(0x6a3fb, 'display_sprmem debug bars');
}


// FUN_0002b472 draw_markers (+ 0x2b4b9): 0x1000 records of 6 bytes at 0xff70c; flag
// 0x138db6 = 1 while drawing; visible animated markers advance their counter (+5: INC,
// AND 15, 0 -> 1) after the draw
export function drawMarkers(g) {
  const m = g.m;
  g.setb(0x138db6, 1);
  const d = new Draw(g);
  for (const [a, x, y] of d.pf.visibleMarkers()) {
    const anim = m.u8(a + 5);
    if (anim === 0) {
      d.sprite(0xf42fc, x, y, 0x9d0 + m.u8(a + 4));
      continue;
    }
    d.sprite(0xf42ec, x, (y + ((anim & 8) >> 3)) & 0xffff, 0x9d5 + m.u8(a + 4));
    const v = (m.u8(a + 5) + 1) & 0xf;
    m.w8(a + 5, v === 0 ? 1 : v);
  }
  d.done();
  g.setb(0x138db6, 0);
}

// FUN_0003efca draw_building_shad (+ 0x3f035): types 1/4 draw 0x609/0x608 at (x+0x40, y)
export function drawBuildingShad(g) {
  const m = g.m;
  const d = new Draw(g);
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    const t = m.u8(a + 4);
    if (t === 0xff) continue;
    if (t !== 1 && t !== 4) continue;
    const cx = t === 1 ? 0x609 : 0x608;
    const ax = s16((m.u16(a) + 0x40 - g.w(0xf3f60)) & 0xffff);
    if (ax < -0x10) continue;
    const bx = s16((m.u16(a + 2) - g.w(0xf3f64)) & 0xffff);
    if (ax < -0x20) continue;
    if (ax >= s16(g.w(0xf4104))) continue;
    if (bx >= s16(g.w(0xf4108))) continue;
    d.sprite(0xf42ec, ax, bx, cx);
  }
  d.done();
}

// FUN_000495ea draw_squashed_robots: 50 records of 6 bytes at 0x17a8b4 (+0 x, 0 = free,
// negative = mirrored; +2 y; +4 colour slot); scratch 0xf3e93/0xf3e95
export function drawSquashedRobots(g) {
  const m = g.m;
  const d = new Draw(g);
  for (let i = 0; i < 0x32; i++) {
    const a = S(0x17a8b4) + i * 6;
    if (m.u16(a) === 0) continue;
    d.colour(m.u8(a + 4));
    let ax = m.u16(a);
    let bx = m.u16(a + 2);
    g.setw(0xf3e93, ax);
    let cx = g.w(0x133084);
    if (ax & 0x8000) {
      ax = (-ax) & 0xffff;
      cx = (cx + 1) & 0xffff;
    }
    ax = (ax - g.w(0xf3f60)) & 0xffff;
    if (s16(ax) < -0x10 || s16(ax) > s16(g.w(0xf4104))) continue;
    bx = (bx - g.w(0xf3f64)) & 0xffff;
    if (s16(bx) < -0x10 || s16(bx) > s16(g.w(0xf4108))) continue;
    g.setw(0xf3e93, ax);
    g.setw(0xf3e95, bx);
    d.sprite(0xf42f0, ax, bx, cx);
    d.sprite(0xf42f0, g.w(0xf3e93), g.w(0xf3e95), ax & 0x8000 ? 0x13e : 0x13d);
  }
  d.done();
}

// FUN_000274a6 print_made_guns_list: icons for the player's buildings with +0x4b != 0xff;
// the hotspot table 0x1e5108 (0x1a4 dwords, -1 = end) gets [x, y, building] per icon
export function printMadeGunsList(g) {
  const m = g.m;
  if (g.b(0x10d43d + g.b(0xfe91d)) === 0) return;
  m.fill(S(0x1e5108), 0x1a4 * 4, 0xff); // 0x276af
  g.setd(0x1e5104, 8);
  g.setd(0x1e5100, 8);
  g.setd(0x1156aa, 8);
  g.setd(0x1156ae, 8);
  g.setd(0x1156b2, 0xc8);
  if (g.b(0xff352) !== 0) g.setd(0x1156b2, g.d(0xf412c));
  g.setd(0x1156b2, (g.d(0x1156b2) - 0x20) >>> 0);
  let edi = S(0x1e5108);
  const d = new Draw(g);
  for (let i = 0; i < 0x23; i++) {
    const ebp = S(0x17c0d8) + i * 0x50;
    if (m.u8(ebp + 4) === 0xff) continue;
    g.setw(0xf3e93, 0);
    if ((m.u8(m.u32(ebp + 0x1e) + 8) & 3) !== g.b(0xfe91d)) continue;
    if (m.u8(ebp + 0x4b) === 0xff) continue;
    // 0x27603
    m.w32(edi, g.d(0x1e5104));
    m.w32(edi + 4, g.d(0x1e5100));
    m.w32(edi + 8, ebp);
    edi += 0xc;
    d.sprite(0xf42ec, g.d(0x1e5104), g.d(0x1e5100), 0x12d7);
    g.setd(0x1e5104, (g.d(0x1e5104) + 0x10) >>> 0);
    if (m.u8(ebp + 0x4c) !== 0xff) {
      g.setw(0xf3e93, g.w(0xf3e93) + 1);
      if (m.u8(ebp + 0x4d) !== 0xff) {
        g.setw(0xf3e93, g.w(0xf3e93) + 1);
        if (m.u8(ebp + 0x4e) !== 0xff) g.setw(0xf3e93, g.w(0xf3e93) + 1);
      }
    }
    if (g.w(0xf3e93) !== 0) { // 0x275b7
      d.sprite(0xf42ec, g.d(0x1e5104) + 2, g.d(0x1e5100) + 3, 0x12aa);
      d.sprite(0xf42ec, g.d(0x1e5104) + 9, g.d(0x1e5100) + 3, (g.w(0xf3e93) + 0x1283) & 0xffff);
    }
    g.setd(0x1e5100, (g.d(0x1e5100) + 0x10) >>> 0);
    if (!((g.d(0x1e5100) | 0) < (g.d(0x1156b2) | 0))) {
      g.setd(0x1e5100, g.d(0x1156ae));
      g.setd(0x1156aa, (g.d(0x1156aa) + 0x20) >>> 0);
    }
    g.setd(0x1e5104, g.d(0x1156aa));
  }
  d.done();
}

// FUN_00027333 print_hardware_manufactured: the "hardware manufactured" banner while the
// countdown 0x11eab8 runs (blinking above 0xaa); highlighted (+8) under the pointer
export function printHardwareManufactured(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x11eab8) === 0) return;
  if (g.b(0x11d63a) !== 0) return;
  if (g.b(0x10d43d + g.b(0xfe91d)) === 0) return;
  g.setd(0x11eab8, (g.d(0x11eab8) - 1) >>> 0);
  let ebp = 0;
  if ((g.d(0x11eab8) | 0) >= 0xaa && g.w(0xf3d07) & 2) return;
  if (g.b(0xff352) !== 0) {
    g.setw(0x11ed8b, 0xf6); g.setw(0x11ed8d, 0x172); g.setw(0x11ed8f, 8); g.setw(0x11ed91, 0x16);
  } else {
    g.setw(0x11ed8b, 0x56); g.setw(0x11ed8d, 0xd6); g.setw(0x11ed8f, 8); g.setw(0x11ed91, 0x16);
  }
  let ax = g.w(0xf3cdb);
  let bx = g.w(0xf3cdd);
  if (g.b(0xfe97b) !== 0) {
    ax = g.w(0xf3d51);
    bx = g.w(0xf3d53);
  }
  if (!(s16(ax) < s16(g.w(0x11ed8b)) || s16(ax) > s16(g.w(0x11ed8d)) ||
    s16(bx) < s16(g.w(0x11ed8f)) || s16(bx) > s16(g.w(0x11ed91)))) ebp = 8;
  const esi = g.d(0x11eabc);
  let cx = 0x12cb;
  if (esi === S(0x11edaa)) cx = 0x12c7;
  else if (esi === S(0x11edae)) cx = 0x12c9;
  else if (esi === S(0x11edb7)) cx = 0x12cd;
  cx += ebp;
  const x = g.w(0x11ed8b);
  const y = g.w(0x11ed8f);
  const d = new Draw(g, { screen: true }); // straight onto the page (the host's screen layer)
  d.colour(g.b(0xfe950 + g.b(0xfe91d)));
  d.sprite(0xf42ec, x, y, cx);
  d.sprite(0xf42ec, x + 0x78, y, cx + 1);
  d.done();
}

// FUN_0003c257 do_scr (SVGA, [0xf4314]): the terrain. State effects: the row-drawer
// pointers 0x132455/59/5d/61 (four variants by scroll x & 0xc), the tile pointer scratch
// 0x131361 (left by the last row drawer), and the SVGA bank: [0x131365] selected first,
// then +1 at every 64 KB carry inside a straddling pixel row (table 0x131911 by screen row;
// the straddle drawers check the carry after each tile's last dword, e.g. 0x3c019).
// The four variants have the same state effects: each straddle drawer checks the carry
// after the dword ending at tile boundary 16k (k = 1..[0x131359]) whatever the x phase
// (0x3c019, 0x3c088/0x3c0bd, 0x3c12a/0x3c15f, 0x3c1cc/0x3c201); only they switch banks; the
// second/third drawer of each variant writes 0x131361 like 0x3b5c3/0x3b618. [static; reg:
// offset 0 (p200), offset 4 (select_move pass 205)]
const SCR_VARIANTS = [
  [0x3b51c, 0x3b5c3, 0x3b618, 0x3bfe5],
  [0x3b676, 0x3b83c, 0x3b8e7, 0x3c038],
  [0x3b99b, 0x3bb61, 0x3bc0c, 0x3c0da],
  [0x3bcc0, 0x3be86, 0x3bf31, 0x3c17c],
];
export function doScr(g) {
  const m = g.m;
  const d = new Draw(g);
  const pf = d.pf;
  if (svgaOf(g)) pf.drawTerrain(drawPage(g)); // the pixels (src/render/playfield.js)
  pf.selectBank(g.d(0x131365)); // CALL 0x37bb1 with EAX = [0x131365]
  const variant = (g.w(0xf3f60) & 0xf) >> 2;
  const ptrs = SCR_VARIANTS[variant];
  for (let i = 0; i < 4; i++) g.setd(0x132455 + 4 * i, S(ptrs[i]));
  const tiles = g.d(0xf4188);
  const cols = g.d(0x131359);
  let last = null; // value of 0x131361
  const full = () => { last = tiles; }; // 0x3b51c
  const top = () => { last = tiles; }; // 0x3b5c3 (EAX rows from tile line 0)
  const bottom = (n) => { last = ((((0x10 - n) << 4) >>> 0) + tiles) >>> 0; }; // 0x3b618
  const straddle = (n, row) => { // 0x3bfe5: tile line n at screen row `row`
    last = (((n << 4) >>> 0) + tiles) >>> 0;
    const l0 = row * 0x280; // origin 0x131349/0x13134d = 0 (Playfield.initState)
    for (let t = 1; t <= cols; t++) {
      if (((l0 + 16 * t) & 0xffff) === 0) pf.selectBank((pf.st.bank + 1) & 0xffff);
    }
  };
  let y = g.d(0x13134d) | 0; // [EBP-4]
  let left = g.d(0x131355) >>> 0; // [EBP-8]
  if ((g.w(0xf3f64) & 0xf) === 0) {
    full();
    y += 0x10;
    left = (left - 0x10) >>> 0;
  } else {
    const n = (0x10 - g.w(0xf3f64)) & 0xf;
    y += n;
    left = (left - n) >>> 0;
    bottom(n);
  }
  while (left >= 0x10) {
    const n = m.s8((S(0x131911) + y) >>> 0);
    if (n < 0) {
      full();
    } else {
      if (n !== 0) top(n);
      straddle(n, y + n);
      if (0xf - n !== 0) bottom(0xf - n);
    }
    y += 0x10;
    left = (left - 0x10) >>> 0;
  }
  if (left !== 0) top(left);
  if (last !== null) g.setd(0x131361, last);
  d.done();
}


// FUN_0009c1c5: the CPU-player region (0x40 records of 0x1e bytes at 0x17de88) holding the
// tile (AX>>4, BX>>4); returns the record (or the end of the table) as ESI does
export function regionAt(g, ax, bx) {
  const m = g.m;
  ax = (ax & 0xffff) >> 4;
  bx = (bx & 0xffff) >> 4;
  let esi = S(0x17de88);
  for (let n = 0x40; n > 0; n--, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    if (ax < m.u16(esi)) continue;
    if (s16(ax) >= s16(m.u16(esi + 4))) continue;
    if (bx < m.u16(esi + 2)) continue;
    if (s16(bx) >= s16(m.u16(esi + 6))) continue;
    return esi;
  }
  return esi;
}

// FUN_0002a649 draw_bridges: 12 records of 0x1a bytes at 0xff3d4 (BRIDGEnn.DAT); the list of
// the player's region bridges 0x1e58bc (pointer [0x11f0c8], 0x2b209), the owner byte
// 0x115e59, the destruction timer +0x140 (-100 per pass), the construction sprite toggle
// 0x1c4c97, the timer digits (0x2a566, into 0xff397)
export function drawBridges(g) {
  const m = g.m;
  g.setd(0x11f0c8, S(0x1e58bc)); // 0x2b209
  m.fill(S(0x1e58bc), 0x30, 0xff);
  const d = new Draw(g);
  const vis = (ax, bx) => {
    const x = (ax - (g.d(0xf3f60) | 0)) | 0;
    if (x <= -0x40 || x >= (g.d(0xf4104) | 0)) return null;
    const y = (bx - (g.d(0xf3f64) | 0)) | 0;
    if (y <= -0x40 || y >= (g.d(0xf4108) | 0)) return null;
    return [x, y];
  };
  for (let i = 0; i < 12; i++) {
    const esi = S(0xff3d4) + i * 0x1a;
    if (m.u16(esi) === 0xffff) {
      bridgeDigits(g, esi);
      continue;
    }
    g.setb(0x115e59, m.u8(regionAt(g, m.u16(esi), m.u16(esi + 2)) + 8) & 3);
    const f = m.u8(esi + 0xf);
    if (f & 2) {
      const t = m.u32(esi + 0x140);
      if (!(f & 4) && f & 0x10 && t !== 0xffffffff && !(t & 0x80000000)) {
        const v = (t - 0x64) >>> 0;
        m.w32(esi + 0x140, v);
        if (v & 0x80000000) g.unsupported(0x2a6cb, 'bridge destruction timer ran out (0x2a881)');
      }
      if (g.b(0xfe91e) === 0 && (g.b(0x115e59) & 3) === 1 && m.u8(esi + 0xf) & 1) {
        const edi = g.d(0x11f0c8);
        m.w32(edi, esi);
        g.setd(0x11f0c8, edi + 4);
      }
      const vertical = m.u16(esi + 0xc) !== 0;
      let ax = m.u16(esi) + (vertical ? 0 : 0x10);
      let bx = m.u16(esi + 2) + (vertical ? 0x10 : 0);
      let cl = (m.u8(esi + 0xe) - 1) & 0xff;
      do {
        const p = vis(ax, bx);
        if (p) {
          const c = g.w(0x107dd8);
          if (m.u16(esi + 0xc) !== 0) d.sprite(0xf42ec, p[0], p[1], c);
          else d.sprite(0xf42f0, p[0], p[1], c + 1);
        }
        if (m.u8(esi + 0xc) !== 0) bx += 0x10;
        else ax += 0x10;
        cl = (cl - 1) & 0xff;
      } while (cl !== 0);
    } else {
      const half = m.u16(esi + 0xa) >> 1;
      if (m.u16(esi + 8) !== 0xffff && s16(m.u16(esi + 8)) <= s16(half)) {
        // 0x2a7b5 (count from 0x2a863)
        g.setw(0x1c4c97, 0);
        let ax = m.u16(esi) + 0x10;
        let bx = m.u16(esi + 2) + 0x10;
        let cl = ((m.u16(esi + (m.u16(esi + 0xc) === 0 ? 4 : 6)) >> 4) - 2) & 0xff;
        do {
          const p = vis(ax, bx);
          if (p) {
            const c = m.u16(esi + 0xc) === 0 ? g.w(0x1c4c95) : g.w(0x1c4c93);
            d.sprite(0xf42ec, p[0], p[1], (c + g.w(0x1c4c97)) & 0xffff);
          }
          g.setw(0x1c4c97, g.w(0x1c4c97) ^ 1);
          if (m.u8(esi + 0xc) !== 0) bx += 0x10;
          else ax += 0x10;
          cl = (cl - 1) & 0xff;
        } while (cl !== 0);
      }
    }
    bridgeDigits(g, esi);
  }
  d.done();
}

// FUN_0002a566: with 0x115e54 the bridge timer +0x140 as M:SS digits (formatted only)
function bridgeDigits(g, esi) {
  const m = g.m;
  if (g.b(0x115e54) === 0) return;
  const t = m.u32(esi + 0x140);
  if (t === 0xffffffff || t & 0x80000000) return;
  const secs = Math.floor(Math.floor(t / 0x64) / 0x11);
  const q = Math.floor(secs / 0x3c);
  const r = secs % 0x3c;
  const ax = s16((m.u16(esi) - g.w(0xf3f60)) & 0xffff);
  const bx = s16((m.u16(esi + 2) - g.w(0xf3f64)) & 0xffff);
  const inBox = (x, y) => x >= 0 && y >= 0 && x < 0x100 && y < 0xaa;
  if (inBox(ax, bx)) digits69c7e(g, q, 1);
  if (inBox(s16((ax + 0x18) & 0xffff), s16((bx + 8) & 0xffff))) digits69c7e(g, r & 0x7f, 2);
}


// ---- draw_buildings 0x3f0a3 ------------------------------------------------------------
// The building loop mixes drawing with the building simulation (repair timers, factory
// production, team bookkeeping). Translated: the preamble (0x56bb0, 0x41d3a, 0x4259d), the
// per-building bookkeeping of single-player passes, the handlers 0x40c02 (type 8), 0x413ca
// (type 2, fort factory) and 0x4106f (type 4, factory) on their production-running and idle
// paths and the first choice of an item (0x4145a / 0x411a9), the timer digits. Gated:
// production completion (0x41710 + 0x41aa6, next item), the computer player's later item
// choice (0x9c478 / 0x9c41e), the destroyed-building rebuild (0x25682, 0x3f715),
// multiplayer repair, active damage effects (0x82b15 records), 0x4106f in view, the debug bars.

// FUN_00056bb0: per team, units with a weapon record (0x1857a4, 0x48 bytes per unit) by kind
function countArmedUnits(g) {
  const m = g.m;
  for (const a of [0xfe934, 0xfe938, 0xfe93c, 0xfe940]) g.setd(a, 0);
  let esi = S(0x1857a4);
  for (let n = 0xf0; n > 0; n--, esi += 0x48) {
    if (m.u8(esi + 0x12) === 0) continue;
    if (m.u8(esi + 0x13) === 0xff) continue;
    const ebp = S(0x162e54) + ((m.u8(esi + 0x13) * 0xb8) & 0xffff);
    const team = m.u8(ebp + 0x31) & 3;
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    g.setb(0xfe934 + team, g.b(0xfe934 + team) + 1);
    const k = m.u8(ebp + 0x79);
    const edi = k === 1 ? 0xfe938 : k === 2 ? 0xfe93c : 0xfe940;
    g.setb(edi + team, g.b(edi + team) + 1);
  }
}

// FUN_00041d6b: production bonus of team AL = 100 * owned regions / regions, /4, +1
function regionShare(g, al) {
  const m = g.m;
  let esi = S(0x17de88);
  let bl = 0;
  let bh = 0;
  for (let n = 0x40; n > 0; n--, esi += 0x1e) {
    if (m.s16(esi) < 0) continue;
    bl = (bl + 1) & 0xff;
    if (al === m.u8(esi + 8)) bh = (bh + 1) & 0xff;
  }
  if (bl === 0) return g.divideError(0x41d94, 'DIV BL by zero');
  const q = Math.floor((100 * bh) / bl);
  if (q > 0xff) return g.divideError(0x41d94, 'DIV BL');
  return ((q >> 2) + 1) & 0xff;
}

// FUN_0004259d: reset the lists of the player's destroyed (0x1ebce8) and damaged (0x1ebd74)
// buildings
function resetBuildingLists(g) {
  g.setd(0x132890, S(0x1ebce8));
  g.setd(0x13288c, S(0x1ebd74));
  g.m.fill(S(0x1ebce8), 0x23 * 4, 0xff);
  g.m.fill(S(0x1ebd74), 0x23 * 4, 0xff);
}

// the repair/production rate (inline, e.g. 0x3f0e6..0x3f139): 100, or 100 + min(level - 25
// (12 in multiplayer), 75) for the team [0x115e5a] with level [0x115e55 + team] above it
function repairRate(g) {
  const team = g.b(0x115e5a);
  if (team === 4) return 0x64;
  const lv = g.b(0x115e55 + team);
  const lim = g.b(0xfe91e) !== 0 ? 0xc : 0x19;
  if (((lv << 24) >> 24) <= lim) return 0x64;
  let ebx = lv - lim;
  if (ebx >= 0x4b) ebx = 0x4b;
  return ebx + 0x64;
}

// FUN_00041c81 / FUN_00041ca9: production rate of building EBP
export function productionRate(g, ebp, site) {
  const m = g.m;
  const div = m.u16(ebp + 0x1a);
  if (div === 0) return g.divideError(0x41c8a, 'production rate: DIV by zero (hit points +0x1a)');
  const pct = Math.floor((100 * m.u16(ebp + 0x1c)) / div);
  if (pct > 0xffff) return g.divideError(0x41c8a, 'production rate: quotient above 16 bits');
  const cl = g.b(0x133001 + (m.u8(m.u32(ebp + 0x1e) + 8) & 3));
  const q = Math.floor(((pct & 0xff) * cl) / 100);
  if (q > 0xff) return g.divideError(0x41ca1, 'production rate: DIV BL');
  return q;
}

// FUN_000421ae + FUN_00027083: clock "M:SS" of ECX seconds at (AX, BX) + building - scroll;
// minutes/seconds kept in 0x13d78f/0x13d793, the string in 0x1a4208
function clockText(g, d, ebp, ax, bx, ecx) {
  const m = g.m;
  const v = ecx & 0xffff;
  const q = Math.floor(v / 60);
  if (q > 0xff) return g.divideError(0x421b5, 'clock minutes above 8 bits');
  g.setd(0x13d78f, q);
  g.setd(0x13d793, v % 60);
  ax = (ax + m.u16(ebp) - g.w(0xf3f60)) & 0xffff;
  bx = (bx + m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff;
  let edx = g.d(0x13d78f);
  if (edx >= 0xa) {
    edx = 9;
    g.setd(0x13d793, 0x3b);
  }
  digits69cfe(g, edx, 1);
  const s = S(0x1a4208);
  m.w8(s, g.b(0xff397));
  m.w8(s + 1, 0x3a);
  digits69cfe(g, g.d(0x13d793), 2);
  m.w16(s + 2, g.w(0xff397));
  m.w8(s + 4, 0);
  text(d, ax, bx, s);
}

// FUN_00040ba5: the production clock of building EBP at (AX, BX), "*:**" at rate 0
function productionClock(g, d, ebp, ax, bx) {
  const m = g.m;
  const rate = productionRate(g, ebp, 0x41c8a);
  if (rate !== 0) {
    // FUN_00042188
    const v = m.u32(ebp + 0x22);
    if (v & 0x80000000) return g.divideError(0x4219d, 'negative production counter (CDQ makes the DIV overflow)');
    if (g.drawn) (g.drawn.clock22 || (g.drawn.clock22 = {}))[ebp] = v; // for the host's renderer
    const secs = Math.floor(Math.floor(v / rate) / 0x11);
    clockText(g, d, ebp, ax, bx, secs);
    return;
  }
  ax = (ax + m.u16(ebp) - g.w(0xf3f60)) & 0xffff;
  bx = (bx + m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff;
  const s = S(0x1a4208);
  m.w8(s, 0x2a); m.w8(s + 1, 0x3a); m.w8(s + 2, 0x2a); m.w8(s + 3, 0x2a); m.w8(s + 4, 0);
  text(d, ax, bx, s);
}

// FUN_00082b15: the building's damage effects (EDI: 0x32 records of 0x12 bytes, 0xffff = end)
// for the damage AX (0xfffe = destroyed). +0 x, +2 y, +8 sprite, +0xa damage threshold
// (negative: also spawns, 0xfffe: only when destroyed), +0xc frame, +0xd frames, +0xe flags
// (1 loop, 2 active, 4 finished), +0xf/+0x10 frame delay. Active records go to the sprite
// list (current record in 0xf40c0); sprite 0x6f6 draws a secondary random number per pass.
let curBuilding = 0; // EBP of the building handler running (the callers' EBP at FUN_00082b15)
function buildingEffects(g, edi, ax) {
  const m = g.m;
  g.setw(0x13c952, ax);
  for (let cx = 0x32; cx !== 0; cx = (cx - 1) & 0xffff, edi += 0x12) {
    if (m.u16(edi) === 0xffff) return;
    ax = g.w(0x13c952);
    if (m.u8(edi + 0xe) & 4) continue;
    if (m.u8(edi + 0xe) & 2) {
      let x = m.u16(edi);
      let y = m.u16(edi + 2);
      const spr = (m.u16(edi + 8) + m.u8(edi + 0xc)) & 0xffff;
      g.setd(0xf40c0, edi);
      x = (x - g.w(0xf3f60)) & 0xffff;
      y = (y - g.w(0xf3f64)) & 0xffff;
      if (!(s16(x) < -0x20 || s16(x) >= s16(g.w(0xf4104)) || s16(y) <= -0x20 || s16(y) >= s16(g.w(0xf4108)))) {
        if (g.b(0x1c4c6c) !== 0 || (g.d(0xf4010) | 0) >= S(0xf55f8) || !((g.d(0xf401c) | 0) < S(0xf68ba))) {
          g.setb(0x1c4c6c, 1);
        } else {
          const p = g.d(0xf4010);
          m.w16(p, x);
          m.w16(p + 2, y);
          m.w16(p + 4, spr);
          m.w16(p + 6, 0);
          g.setd(0xf4010, p + 8);
        }
      }
      if (spr === 0x6f6 && (randAlt(g) & 0x1f) === 0) { // 0x82be1: smoke at the record's position + (5, 0)
        const rec = g.d(0xf40c0);
        smoke(g, (m.u16(rec) + 5) & 0xffff, m.u16(rec + 2));
      }
      m.w8(edi + 0xf, m.u8(edi + 0xf) - 1);
      if (m.u8(edi + 0xf) !== 0) continue;
      m.w8(edi + 0xf, m.u8(edi + 0x10));
      m.w8(edi + 0xc, m.u8(edi + 0xc) + 1);
      if (m.u8(edi + 0xd) !== m.u8(edi + 0xc)) continue;
      if (m.u8(edi + 0xe) & 1) m.w8(edi + 0xc, 0);
      else m.w8(edi + 0xe, m.u8(edi + 0xe) | 4);
      continue;
    }
    let bx = m.u16(edi + 0xa);
    let c = cx;
    if (bx === 0xfffe) {
      if (g.w(0x13c952) !== 0xfffe) continue;
      c = 0;
    }
    if (bx & 0x8000) {
      bx = (-bx) & 0xffff;
      c = 1;
    }
    m.w8(edi + 0xe, m.u8(edi + 0xe) & 0xfd);
    if (bx > ax) continue;
    m.w8(edi + 0xe, m.u8(edi + 0xe) | 2);
    if (c !== 1) continue;
    // 0x82c72: an explosion of strength 0 at the record's position (with [0x13c967] = 1: no owner), then
    // smoke there unless the record is the "destroyed" one (+0xa = 0xfffe); EBP is the handler's building
    const x = m.u16(edi), y = m.u16(edi + 2);
    g.setb(0x13c967, 1);
    explosion(g, x, y, 0, curBuilding);
    g.setb(0x13c967, 0);
    if (m.u16(edi + 0xa) !== 0xfffe) smoke(g, x, y);
  }
}

// FUN_00027922: CF = item AL is a gun (its weapon class is 2, 4, 5 or 6); keeps the item
// record in 0xf413c
export function isGun(g, al) {
  const m = g.m;
  if (al === 0xff) return false;
  const base = g.d(0xf3f94);
  let ebx = (((al * 0x52) >>> 0) + base + 0x4650) >>> 0;
  g.setd(0xf413c, ebx);
  ebx = (((0x2c * m.u8(ebx + 0x1c)) & 0xffff) + base) >>> 0;
  ebx = ((((0x2a * m.u8(ebx + 0x22)) & 0xffff) + base) >>> 0) + 0x55f0;
  const k = m.u8((ebx + 1) >>> 0);
  return k === 2 || k === 4 || k === 5 || k === 6;
}

// FUN_00027985: buildings' queued items (+0x4b..+0x4e) of team DL, +1 for a held cursor object
function queuedItems(g, dl) {
  const m = g.m;
  let n = 0;
  for (let i = 0; i < 0x23; i++) {
    const ebp = S(0x17c0d8) + i * 0x50;
    if (m.u8(ebp + 4) === 0xff || m.u16(ebp + 0x1c) === 0) continue;
    if ((dl & 0xff) !== m.u8(m.u32(ebp + 0x1e) + 8)) continue;
    for (let k = 0x4b; k <= 0x4e; k++) if (m.u8(ebp + k) !== 0xff) n++;
  }
  if (m.s8(S(0xff37d) + dl) >= 0) n++;
  return n;
}

// FUN_00027816: guns in the region ESI of team AL (units with +0x79 = 2, buildings' current
// and queued guns, cursor objects, objects of the gun kinds via FUN_000493d8)
function gunsInRegion(g, al, esi) {
  const m = g.m;
  let n = 0;
  let ebp = S(0x162e54);
  for (let i = 0; i < 0xf0; i++, ebp += 0xb8) {
    const ah = m.u8(ebp + 0x31);
    if (!(ah & 4) || (ah & 3) !== al || m.u8(ebp + 0x79) !== 2) continue;
    if (regionAt(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e)) === esi) n++;
  }
  g.setb(0xf3e93, al);
  g.setd(0xf4138, n);
  for (let i = 0; i < 0x23; i++) {
    const b = S(0x17c0d8) + i * 0x50;
    if (m.u8(b + 4) === 0xff || m.u16(b + 0x1c) === 0) continue;
    if (g.d(0x11edc1) !== 0xffffffff && g.d(0x11edc1) === b) continue;
    if (m.u32(b + 0x1e) !== esi) continue;
    if (m.u8(b + 7) !== 0xff && isGun(g, m.u8(b + 7))) g.setd(0xf4138, g.d(0xf4138) + 1);
    for (let k = 0x4b; k <= 0x4e; k++) if (m.u8(b + k) !== 0xff) g.setd(0xf4138, g.d(0xf4138) + 1);
  }
  for (let t = 0; t < 5; t++) {
    if (m.s8(S(0xff37d) + t) < 0) continue;
    if (m.u32(S(0x11eac4) + t * 4) === esi) g.setd(0xf4138, g.d(0xf4138) + 1);
  }
  // FUN_000493d8
  g.setd(0x10cd62, 0);
  g.setd(0x10cd5e, esi);
  let edi = S(0x1b188c);
  for (let i = 0; i < 0xc8; i++, edi += 0x28) {
    if (m.s16(edi) < 0) continue;
    const ax = (m.u32(edi + 4) - S(0xd5974)) & 0xffff; // DIV BL divides AX
    const q = Math.floor(ax / 0x19);
    if (q > 0xff) return g.divideError(0x49403, 'object type index (DIV BL 0x19)');
    if (q !== 5 && q !== 0x15 && q !== 0x16 && q !== 0x17) continue;
    if (regionAt(g, m.u16(edi), m.u16(edi + 2)) === g.d(0x10cd5e)) g.setd(0x10cd62, g.d(0x10cd62) + 1);
  }
  return (g.d(0x10cd62) + g.d(0xf4138)) >>> 0;
}

// FUN_000276bf: CF = the team of building EBP is at its unit limit: armed units + queued
// items >= [0x17e730], or fewer than 7 free unit slots
export function unitLimit(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x276ec, 'multiplayer unit limit'); return true; }
  const team = m.u8(m.u32(ebp + 0x1e) + 8);
  const dl = (g.b(0xfe934 + team) + queuedItems(g, team)) & 0xff;
  if (!(dl < g.b(0x17e730))) return true;
  let free = 0;
  let u = S(0x162e54);
  for (let i = 0; i < 0xf0; i++, u += 0xb8) {
    if (m.u8(u + 0x31) & 4) continue;
    if (++free === 7) return false;
  }
  return true;
}

// FUN_00027748: CF = 4 or more guns in the region of building EBP (its own item +7 not
// counted while scanning)
export function gunLimit(g, ebp) {
  const m = g.m;
  const saved = m.u8(ebp + 7);
  m.w8(ebp + 7, 0xff);
  const n = gunsInRegion(g, m.u8(m.u32(ebp + 0x1e) + 8) & 3, m.u32(ebp + 0x1e));
  m.w8(ebp + 7, saved);
  return (n | 0) >= 4;
}

// FUN_00027741: CF = item AL is a gun and the region of building EBP has its 4 guns
export function gunCheck(g, ebp, al) {
  if (!isGun(g, al)) return false;
  return gunLimit(g, ebp);
}

// FUN_0002776f: CF = building EBP may not produce item AL now (0x276bf, then 0x27741)
function productionBlocked(g, ebp, al) {
  if (unitLimit(g, ebp)) return true;
  return gunCheck(g, ebp, al);
}

// the production step shared by 0x4106f (0x41235..) and 0x413ca (0x4151e..): rate into
// 0xf4138, the wobble word +0xa, the counter +0x22 -= rate unless blocked
function productionStep(g, ebp, site, fort) {
  const m = g.m;
  const rate = productionRate(g, ebp, site);
  g.setd(0xf4138, rate);
  if (rate === 0) return 'idle';
  const bx = (rate - 0x1b) & 0xffff;
  m.w16(ebp + 0xa, m.u16(ebp + 0xa) - 1);
  if (!(s16(bx) < m.s16(ebp + 0xa))) m.w16(ebp + 0xa, -m.u16(ebp + 0xa));
  const saved = g.d(0xf4138);
  const blocked = productionBlocked(g, ebp, m.u8(ebp + 7));
  g.setd(0xf4138, saved); // PUSH/POP around the call
  if (blocked) return 'blocked';
  const v = (m.u32(ebp + 0x22) - g.d(0xf4138)) | 0;
  m.w32(ebp + 0x22, v >>> 0);
  if (v >= 0) return 'running';
  productionDone(g, ebp, fort);
  return 'done';
}

// 0x412a7 (factory) / 0x415a7 (fort factory): the item is done: its time again (+0x22 = 0,
// FUN_00041710), the "made" countdown +0x34 = 0x44, the units (FUN_00041aa6; the fort factory
// sets the exit offsets 0x132f94/96/98 around it), then the next item: the computer player
// chooses one, else the same item again unless the gun limit refuses it (then none)
function productionDone(g, ebp, fort) {
  const m = g.m;
  m.w32(ebp + 0x22, 0);
  productionTime(g, ebp);
  m.w16(ebp + 0x34, 0x44);
  const team = m.u8(m.u32(ebp + 0x1e) + 8);
  const eax = m.u8(ebp + 7) | (team << 8);
  const esi = S(0xd6120) + ((0x4a * m.u8(ebp + 4)) & 0xffff); // the handler lookup's ESI [oracle: prod2]; [approx] for a building drawn this pass (the blitter's ESI)
  if (fort) {
    const [a, b, c] = team === 1 || team === 3 ? [0x47, 0x68, 0x70] : [0x48, 4, 0xffd0];
    g.setw(0x132f94, a); g.setw(0x132f96, b); g.setw(0x132f98, c);
  }
  produceUnits(g, ebp, eax, esi); // PUSHAD/POPAD
  if (fort) { g.setw(0x132f94, 0x20); g.setw(0x132f96, 0x32); g.setw(0x132f98, 0x30); }
  if (!fort) {
    if (g.b(0x1fb7d8) !== 0) { // 0x413ad: a gun without a place: its cost goes back, the next choice
      g.setd(0x17e72c, g.d(0x17e72c) + m.u32(ebp + 0x2a));
      const al = cpuChooseItem(g, ebp, false); // FUN_0009c3f7
      g.setb(0x1fb7d8, 0);
      m.w8(ebp + 7, al);
      return;
    }
    m.w32(ebp + 0x2a, 0);
  }
  if (g.b(0xfe91e) === 0 && m.u8(m.u32(ebp + 0x1e) + 8) === 1) {
    m.w8(ebp + 7, cpuChooseItem(g, ebp, fort));
    if (fort) g.setd(0x1ebe00, 0xc);
    return;
  }
  const al = m.u8(ebp + 7); // FUN_00026ace: CLC
  if (al !== 0xff) {
    const blocked = gunCheck(g, ebp, al); // 0xf4138 kept (PUSH/POP)
    if (fort) g.setd(0x1ebe00, 0xd);
    if (!blocked) return;
  }
  m.w8(ebp + 7, 0xff);
  if (fort) { m.w16(ebp + 0xa, 0); m.w32(ebp + 0x22, 0); } else { m.w32(ebp + 0x22, 0); m.w16(ebp + 0xa, 0); }
}

// FUN_00041aa6: the units of item AL for team AH leave building EBP: a gun to be placed
// (classes with [0x132faa + class] set, FUN_000424eb) is gated; else, for the local team's
// buildings ([0x10d43d + team] = 0xff) the squad is spawned at the building + 0x132f94/96
// (FUN_0004fb02 with [0xff37b] = 1), the first member announces it (FUN_0003e964) and every
// member walks to its place below the exit (command 1 through the command layer, marker 0xabb)
function produceUnits(g, ebp, eax, esi) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  g.setb(0x1fb7d8, 0);
  const al = eax & 0xff, ah = (eax >> 8) & 0xff;
  const base = g.d(0xf3f94);
  const rec = (((al * 0x52) >>> 0) + base + 0x4650) >>> 0;
  const kind = (((0x2c * m.u8(rec + 0x1c)) & 0xffff) + base) >>> 0;
  const wpn = (((0x2a * m.u8(kind + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
  if (g.b(0x132faa + m.u8(wpn + 1)) !== 0) {
    if (gunFinished(g, ebp, al)) g.setb(0x1fb7d8, 1); // FUN_000424eb (CF: no place for the computer team's gun)
    return;
  }
  g.setd(0xf4154, ebp);
  if (g.b(0x10d43d + ah) !== 0xff) return;
  g.setw(0xf3f43, (m.u16(ebp) + g.w(0x132f94)) & 0xffff);
  g.setw(0xf3f45, (m.u16(ebp + 2) + g.w(0x132f96)) & 0xffff);
  g.setb(0xff20a, ah);
  g.setb(0xff209, (ah * 0x78) & 0xff);
  g.setb(0xff37b, 1);
  const ok = spawnProduced(g, esi, eax);
  g.setb(0xff37b, 0);
  if (!ok) return;
  g.setb(0x10cc4d, (m.u8(m.u32(ebp + 0x1e) + 8) & 3) === g.b(0xfe91d) ? 0 : 1);
  let ebx = (g.d(0xf3f7c) + 0x13) >>> 0;
  for (let cl = 0x15; cl > 0; cl--, ebx++) {
    if (m.u8(ebx) === 0xff) continue;
    const u = S(0x162e54) + ((0xb8 * m.u8(ebx)) & 0xffff);
    if (g.b(0x10cc4d) === 0) {
      madeMessage(g, g.d(0xf4154), u); // FUN_0003e964
      g.setb(0x10cc4d, 1);
    }
    m.w16(u + 0x2e, (m.u16(u + 0x2e) - 0x54 + 4 * cl) & 0xffff);
    const ax = (g.w(0xf3f43) + 8) & 0xffff;
    const by = (((g.w(0xf3f45) + g.w(0x132f98)) & 0xffff) - 0x54 + cl * 4) >>> 0;
    g.setb(0x134e88, 1);
    g.setb(0xff210, 1);
    g.setd(0xf4048, u);
    g.setw(0xf3e0f, ax);
    g.setw(0xf3e11, by);
    g.setw(0xf3e13, 4);
    setOrderCursor(g, u, 0xabb);
    issueCommand(g);
    g.setb(0x134e88, 0);
    m.w8(u + 0x98, m.u8(u + 0x98) | 0x10);
  }
}

// FUN_0003e964: the "hardware manufactured" banner (0x11eab8 = 0xdd passes, print_hardware_
// manufactured 0x27333) for building EAX's new squad [0xf3f7c] and the computer voice (1 for a
// vehicle, 2 for robots); not while a banner is younger than 0xdd - 0x88 passes
function madeMessage(g, eax, ebp) {
  if ((g.d(0x11eab8) | 0) >= 0x88) return;
  g.setd(0x10cc0e, g.d(0xf3f7c));
  g.setd(0x11eab8, 0xdd);
  g.setd(0x11eac0, eax);
  const vehicle = g.m.u8(ebp + 0x79) === 1;
  g.setd(0x11eabc, S(vehicle ? 0x11edae : 0x11edaa));
  if (g.d(0xf3f68) === 0) compMessage(g, vehicle ? 1 : 2);
}

// ---- choice of the next item and its production time ----------------------------------
// Item records: [0xf3f94] + 0x4650 + 0x52 * item (+0 used, +0x1c 0x15 words: unit kinds,
// 0xffff = none, +0x4a / +0x4b the computer player's tier for a factory / fort); unit kind
// records [0xf3f94] + 0x2c * kind (+0x22 weapon); weapon records [0xf3f94] + 0x55f0 + 0x2a * n
// (+1 class: weight tables 0x143380 / 0x1433cc, as in FUN_0009693c).
export const itemRecord = (g, al) => (((0x52 * (al & 0xff)) & 0xffff) + g.d(0xf3f94) + 0x4650) >>> 0;

// FUN_00097028: value of item record ESI: per unit kind, the weighted average of the kind's
// attributes (globals 0x1dc5b8 sum / 0x1dc5bc count / 0x1dc5c0 first average) plus the
// weapon's average times weight +0xa (DIV first, then MUL, low 32 bits), summed in 0x14368c
export function itemValue(g, esi) {
  const m = g.m;
  if (m.u8(esi) === 0) return 0;
  const base = g.d(0xf3f94);
  g.setd(0x14368c, 0);
  let p = (esi + 0x1c) >>> 0;
  for (let c = 0x15; c > 0; c--, p += 2) {
    if (m.u16(p) === 0xffff) continue;
    const ebx = (((0x2c * m.u8(p)) & 0xffff) + base) >>> 0;
    const edi = (((0x2a * m.u8(ebx + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
    const cls = m.u8(edi + 1);
    let s = 0, n = 0;
    const add = (v) => { s = (s + v) >>> 0; n = (n + 1) >>> 0; g.setd(0x1dc5b8, s); g.setd(0x1dc5bc, n); };
    g.setd(0x1dc5b8, 0);
    g.setd(0x1dc5bc, 0);
    let w = m.u32(S(0x143380) + cls * 4);
    for (const [k, off] of [[0, 0x1c], [1, 0x1d], [2, 0x1e], [3, 0x1f], [4, 0x20], [5, 0x21], [6, 0x24]]) {
      const a = m.u8(w + k);
      if (a !== 0xff) add((a * m.u8(ebx + off)) & 0xffff);
    }
    g.setd(0x1dc5c0, s === 0 ? 0 : Math.floor(s / n));
    w = m.u32(S(0x1433cc) + cls * 4);
    s = 0; n = 0;
    g.setd(0x1dc5b8, 0);
    g.setd(0x1dc5bc, 0);
    for (const [k, off] of [[1, 4], [3, 0x20], [4, 0x22], [5, 0x23], [7, 0x25], [8, 0x26], [9, 0x27]]) {
      const a = m.u8(w + k);
      if (a !== 0xff) add((a * m.u8(edi + off)) & 0xffff);
    }
    if (m.u8(w) !== 0xff) add((m.u8(w) * m.u16(edi + 2)) >>> 0); // MUL word: DX:AX
    if (m.u8(w + 6) !== 0xff) add((((m.u8(w + 6) * m.u8(edi + 0x24)) & 0xffff) << 3) >>> 0);
    if (m.u8(w + 2) !== 0xff) add((((0x19 * m.u8(edi + 5)) & 0xffff) * m.u8(w + 2)) >>> 0);
    const avg = s === 0 ? 0 : Math.floor(s / n);
    const v = (Math.imul(avg, m.u8(w + 0xa)) + g.d(0x1dc5c0)) >>> 0;
    g.setd(0x14368c, g.d(0x14368c) + v);
  }
  return g.d(0x14368c);
}

// FUN_00041710: production time of the item +7 (0xff: 0x11111111): +0x26 = value * 0xdd
// (low 32 bits) / [0xf3d81], +0x22 = |+0x26 - +0x2a| (at least 1), the wobble +0xa = 0
export function productionTime(g, ebp) {
  const m = g.m;
  const al = m.u8(ebp + 7);
  let eax = al === 0xff ? 0x11111111 : itemValue(g, itemRecord(g, al));
  eax = Math.imul(eax, 0xdd) >>> 0;
  const div = g.d(0xf3d81);
  if (div === 0) return g.divideError(0x41741, 'production time: DIV by [0xf3d81] = 0');
  eax = Math.floor(eax / div);
  m.w32(ebp + 0x26, eax);
  let d = (eax - m.u32(ebp + 0x2a)) | 0;
  d = (d < 0 ? -d : d) >>> 0;
  m.w32(ebp + 0x22, d === 0 ? 1 : d);
  m.w16(ebp + 0xa, 0);
}

// FUN_000964ac: strength sums of teams 0 / 1 over the territories (0xd6a60 / 0xd6a64) and the
// computer player's advantage in percent of its own strength (0x143858; half the difference
// in 0x143378)
function teamStrengthTotals(g) {
  const m = g.m;
  let ebx = 0, edx = 0;
  for (let n = 0, esi = S(0x17de88); n < 0x40; n++, esi += 0x1e) {
    if (m.s16(esi) < 0) continue;
    ebx = (ebx + m.u16(esi + 0xa)) >>> 0;
    edx = (edx + m.u16(esi + 0xc)) >>> 0;
  }
  g.setd(0xd6a60, ebx);
  g.setd(0xd6a64, edx);
  const eax = (edx - ebx) | 0;
  if (eax < 0 || edx === 0) { g.setd(0x143858, 0); return; }
  const h = eax >> 1;
  g.setd(0x143378, h);
  g.setd(0x143858, Math.trunc(Math.imul(h, 100) / (edx | 0)));
}

// FUN_0009c940: after appending a candidate, swap the last two if the last is worth less
function candidateBubble(g, edi) {
  const m = g.m;
  if (g.d(0xf4138) <= 1) return;
  const last = itemValue(g, itemRecord(g, m.u8(edi - 1)));
  const prev = itemValue(g, itemRecord(g, m.u8(edi - 2)));
  if (last >= prev) return;
  const t = m.u8(edi - 1);
  m.w8(edi - 1, m.u8(edi - 2));
  m.w8(edi - 2, t);
}

// FUN_0009c896: candidate items into 0x1fb390 (count [0xf4138], a byte increment): tier by
// tier (1000 * tier byte +EBX of the item record) up to the building's +0xc, items 0..31
// whose first unit's weapon class is in the 0xff-terminated list ESI (FUN_0009c9f9)
function candidates(g, ebp, off, list) {
  const m = g.m;
  const base = g.d(0xf3f94);
  let edi = S(0x1fb390);
  g.setd(0xf4138, 0);
  let edx = 1000;
  do {
    for (let ch = 0; ch < 0x20; ch++) {
      const rec = ((0x52 * ch) + base + 0x4650) >>> 0;
      const al = m.u8((rec + off) >>> 0);
      if (al === 0 || al * 1000 !== edx) continue;
      if (m.u8(rec) === 0 || m.u16(rec + 0x1c) === 0xffff) continue;
      const kind = (((0x2c * m.u8(rec + 0x1c)) & 0xffff) + base) >>> 0;
      const wpn = (((0x2a * m.u8(kind + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
      const cls = m.u8(wpn + 1);
      let p = list;
      while (m.u8(p) !== 0xff && m.u8(p) !== cls) p++;
      if (m.u8(p) === 0xff) continue;
      m.w8(edi, ch);
      edi++;
      g.setb(0xf4138, g.b(0xf4138) + 1);
      candidateBubble(g, edi);
    }
    edx = (edx + 1000) >>> 0;
  } while (edx <= m.u32(ebp + 0xc));
  return g.d(0xf4138);
}

// FUN_0009c991: sort the CL candidates by value (bubble sort on the values at 0x1a4208)
function sortCandidates(g, cl) {
  const m = g.m;
  if (((cl << 24) >> 24) <= 1) return;
  const vals = S(0x1a4208), items = S(0x1fb390);
  for (let i = 0; i < cl; i++) m.w32(vals + i * 4, itemValue(g, itemRecord(g, m.u8(items + i))));
  for (let outer = cl; outer > 0; outer--) {
    for (let i = 0; i < ((cl - 1) & 0xff); i++) {
      const a = vals + i * 4;
      if (m.u32(a + 4) >= m.u32(a)) continue;
      const t = m.u32(a);
      m.w32(a, m.u32(a + 4));
      m.w32(a + 4, t);
      const b = m.u8(items + i);
      m.w8(items + i, m.u8(items + i + 1));
      m.w8(items + i + 1, b);
    }
  }
}

// FUN_0009c851 (fort, sorted) / FUN_0009c811 (factory): territory strengths (FUN_00096c38,
// FUN_000964ac), the candidates, then the one at count * team1 / (team0 + team1) * 5/4
// (clamped to the last)
function cpuPick(g, ebp, off, list, sort, site = sort ? 0x9c881 : 0x9c83c) {
  const m = g.m;
  fn96c38(g);
  teamStrengthTotals(g);
  let ecx = candidates(g, ebp, off, list);
  if (sort) sortCandidates(g, ecx & 0xff);
  ecx &= 0xff;
  const ebx = (g.d(0xd6a60) + g.d(0xd6a64)) >>> 0;
  if (ebx === 0) return g.divideError(site, 'computer player pick: no strength on the map');
  let eax = Math.floor((g.d(0xd6a64) * ecx) / ebx); // MUL ECX (64-bit) / EBX
  if (eax > 0xffffffff) return g.divideError(site, 'computer player pick: quotient above 32 bits');
  eax = (eax + (eax >>> 2)) >>> 0;
  if (eax >= ecx) eax = (ecx - 1) >>> 0;
  return m.u8((eax + S(0x1fb390)) >>> 0);
}

// FUN_00097f41: the region's own strength share, [region + 0x19] * (100 - the computer player's
// share 100 * [0x143844] / ([0x143844] + [0x14383c])) / 100 (CDQ; DIV: a negative [0x143844] * 100
// or a quotient overflow is a #DE)
function fn97f41(g, region) {
  const a = Math.imul(g.d(0x143844), 0x64) | 0;
  let ebx = (g.d(0x143844) + g.d(0x14383c)) >>> 0;
  if (ebx === 0) ebx = 1;
  if (a < 0) return g.divideError(0x97f67, 'negative [0x143844] * 100 (CDQ makes the DIV overflow)');
  const pct = Math.floor(a / ebx);
  const edx = (0x64 - pct) >>> 0;
  const prod = BigInt(g.m.u32(region + 0x19)) * BigInt(edx);
  if ((prod >> 32n) >= 0x64n) return g.divideError(0x97f7b, 'territory share quotient above 32 bits');
  return Number(prod / 100n);
}

// FUN_00027779: team AL's guns (units with +0x79 = 2) in the region ESI (FUN_0009c1c5 of their
// position) and the buildings' current guns there ([0xf3e93] = AL, count in [0xf4138])
function gunCount27779(g, al, esi) {
  const m = g.m;
  let n = 0;
  let u = S(0x162e54);
  for (let i = 0; i < 0xf0; i++, u += 0xb8) {
    const ah = m.u8(u + 0x31);
    if (!(ah & 4) || (ah & 3) !== al || m.u8(u + 0x79) !== 2) continue;
    if (regionAt(g, m.u16(u + 0x2c), m.u16(u + 0x2e)) === esi) n++;
  }
  g.setb(0xf3e93, al);
  g.setd(0xf4138, n);
  for (let i = 0; i < 0x23; i++) {
    const b = S(0x17c0d8) + i * 0x50;
    if (m.u8(b + 4) === 0xff || m.u16(b + 0x1c) === 0) continue;
    if (m.u32(b + 0x1e) !== esi) continue;
    if (m.u8(esi + 8) !== g.b(0xf3e93)) continue;
    if (m.u8(b + 7) === 0xff) continue;
    if (isGun(g, m.u8(b + 7))) g.setd(0xf4138, g.d(0xf4138) + 1);
  }
  return g.d(0xf4138);
}

// the later choice shared by FUN_0009c3a6 / 0009c3f7 / 0009c451: while the region still holds
// enough of its own strength (FUN_00097f41 >= 500) and fewer than `limit` guns (FUN_00027779, a
// signed byte compare) and the gun limit (FUN_00027748) is not reached, the next item from the
// tier byte `off` and the class list 0x1437ea (FUN_0009c791); null: the first-choice path instead
function cpuLaterChoice(g, ebp, off, limit) {
  const m = g.m;
  const region = m.u32(ebp + 0x1e);
  if (fn97f41(g, region) < 0x1f4) return null;
  if (s8(gunCount27779(g, 1, region) & 0xff) >= limit) return null;
  if (gunLimit(g, ebp)) return null;
  return cpuPick(g, ebp, off, S(0x1437ea), false, 0x9c7bc);
}

// FUN_0009c451 (fort) / FUN_0009c3f7 (factory): computer player's next item. First choice
// (+6 bit 1 clear, or [0x1fb7d8] set): from the tier lists 0x1437de / 0x1437d1. A building with
// +0xc > 1000 that has chosen before takes the later choice (cpuLaterChoice: tier +0x4a, fewer
// than 4 guns for the fort / 2 for the factory)
function cpuChooseItem(g, ebp, fort) {
  const m = g.m;
  if (g.b(0x1fb7d8) === 0 && (m.u8(ebp + 6) & 2) && m.u32(ebp + 0xc) > 1000) {
    const r = cpuLaterChoice(g, ebp, 0x4a, fort ? 4 : 2);
    if (r !== null) return r;
  }
  m.w8(ebp + 6, m.u8(ebp + 6) | 2);
  return fort ? cpuPick(g, ebp, 0x4b, S(0x1437de), true) : cpuPick(g, ebp, 0x4a, S(0x1437d1), false);
}

// 0x40c02: type 8 (power station in level 1)
function building40c02(g, d, ebp) {
  const m = g.m;
  const owner = m.u32(ebp + 0x1e);
  const team = m.u8(owner + 8);
  if (team === g.b(0xfe91d)) for (let i = 0; i < 4; i++) g.setb(0x10570c + i, 1);
  if (team !== 4) {
    if ((team & 3) === g.b(0xfe91d)) {
      if (!(m.u8(ebp + 6) & 0x20)) {
        m.w8(ebp + 6, m.u8(ebp + 6) | 0x20);
        m.w8(ebp + 0x15, 0x32);
      } else if (m.u8(ebp + 0x15) !== 0) {
        m.w8(ebp + 0x15, m.u8(ebp + 0x15) - 1);
        if (m.u8(ebp + 0x15) === 0) compMessage(g, 9); // FUN_00046371
      }
    } else {
      m.w8(ebp + 6, m.u8(ebp + 6) & 0xdf);
    }
  }
  const ax = s16((m.u16(ebp) - g.w(0xf3f60)) & 0xffff);
  const bx = s16((m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff);
  const vis = !(ax > s16(g.w(0xf4104)) || bx > s16(g.w(0xf4108)) || ax <= -0x40 || bx <= -0x30);
  const tbl = S(0x1328d0) + g.w(0x1078bc) * 4;
  if (vis && m.u16(ebp + 0x1c) === 0) {
    d.sprite(0xf42ec, ax, bx, m.u16(tbl + 2));
  } else if (vis) {
    g.setw(0x132f8c, ax);
    g.setw(0x132f8e, bx);
    d.sprite(0xf42ec, ax, bx, m.u16(tbl)); // 0x40fd2
    const t = m.u8(m.u32(ebp + 0x1e) + 8);
    if (t < 4) {
      d.colour(g.b(0xfe950 + t));
      d.sprite(0xf42ec, g.w(0x132f8c), g.w(0x132f8e) + 0x20, g.w(0x1330c9));
    }
    listBuildingTop(g, ebp, ax, bx, 0); // 0x40eb6
    if (partSprite(g, d, ebp, 0x29, 0, 0xb4b + m.u8(ebp + 0x11))) { // 0x40d54
      m.w8(ebp + 0x11, 0);
      if (m.u8(m.u32(ebp + 0x1e) + 8) <= 3 && m.u16(ebp + 0x1c) > partLimit(m, ebp, 4)) m.w8(ebp + 0x11, 1);
    }
    if (partSprite(g, d, ebp, 0x10, 0x16, 0xb62 + m.u8(ebp + 0x13))) { // 0x40dd0
      if (g.b(0xfe91b) !== 0) m.w8(ebp + 0x13, (m.u8(ebp + 0x13) + 1) & 1);
    }
    if (partSprite(g, d, ebp, 0x12, 0xe, 0xb38 + m.u8(ebp + 0x12))) { // 0x40e28
      if (m.u8(m.u32(ebp + 0x1e) + 8) <= 3 && m.u16(ebp + 0x1c) > partLimit(m, ebp, 3) && g.b(0xfe91b) !== 0) {
        m.w8(ebp + 0x12, m.u8(ebp + 0x12) + 1);
        if (m.u8(ebp + 0x12) === 0xc) m.w8(ebp + 0x12, 0);
      }
    }
  }
  if (m.u16(ebp + 0x1c) !== 0) buildingEffects(g, m.u32(ebp + 0x16), (m.u16(ebp + 0x1a) - m.u16(ebp + 0x1c)) & 0xffff);
  else buildingEffects(g, m.u32(ebp + 0x16), 0xfffe);
}

// +0x1a - floor(+0x1a / 5) * k (16-bit), the hit-point thresholds of the parts
function partLimit(m, ebp, k) {
  const v = m.u16(ebp + 0x1a);
  return (v - ((Math.floor(v / 5) * k) & 0xffff)) & 0xffff;
}

// part at (0x132f8c + dx, 0x132f8e + dy) with the 16-bit view test of 0x40d54/0x40dd0/0x40e28;
// returns whether it was in view (the counters after it update only then)
function partSprite(g, d, ebp, dx, dy, cx) {
  const ax = (g.w(0x132f8c) + dx) & 0xffff;
  const bx = (g.w(0x132f8e) + dy) & 0xffff;
  if (s16(ax) > s16(g.w(0xf4104)) || s16(bx) > s16(g.w(0xf4108))) return false;
  if (s16(ax) <= -0x10 || s16(bx) <= -0x20) return false;
  d.sprite(0xf42ec, ax, bx, cx);
  return true;
}

// FUN_00040eb6: the building's animated top as a sprite-list entry (sprite 0x5d0 + [+0xa],
// y offset table 0x132fbd, word 0xce00 | DL); with power, +0xa cycles 0..7 on 0xfe91b passes
function listBuildingTop(g, ebp, ax, bx, dl) {
  const m = g.m;
  const si = (ax + 0x10) & 0xffff;
  const ebx = m.u8(ebp + 0xa);
  const di = (bx - 0x12 + m.s8(S(0x132fbd) + ebx)) & 0xffff;
  if (g.b(0x1c4c6c) !== 0 || (g.d(0xf4010) | 0) >= S(0xf55f8) || !((g.d(0xf401c) | 0) < S(0xf68ba))) {
    g.setb(0x1c4c6c, 1);
  } else {
    const edi = g.d(0xf4010);
    m.w16(edi, si);
    m.w16(edi + 2, di + 0x32);
    m.w16(edi + 4, ebx + 0x5d0);
    m.w16(edi + 6, 0xce00 | dl);
    g.setd(0xf4010, edi + 8);
  }
  if (m.u8(m.u32(ebp + 0x1e) + 8) > 3) return;
  if (!(m.u16(ebp + 0x1c) > partLimit(m, ebp, 4))) return;
  if (g.b(0xfe91b) === 0) return;
  m.w8(ebp + 0xa, (m.u8(ebp + 0xa) + 1) & 7);
  if (m.u8(ebp + 0xa) !== 0) return;
  if (g.b(0xfe91d) !== m.u8(m.u32(ebp + 0x1e) + 8)) return;
  if (g.b(0x13446b) === 0) return;
  // 0x40f92: FUN_00082d00 with AX = BX = [+0] (the x twice; its CF is not tested, only the
  // screen x 0x13c96e it leaves counts), sample 0x10 (FUN_00022780) when the sound is on, its
  // channel into 0x134471 and the pan FUN_000456fe
  nearView(g, m.u16(ebp), m.u16(ebp));
  g.setb(0x134471, 0xff);
  if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x10) & 0xff);
  panToScreenX(g, g.b(0x134471));
}

// 0x4106f: type 4 (factory)
function building4106f(g, d, ebp) {
  const m = g.m;
  g.setb(0xf3e93, 0);
  g.setb(0x133000, 0);
  const ax = s16((m.u16(ebp) - g.w(0xf3f60)) & 0xffff);
  const bx = s16((m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff);
  if (!(ax > s16(g.w(0xf4104)) || bx > s16(g.w(0xf4108)) || ax <= -0x40 || bx <= -0x70)) {
    if (!baseSprite(g, d, ebp, ax, bx, 0x1328a8, 0x1330c5, 0x10, 0x40)) {
      cover('draw:factoryDestroyed'); // 0x41343: no hit points, the destroyed sprite
      buildingEffects(g, m.u32(ebp + 0x16), 0xfffe); // 0x4139b
      return;
    }
    cover('draw:factoryInView');
    if (m.u8(m.u32(ebp + 0x1e) + 8) <= 3) cover('draw:factoryInViewOwned');
    if (m.u8(ebp + 0xa) !== 0 && m.u8(ebp + 0xa) !== 0xff) cover('draw:factoryInViewProducing');
    factoryParts(g, d, ebp);
  }
  if (g.b(0x1dc2b7) === 0) {
    if (m.u16(ebp + 0x1c) === 0) {
      buildingEffects(g, m.u32(ebp + 0x16), 0xfffe);
      return;
    }
    if (m.u8(m.u32(ebp + 0x1e) + 8) < 4) factoryProduction(g, d, ebp, 0x23, 0x3a, 0x41249);
  }
  buildingEffects(g, m.u32(ebp + 0x16), (m.u16(ebp + 0x1a) - m.u16(ebp + 0x1c)) & 0xffff);
}

// 0x4113a..0x41173: the factory's parts in view (after the base sprite and the flag)
function factoryParts(g, d, ebp) {
  const m = g.m;
  // FUN_000419aa: +0x10 counts 0..15 first; sprite 0x83b + (bit 3 clear)
  m.w8(ebp + 0x10, (m.u8(ebp + 0x10) + 1) & 0xf);
  partAt(g, d, ebp, 0x10, 0x30, 0x83b + (m.u8(ebp + 0x10) & 8 ? 0 : 1));
  counterSprite3f5b3(g, d, ebp);
  // FUN_00041957: sprite 0x82b + [+0x14]; while +0xa is neither 0 nor 0xff and the unit limit
  // allows, the smoke FUN_000419e9 and +0x14 = +0x14 + 1 & 7
  partAt(g, d, ebp, 0xa, -2, 0x82b + m.u8(ebp + 0x14));
  const a = m.u8(ebp + 0xa);
  if (a !== 0 && a !== 0xff && !unitLimit(g, ebp)) {
    smoke419e9(g, ebp);
    m.w8(ebp + 0x14, (m.u8(ebp + 0x14) + 1) & 7);
  }
  const lit = ownedByPlayer(m, ebp) && m.u16(ebp + 0x1c) > partLimit(m, ebp, 3);
  // FUN_0004180e
  if (partInView(g, d, g.w(0x132f8c) + 0xd, g.w(0x132f8e) + 0xd, 0xb38 + m.u8(ebp + 0x11)) && lit && g.b(0xfe91b) !== 0) {
    m.w8(ebp + 0x11, m.u8(ebp + 0x11) + 1);
    if (m.u8(ebp + 0x11) === 0xc) m.w8(ebp + 0x11, 0);
  }
  // FUN_00041764: six lights from the bits of +0x13 (1 if 0), 4 pixels apart
  if (m.u8(ebp + 0x13) === 0) m.w8(ebp + 0x13, 1);
  let x = (g.w(0x132f8c) + 0x22) & 0xffff;
  const y = (g.w(0x132f8e) + 0xe) & 0xffff;
  let dx = m.u8(ebp + 0x13);
  for (let n = 6; n > 0; n--) {
    partInView(g, d, x, y, 0xb57 + (dx & 1));
    dx >>= 1;
    x = (x + 4) & 0xffff;
  }
  if (lit && g.b(0xfe91b) !== 0) {
    m.w8(ebp + 0x13, (m.u8(ebp + 0x13) << 1) & 0xff);
    if (m.u8(ebp + 0x13) === 0x40) m.w8(ebp + 0x13, 1);
  }
  // FUN_000418fd
  if (ownedByPlayer(m, ebp) && m.u16(ebp + 0x1c) > partLimit(m, ebp, 4)) partAt(g, d, ebp, 0x10, 0x1f, 0x84a);
  // FUN_00041898
  if (partInView(g, d, g.w(0x132f8c) + 0x26, g.w(0x132f8e) + 0x27, 0xb51 + m.u8(ebp + 0x12)) && m.u8(ebp + 0xa) !== 0 && g.b(0xfe91b) !== 0) {
    m.w8(ebp + 0x12, m.u8(ebp + 0x12) + 1);
    if (m.u8(ebp + 0x12) === 6) m.w8(ebp + 0x12, 0);
  }
  // 0x4115d: a new random +0x3b when +0x10 is 0; FUN_00041a1f with AX = AH : [+0x3b]. AH is the
  // random word's high byte, else what the sprite core 0x3cf5a left in EAX: 0 [oracle: level 2,
  // loop heads 0..40, EAX = 0 after the core calls at 0x41149 / 0x41158 / 0x4116b]
  let ah = 0;
  if (m.u8(ebp + 0x10) === 0) {
    const v = randAlt(g);
    m.w8(ebp + 0x3b, v & 0xff);
    ah = (v >> 8) & 0xff;
  }
  // FUN_00041a1f: [0xf3e93] = AX; six lights from its bits 0..5 at x + 0x1a - 3n, y + 0x44
  g.setw(0xf3e93, (ah << 8) | m.u8(ebp + 0x3b));
  if (!lit) return;
  let ax = g.w(0xf3e93);
  let wx = (m.u16(ebp) + 0x1a) & 0xffff;
  const by = (m.u16(ebp + 2) + 0x44 - g.w(0xf3f64)) & 0xffff;
  for (let n = 6; n > 0; n--) {
    const cx = 0x84b + (ax & 1);
    ax >>= 1;
    d.sprite(0xf42ec, (wx - g.w(0xf3f60)) & 0xffff, by, cx);
    wx = (wx - 3) & 0xffff;
  }
}

// FUN_000419e9: smoke from the factory (+0x15 counts down; at 0 reloaded with (randAlt & 3) + 8)
function smoke419e9(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x1c) === 0) return;
  if (m.u8(ebp + 0x15) !== 0) { m.w8(ebp + 0x15, m.u8(ebp + 0x15) - 1); return; }
  m.w8(ebp + 0x15, ((randAlt(g) & 3) + 8) & 0xff);
  smoke(g, (m.u16(ebp) + 0x23) & 0xffff, (m.u16(ebp + 2) - 0xa) & 0xffff); // FUN_0002c251
}

// 0x403fe: type 0 (vehicle repair facility): the terrain under a player's facility restamped
// once (FUN_00040880: +0x41 5 -> 4), +0x3b counts passes; in view the base sprite 0x132894, the
// parts FUN_000408ab / 40927 / 409aa, the flag (+0, +0x30, [0x1330cb]) and the door FUN_0004077f;
// while a vehicle is being repaired (+0x22): the clock (+0x1a, +0x29), the smoke FUN_000407cc, the
// part FUN_00040a43 and every 0x11 passes the repair step (the vehicle's hit points; when +0x22 runs
// out the vehicle is sent off: gated)
function building403fe(g, d, ebp) {
  const m = g.m;
  g.setb(0x1c4c78, 0);
  let ax = s16((m.u16(ebp) - g.w(0xf3f60)) & 0xffff);
  let bx = s16((m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff);
  g.setw(0x132f8c, ax);
  g.setw(0x132f8e, bx);
  if (ownedByPlayer(m, ebp) && m.u8(ebp + 0x41) === 5) { // FUN_00040880
    m.w8(ebp + 0x41, 4);
    restamp3f75b(g, m.u16(ebp), m.u16(ebp + 2));
  }
  m.w8(ebp + 0x3b, m.u8(ebp + 0x3b) + 1);
  if (!(ax > s16(g.w(0xf4104)) || bx > s16(g.w(0xf4108)) || ax <= -0x50 || bx <= -0x40)) {
    const tbl = S(0x132894) + g.w(0x1078bc) * 4;
    const team = m.u8(m.u32(ebp + 0x1e) + 8);
    if (m.u16(ebp + 0x1c) === 0) { // 0x40714
      d.sprite(0xf42ec, ax, bx, m.u16(tbl + 2));
      if (team < 4) {
        const col = g.b(0xfe950 + team);
        d.colour(col);
        if (col < 4) d.sprite(0xf42ec, ax, bx + 0x30, g.w(0x1330cb) + 1);
      }
      buildingEffects(g, m.u32(ebp + 0x16), 0xfffe); // 0x40767
      return;
    }
    // (with +0x22 running on a 0xfe91b pass FUN_00040af5 is called first: a RET)
    d.sprite(0xf42ec, ax, bx, m.u16(tbl));
    const lit3 = () => m.u16(ebp + 0x1c) > partLimit(m, ebp, 3);
    // FUN_000408ab
    if (partInView(g, d, g.w(0x132f8c) + 0x12, g.w(0x132f8e) + 5, 0xb59 + m.u8(ebp + 0x12))) {
      m.w8(ebp + 0x12, 0);
      if (ownedByPlayer(m, ebp) && lit3()) m.w8(ebp + 0x12, 1);
    }
    // FUN_00040927
    if (partInView(g, d, g.w(0x132f8c) + 0x10, g.w(0x132f8e) + 0x20, 0xb5b + m.u8(ebp + 0x13))) {
      if (!lit3()) m.w8(ebp + 0x13, 0);
      else if (g.b(0xfe91b) !== 0) {
        m.w8(ebp + 0x13, m.u8(ebp + 0x13) + 1);
        if (m.u8(ebp + 0x13) === 3) m.w8(ebp + 0x13, 0);
      }
    }
    // FUN_000409aa
    if (partInView(g, d, g.w(0x132f8c) + 6, g.w(0x132f8e) + 0x10, 0xb5e + m.u8(ebp + 0x14))) {
      m.w8(ebp + 0x14, 0);
      if (ownedByPlayer(m, ebp) && lit3()) {
        m.w8(ebp + 0x14, 1);
        if (m.u8(ebp + 0x41) === 5) {
          m.w8(ebp + 0x41, 4);
          restamp3f75b(g, m.u16(ebp), m.u16(ebp + 2));
        }
      }
    }
    if (team < 4) {
      d.colour(g.b(0xfe950 + team));
      d.sprite(0xf42ec, ax, bx + 0x30, g.w(0x1330cb));
    }
    // FUN_0004077f: the door (+0x41 1..4: sprite 0x762 + 5 - +0x41; opening on 0xfe91b = 0 passes)
    const door = m.u8(ebp + 0x41);
    if (door !== 0) {
      if (door !== 1) d.sprite(0xf42ec, g.w(0x132f8c) + 0x10, g.w(0x132f8e) + 0x31, 0x762 + 5 - door);
      if (door !== 5 && g.b(0xfe91b) === 0) m.w8(ebp + 0x41, door - 1);
    }
  }
  if (m.u16(ebp + 0x1c) === 0) { buildingEffects(g, m.u32(ebp + 0x16), 0xfffe); return; }
  buildingEffects(g, m.u32(ebp + 0x16), (m.u16(ebp + 0x1a) - m.u16(ebp + 0x1c)) & 0xffff);
  if (m.u8(m.u32(ebp + 0x1e) + 8) >= 4 || g.b(0x1dc2b7) !== 0 || m.u32(ebp + 0x22) === 0) return;
  productionClock(g, d, ebp, 0x1a, 0x29);
  repairSmoke407cc(g, ebp);
  // FUN_00040a43
  if (partInView(g, d, g.w(0x132f8c) + 0x20, g.w(0x132f8e), 0xb60 + m.u8(ebp + 0x15)) && g.b(0xfe91b) !== 0) {
    m.w8(ebp + 0x15, (m.u8(ebp + 0x15) + 1) & 1);
  }
  const rate = productionRate(g, ebp, 0x41c8a); // FUN_00041c81
  g.setd(0xf4138, rate);
  if (rate === 0) return;
  if (m.s8(ebp + 0x3b) >= 0x11) {
    m.w8(ebp + 0x3b, 0);
    const r = repairStep(g, ebp);
    if (r === 'stop') return;
    if (r === 'off') { repairDone(g, ebp); return; }
  }
  const cur = m.s32(ebp + 0x22);
  m.w32(ebp + 0x22, (cur - rate) >>> 0);
  if (cur > (rate | 0)) return; // SUB, JG
  repairDone(g, ebp);
}

// FUN_00042188: the seconds left of the building's counter +0x22 at its rate (EDX): 0 at rate 0;
// a negative counter makes the CDQ / DIV overflow
export function secondsLeft42188(g, ebp) {
  const rate = productionRate(g, ebp, 0x41c8a);
  if (rate === 0) return 0;
  const v = g.m.s32(ebp + 0x22);
  if (v < 0) return g.divideError(0x4219d, 'negative production counter (CDQ makes the DIV overflow)');
  return Math.floor(Math.floor(v / rate) / 0x11);
}

// 0x40587..0x4061d: every 0x11 passes the repair step: the vehicle (word +8: its unit offset) must
// still be there and of the building's team (else it is sent off without full hit points,
// [0x1c4c78] = 1) and active (else the repair ends: +8 = 0xffff, +0x22 = 0); its hit points (+8 of
// its stat record, maximum +0xa) rise by (missing / seconds left) + 1 (16 bit, signed minimum 1).
// 'next': continue with the counter subtraction, 'stop': return, 'off': send the vehicle off [static]
function repairStep(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 8) !== 0xffff) {
    const u = S(0x162e54) + m.u16(ebp + 8);
    if ((m.u8(u + 0x31) & 3) !== (m.u8(m.u32(ebp + 0x1e) + 8) & 3)) {
      g.setb(0x1c4c78, 1);
      return 'off';
    }
    if (m.u8(u + 0x31) & 4) {
      const rec = m.u32(u + 8);
      if (s16(m.u16(rec + 0xa)) > s16(m.u16(rec + 8))) {
        const missing = (m.u16(rec + 0xa) - m.u16(rec + 8)) & 0xffff;
        const secs = secondsLeft42188(g, ebp) & 0xffff;
        if (secs !== 0) {
          let ax = (Math.floor(missing / secs) + 1) & 0xffff;
          if (s16(ax) < 1) ax = 1;
          m.w16(rec + 8, m.u16(rec + 8) + ax);
        }
      }
      return 'next';
    }
  }
  m.w16(ebp + 8, 0xffff);
  m.w32(ebp + 0x22, 0);
  return 'stop';
}

// 0x40629: the repaired vehicle leaves: its hit points full (unless sent off by the mismatch),
// its group takes an order 1 at its place (FUN_00057379, FUN_0007b3b5), the chains are dropped
// (FUN_0007a326) and command 1 sends it to (x + 8, y + 0x42) (marker 0xabb); +0xa5 = 0x66; the
// computer voice "vehicle repaired" (FUN_000463a5: message 7) in single player [static]
function repairDone(g, ebp) {
  const m = g.m;
  m.w32(ebp + 0x22, 0);
  const u = S(0x162e54) + m.u16(ebp + 8);
  m.w16(ebp + 8, 0xffff);
  m.w8(u + 0x67, m.u8(u + 0x67) & 0xbf);
  const rec = m.u32(u + 8);
  if (g.b(0x1c4c78) === 0) m.w16(rec + 8, m.u16(rec + 0xa));
  m.w8(u + 0x5a, 0);
  const grp = (S(0x1857a4) + ((0x48 * m.u8(u + 0x5d)) & 0xffff)) >>> 0;
  orderHere(g, u, grp); // FUN_00057379 (then FUN_0007b3b5)
  dropChains(g, u); // FUN_0007a326
  g.setb(0x134e88, 1);
  g.setb(0xff210, 1);
  g.setd(0xf4048, u);
  g.setw(0xf3e0f, (m.u16(u + 0x2c) + 8) & 0xffff);
  g.setw(0xf3e11, (m.u16(u + 0x2e) + 0x42) & 0xffff);
  g.setw(0xf3e13, 4);
  setOrderCursor(g, u, 0xabb);
  issueCommand(g);
  g.setb(0x134e88, 0);
  m.w8(u + 0x98, m.u8(u + 0x98) | 4);
  m.w8(u + 0xa5, 0x66);
  m.w8(u + 0x98, m.u8(u + 0x98) | 0x10);
  if (m.s8(u + 0x5c) < 0) {
    const g2 = (S(0x1857a4) + ((0x48 * m.u8(u + 0x5d)) & 0xffff)) >>> 0;
    m.w8(g2 + 9, m.u8(g2 + 9) | 0x20);
  }
  if (g.b(0xfe91e) === 0 || (m.u8(u + 0x31) & 3) === g.b(0xfe91d)) compMessage(g, 7); // FUN_000463a5
}

// FUN_0003f75b: the type 0 terrain pattern 0x1328f8 stamped at (AX, BX) (size from 0xd6150/51)
function restamp3f75b(g, ax, bx) {
  stampTerrain(g, ax, bx, g.b(0xd6150), g.b(0xd6151), S(0x1328f8));
}

// FUN_000407cc: two smoke columns while repairing, on 0xfe91b = 0 passes: the low nibble of +0x11
// counts down, at 0 smoke at (+0x3a, -1) and (rand & 3) + 8; the high nibble likewise, (+0x38, +7)
function repairSmoke407cc(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  const lo = m.u8(ebp + 0x11) & 0xf;
  if (lo !== 0) {
    m.w8(ebp + 0x11, (m.u8(ebp + 0x11) & 0xf0) | (lo - 1));
  } else {
    smoke(g, (g.w(0x132f8c) + g.w(0xf3f60) + 0x3a) & 0xffff, (g.w(0x132f8e) + g.w(0xf3f64) - 1) & 0xffff);
    m.w8(ebp + 0x11, (m.u8(ebp + 0x11) & 0xf0) | (((rand(g, 0x40816) & 3) + 8) & 0xff));
  }
  const hi = m.u8(ebp + 0x11) & 0xf0;
  if (hi !== 0) {
    m.w8(ebp + 0x11, (m.u8(ebp + 0x11) & 0xf) | ((((hi >> 4) - 1) << 4) & 0xff));
  } else {
    smoke(g, (g.w(0x132f8c) + g.w(0xf3f60) + 0x38) & 0xffff, (g.w(0x132f8e) + g.w(0xf3f64) + 7) & 0xffff);
    m.w8(ebp + 0x11, (m.u8(ebp + 0x11) & 0xf) | ((((rand(g, 0x40870) & 3) + 8) << 4) & 0xff));
  }
}

// 0x41199.. / 0x4144a..: production state of a factory; the clock at (ax, bx)
function factoryProduction(g, d, ebp, ax, bx, site, fort = false) {
  const m = g.m;
  if (m.u16(ebp + 0x34) !== 0) {
    m.w16(ebp + 0xa, 0);
  } else if (m.u8(ebp + 7) === 0xff) {
    // 0x4145a / 0x411a9: no item. A computer player's factory chooses one (0x9c451 for the
    // fort, 0x9c3f7 after clearing [0x1fb7d8] for a factory); otherwise, first time, the
    // item [0xf3d79] (FUN_00026ace = CLC: always accepted); then its production time
    if (g.b(0xfe91e) === 0 && m.u8(m.u32(ebp + 0x1e) + 8) === 1) {
      if (!fort) g.setb(0x1fb7d8, 0);
      m.w8(ebp + 7, cpuChooseItem(g, ebp, fort));
    } else if (!(m.u8(ebp + 6) & 1)) {
      m.w8(ebp + 7, g.w(0xf3d79) & 0xff);
      if (fort) g.setd(0x1ebe00, 4);
    }
    productionTime(g, ebp);
    m.w8(ebp + 6, m.u8(ebp + 6) | 1);
    if (fort) g.setd(0x1ebe00, 5);
    if (m.u8(ebp + 7) === 0xff) return;
  }
  if (m.u16(ebp + 0x34) !== 0) {
    if (fort) g.setd(0x1ebe00, 6);
    if ((g.w(0xf3d07) & 2) === 0) return;
    if (fort) {
      g.setd(0x1ebe00, 7);
      if (g.d(0xf3f68) !== 0) return;
    }
    clockText(g, d, ebp, ax, bx, 0);
    if (fort) g.setd(0x1ebe00, 8);
    return;
  }
  m.w8(ebp + 6, m.u8(ebp + 6) | 1);
  if (!fort) {
    if (g.b(0x133000) !== 0) g.setb(0x11d739, 1);
    productionClock(g, d, ebp, ax, bx);
  } else if (g.d(0xf3f68) === 0) {
    productionClock(g, d, ebp, ax, bx);
  }
  const r = productionStep(g, ebp, site, fort);
  if (fort) g.setd(0x1ebe00, r === 'idle' ? 9 : r === 'blocked' ? 0xa : 0xb);
}

// ---- building handlers of levels 2..20 (types 1 and 4 in view) ----------------------------

// FUN_0004258d: CF = the building's owner team is a player (0..3)
const ownedByPlayer = (m, ebp) => m.u8(m.u32(ebp + 0x1e) + 8) <= 3;

// FUN_0003f5b3: the counter sprite of a building with hit points: ([+0xc] low word / 1000 (DIV BX
// with DX = 0) + [0x1330c2] - 1) at the type's offset (0x132fc5 / 0x132fc7 + type * 4; y -1:
// none)
function counterSprite3f5b3(g, d, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x1c) === 0) return;
  const cx = (Math.floor(m.u16(ebp + 0xc) / 1000) + g.w(0x1330c2) - 1) & 0xffff;
  const type = m.u8(ebp + 4);
  const by = g.w(0x132fc7 + type * 4);
  if (by === 0xffff) return;
  const ax = (g.w(0x132fc5 + type * 4) + m.u16(ebp) - g.w(0xf3f60)) & 0xffff;
  const bx = (by + m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff;
  d.sprite(0xf42ec, ax, bx, cx);
}

// a sprite at the building's position + (dx, dy) - the scroll
function partAt(g, d, ebp, dx, dy, cx) {
  const m = g.m;
  d.sprite(0xf42ec, (m.u16(ebp) + dx - g.w(0xf3f60)) & 0xffff, (m.u16(ebp + 2) + dy - g.w(0xf3f64)) & 0xffff, cx & 0xffff);
}

// a part relative to the base position [0x132f8c] / [0x132f8e] with the 16-bit view test of
// 0x4180e / 0x41764 / 0x41898 (x <= [0xf4104], y <= [0xf4108], x > -0x10, y > -0x20)
function partInView(g, d, ax, bx, cx) {
  ax &= 0xffff;
  bx &= 0xffff;
  if (s16(ax) > s16(g.w(0xf4104)) || s16(bx) > s16(g.w(0xf4108))) return false;
  if (s16(ax) <= -0x10 || s16(bx) <= -0x20) return false;
  d.sprite(0xf42ec, ax, bx, cx);
  return true;
}

// the base sprite of a building in view (table `tbl` + [0x1078bc] * 4: +0 standing, +2 destroyed)
// and the owner's flag (colour routine [0xf44dc + colour * 4], sprite [flag] at +(fx, fy));
// false for a destroyed building (drawn as such)
function baseSprite(g, d, ebp, ax, bx, tbl, flag, fx, fy) {
  const m = g.m;
  const t = S(tbl) + g.w(0x1078bc) * 4;
  const team = m.u8(m.u32(ebp + 0x1e) + 8);
  if (m.u16(ebp + 0x1c) === 0) {
    d.sprite(0xf42ec, ax, bx, m.u16(t + 2));
    if (team < 4) {
      const col = g.b(0xfe950 + team);
      d.colour(col);
      // CMP EBX,4 after the call: the colour routines (0x5f3c9..) keep EBX = the colour
      if (col < 4) d.sprite(0xf42ec, ax + fx, bx + fy, g.w(flag) + 1);
    }
    return false;
  }
  g.setb(0x133000, 1);
  g.setw(0x132f8c, ax);
  g.setw(0x132f8e, bx);
  d.sprite(0xf42ec, ax, bx, m.u16(t));
  if (team < 4) {
    d.colour(g.b(0xfe950 + team));
    d.sprite(0xf42ec, g.w(0x132f8c) + fx, g.w(0x132f8e) + fy, g.w(flag));
  }
  return true;
}

// 0x41ded: type 1 (vehicle factory)
function building41ded(g, d, ebp) {
  const m = g.m;
  g.setb(0x133000, 0);
  const ax = s16((m.u16(ebp) - g.w(0xf3f60)) & 0xffff);
  const bx = s16((m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff);
  if (!(ax > s16(g.w(0xf4104)) || bx > s16(g.w(0xf4108)) || ax <= -0x40 || bx <= -0x70)) {
    if (!baseSprite(g, d, ebp, ax, bx, 0x1328bc, 0x1330c7, 0x20, 0x30)) {
      buildingEffects(g, m.u32(ebp + 0x16), 0xfffe); // 0x4215e
      return;
    }
    counterSprite3f5b3(g, d, ebp);
    m.w8(ebp + 0x10, (m.u8(ebp + 0x10) + 1) & 0xf); // FUN_00042222
    partAt(g, d, ebp, 0x10, 0x30, 0x847 + ((m.u8(ebp + 0x10) >> 2) & 1));
    partAt(g, d, ebp, 0xe, 0x20, 0x83d + m.u8(ebp + 0x11)); // FUN_00042261
    if (ownedByPlayer(m, ebp)) m.w8(ebp + 0x11, (m.u8(ebp + 0x11) + 1) & 3);
    partAt(g, d, ebp, 0x17, 0x27, 0x841 + (m.s16(ebp + 0xa) < 0 ? 1 : 0)); // FUN_00042305
    partAt(g, d, ebp, 0xa, -1, 0x833 + m.u8(ebp + 0x12));
    // 0x41ec1: above 2/5 of the hit points only two dead loads of AX; above 1/5 FUN_000422d4 with
    // AX = 0x100 and 0x101 (x + AL * 0x1d + 0xd, y + 0x2f, sprite 0x843 + AH)
    if (ownedByPlayer(m, ebp) && m.u16(ebp + 0x1c) > partLimit(m, ebp, 4)) {
      partAt(g, d, ebp, 0xd, 0x2f, 0x844);
      partAt(g, d, ebp, 0x2a, 0x2f, 0x844);
    }
  }
  if (g.b(0x1dc2b7) === 0) {
    if (m.u16(ebp + 0x1c) === 0) { buildingEffects(g, m.u32(ebp + 0x16), 0xfffe); return; }
    if (m.u8(m.u32(ebp + 0x1e) + 8) < 4) factory41ded(g, d, ebp);
  }
  buildingEffects(g, m.u32(ebp + 0x16), (m.u16(ebp + 0x1a) - m.u16(ebp + 0x1c)) & 0xffff);
}

// 0x41f52..0x420f2: as FUN_0004106f's production with the player's item [0xf3d7b], the computer
// player's FUN_0009c3a6, the clock at (+0x20, +0x39), [0x11d739] = 2 and the chimney smoke
// FUN_000421f4 while the unit limit allows
function factory41ded(g, d, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x34) !== 0) {
    m.w16(ebp + 0xa, 0);
  } else if (m.u8(ebp + 7) === 0xff) {
    if (g.b(0xfe91e) === 0 && m.u8(m.u32(ebp + 0x1e) + 8) === 1) {
      g.setb(0x1fb7d8, 0);
      m.w8(ebp + 7, cpuChooseItem9c3a6(g, ebp));
    } else if (!(m.u8(ebp + 6) & 1)) {
      m.w8(ebp + 7, g.w(0xf3d7b) & 0xff); // FUN_00026ace = CLC
    }
    productionTime(g, ebp); // FUN_000416a1: the instructions of FUN_00041710
    m.w8(ebp + 6, m.u8(ebp + 6) | 1);
    if (m.u8(ebp + 7) === 0xff) return;
  }
  if (m.u16(ebp + 0x34) !== 0) {
    if ((g.w(0xf3d07) & 2) === 0) return;
    clockText(g, d, ebp, 0x20, 0x39, 0);
    return;
  }
  m.w8(ebp + 6, m.u8(ebp + 6) | 1);
  if (g.b(0x133000) !== 0) g.setb(0x11d739, 2);
  productionClock(g, d, ebp, 0x20, 0x39);
  if (!unitLimit(g, ebp)) smoke421f4(g, ebp);
  const rate = productionRate(g, ebp, 0x41ca9);
  g.setd(0xf4138, rate);
  if (rate === 0) return;
  if (g.b(0xfe91b) !== 0) m.w8(ebp + 0x12, (m.u8(ebp + 0x12) + 1) & 7);
  const bx = (rate - 0x1b) & 0xffff;
  m.w16(ebp + 0xa, m.u16(ebp + 0xa) - 1);
  if (!(s16(bx) < m.s16(ebp + 0xa))) m.w16(ebp + 0xa, -m.u16(ebp + 0xa));
  const saved = g.d(0xf4138);
  const blocked = productionBlocked(g, ebp, m.u8(ebp + 7));
  g.setd(0xf4138, saved);
  if (blocked) return;
  const v = (m.u32(ebp + 0x22) - g.d(0xf4138)) | 0;
  m.w32(ebp + 0x22, v >>> 0);
  if (v >= 0) return;
  productionDoneVehicle(g, ebp);
}

// 0x42078: the vehicle is done: its time again (FUN_000416a1: +0x22 is not zeroed first), the
// "made" countdown +0x34 = 0x44, the vehicle (FUN_0004236f), then the next item: a placed gun
// ([0x1fb7d8]) or the computer player's choice FUN_0009c3a6, else the same item again unless the gun
// limit refuses it (then none) [static]
function productionDoneVehicle(g, ebp) {
  const m = g.m;
  productionTime(g, ebp);
  m.w16(ebp + 0x34, 0x44);
  const team = m.u8(m.u32(ebp + 0x1e) + 8);
  const eax = m.u8(ebp + 7) | (team << 8);
  const esi = S(0xd6120) + ((0x4a * m.u8(ebp + 4)) & 0xffff); // the handler lookup's ESI [approx] for a building drawn this pass (the blitter's ESI)
  produceVehicle(g, ebp, eax, esi); // PUSHAD/POPAD
  if (g.b(0x1fb7d8) !== 0) { // 0x4216b
    g.setd(0x17e72c, g.d(0x17e72c) + m.u32(ebp + 0x2a));
    const al = cpuChooseItem9c3a6(g, ebp);
    g.setb(0x1fb7d8, 0);
    m.w8(ebp + 7, al);
    return;
  }
  m.w32(ebp + 0x2a, 0);
  if (g.b(0xfe91e) === 0 && team === 1) {
    m.w8(ebp + 7, cpuChooseItem9c3a6(g, ebp));
    return;
  }
  const al = m.u8(ebp + 7);
  if (al !== 0xff && !gunCheck(g, ebp, al)) return; // 0xf4138 kept (PUSH/POP)
  m.w8(ebp + 7, 0xff);
  m.w32(ebp + 0x22, 0);
  m.w16(ebp + 0xa, 0);
}

// FUN_0004236f: the vehicle of item AL for team AH leaves building EBP at (+0x17, +0x20): as
// FUN_00041aa6 (a gun class goes to FUN_000424eb), but a single vehicle: it is announced
// (FUN_0003e964, EAX = the building) for the local team and walks to (x + 0x17 + 8, y + 0x20 + 0x38)
function produceVehicle(g, ebp, eax, esi) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  g.setb(0x1fb7d8, 0);
  const al = eax & 0xff, ah = (eax >> 8) & 0xff;
  const base = g.d(0xf3f94);
  const rec = (((al * 0x52) >>> 0) + base + 0x4650) >>> 0;
  const kind = (((0x2c * m.u8(rec + 0x1c)) & 0xffff) + base) >>> 0;
  const wpn = (((0x2a * m.u8(kind + 0x22)) & 0xffff) + base + 0x55f0) >>> 0;
  if (g.b(0x132faa + m.u8(wpn + 1)) !== 0) {
    if (gunFinished(g, ebp, al)) g.setb(0x1fb7d8, 1); // FUN_000424eb
    return;
  }
  if (g.b(0x10d43d + ah) !== 0xff) return;
  g.setw(0xf3f43, (m.u16(ebp) + 0x17) & 0xffff);
  g.setw(0xf3f45, (m.u16(ebp + 2) + 0x20) & 0xffff);
  g.setb(0xff20a, ah);
  g.setb(0xff209, (ah * 0x78) & 0xff);
  g.setb(0xff37b, 1);
  const ok = spawnProduced(g, esi, eax);
  g.setb(0xff37b, 0);
  if (!ok) return;
  const u = S(0x162e54) + ((0xb8 * m.u8(g.d(0xf3f7c) + 0x13)) & 0xffff);
  if ((team3(m, ebp)) === g.b(0xfe91d)) madeMessage(g, ebp, u);
  g.setb(0x134e88, 1);
  g.setb(0xff210, 1);
  g.setd(0xf4048, u);
  g.setw(0xf3e0f, (g.w(0xf3f43) + 8) & 0xffff);
  g.setw(0xf3e11, (g.w(0xf3f45) + 0x38) & 0xffff);
  g.setw(0xf3e13, 4);
  setOrderCursor(g, u, 0xabb);
  issueCommand(g);
  g.setb(0x134e88, 0);
  m.w8(u + 0x98, m.u8(u + 0x98) | 0x10);
}
const team3 = (m, ebp) => m.u8(m.u32(ebp + 0x1e) + 8) & 3;

// FUN_000421f4: chimney smoke (+0x13 counts down; at 0 reloaded with (randAlt & 3) + 8)
function smoke421f4(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x13) !== 0) { m.w8(ebp + 0x13, m.u8(ebp + 0x13) - 1); return; }
  m.w8(ebp + 0x13, ((randAlt(g) & 3) + 8) & 0xff);
  smoke(g, (m.u16(ebp) + 0x22) & 0xffff, (m.u16(ebp + 2) - 0xd) & 0xffff); // FUN_0002c251
}

// FUN_0009c3a6 (type 1): as FUN_0009c3f7 without its +0xc > 1000 test; the first choice from the
// tier byte +0x49 and the class list 0x1437d8 (FUN_0009c7d1)
function cpuChooseItem9c3a6(g, ebp) {
  const m = g.m;
  if (g.b(0x1fb7d8) === 0 && (m.u8(ebp + 6) & 2)) {
    const r = cpuLaterChoice(g, ebp, 0x49, 2);
    if (r !== null) return r;
  }
  m.w8(ebp + 6, m.u8(ebp + 6) | 2);
  return cpuPick(g, ebp, 0x49, S(0x1437d8), false);
}

// 0x413ca: type 2, the fort's factory record
function building413ca(g, d, ebp) {
  const m = g.m;
  g.setb(0xf3e93, 0);
  g.setd(0xf4138, 0);
  g.setd(0x1ebe00, 1);
  if (g.b(0x1dc2b7) !== 0) return;
  if (m.u16(ebp + 0x1c) === 0) return;
  g.setd(0x1ebe00, 2);
  if (m.u8(m.u32(ebp + 0x1e) + 8) >= 4) return;
  // FUN_000127ce: fort index whose position words are (x, y - 0x10); 4 if none (the CMP
  // after it overwrites the CF of the search, so a miss reads 0x10d441)
  g.setw(0x11c1c8, m.u16(ebp));
  g.setw(0x11c1ca, (m.u16(ebp + 2) - 0x10) & 0xffff);
  let ecx = 0;
  for (; ecx < 4; ecx++) {
    const px = m.u32(S(0x11c1a8) + ecx * 8);
    const py = m.u32(S(0x11c1ac) + ecx * 8);
    if (m.u16(px) === g.w(0x11c1c8) && m.u16(py) === g.w(0x11c1ca)) break;
  }
  g.setd(0x1ebe00, 3);
  if (g.b(0x10d43d + ecx) === 0) return;
  // FUN_00041cd1: hit points from the fort of the owner team
  const t = m.u8(m.u32(ebp + 0x1e) + 8) & 3;
  const src = [0xf3d2f, 0xf3d2b, 0xf3d33, 0xf3d37][t];
  m.w16(ebp + 0x1c, g.w(src));
  m.w16(ebp + 0x1a, g.w(src + 2));
  factoryProduction(g, d, ebp, 0x4a, 0x4a, 0x4151e, true);
}

export const REPLAYED = new Set([0x41ded, 0x403fe, 0x4106f]);
// FUN_0003f715 (EBP = EDI = the building): a build-up record (the first free of 0x1c4104, FUN_00025954)
// takes the building (+4), its position (+8 / +0xa), the debris list of its destruction (+0x2e of the
// building: +0, step count +0xb -> +0xc); the list's +0x10 = the building, +0x14 = 0 (shwing.js plays it)
function rebuildStart(g, ebp) {
  const m = g.m;
  cover('rebuildStart');
  const esi = freeShwing(g);
  if (esi === null) return;
  m.w32(esi + 4, ebp);
  const list = m.u32(ebp + 0x2e);
  m.w16(esi + 8, m.u16(ebp));
  m.w16(esi + 0xa, m.u16(ebp + 2));
  m.w32(esi, list);
  m.w8(esi + 0xc, m.u8(list + 0xb));
  m.w32(list + 0x10, ebp);
  m.w16(list + 0x14, 0);
}

export function drawBuildings(g) {
  const m = g.m;
  countArmedUnits(g);
  for (let t = 0; t < 4; t++) g.setb(0x133001 + t, regionShare(g, t));
  resetBuildingLists(g);
  const d = new Draw(g);
  // the draw calls of the handlers the renderer replays (src/render/playfield.js drawBuildings):
  // building index -> [[0, AX, BX, CX] sprite | [1, slot] colour], in the order drawn this pass
  g.buildingDraws = new Map();
  for (let i = 0; i < 0x23; i++) {
    const ebp = S(0x17c0d8) + i * 0x50;
    if (m.u8(ebp + 4) === 0xff) continue;
    d.log = null;
    curBuilding = ebp;
    if (m.u16(ebp + 0x1c) === 0 && m.u32(ebp + 0x45) !== 0xffffffff) {
      const rate = repairRate(g);
      if ((m.u16(ebp + 0x45) % (rate * 0x1e)) === 0) releaseSlots(g, m.u32(ebp + 0x3c)); // 0x3f153: FUN_00025682
      const v = (m.u32(ebp + 0x45) - repairRate(g)) | 0;
      m.w32(ebp + 0x45, v >>> 0);
      if (v < 0) { // 0x3f1bd: the building is rebuilt: its build-up animation (FUN_0003f715), the next countdown
        rebuildStart(g, ebp);
        const r = m.u16(ebp + 0x49);
        m.w32(ebp + 0x45, r === 0xffff ? 0xffffffff : ((((r * 0x11) & 0xffff) * 0x64) >>> 0));
      }
    }
    g.setb(0x115e5a, m.u8(m.u32(ebp + 0x1e) + 8));
    if (m.u16(ebp + 0x1c) !== 0 && g.d(0x1c5420) === 0 && m.u16(ebp + 0x1a) !== m.u16(ebp + 0x1c)) {
      const fortRec = m.u8(ebp + 4) === 2;
      if (g.b(0xfe91e) !== 0 && (fortRec || m.u32(ebp + 0x45) !== 0xffffffff)) {
        g.unsupported(0x3f246, 'multiplayer building repair');
      }
    }
    if (g.b(0xfe91e) === 0 && m.u8(m.u32(ebp + 0x1e) + 8) === 1) {
      if (m.u16(ebp + 0x1c) === 0) {
        const edi = g.d(0x132890);
        m.w32(edi, ebp);
        g.setd(0x132890, edi + 4);
      } else if (m.s16(ebp + 0x1a) > m.s16(ebp + 0x1c)) {
        const edi = g.d(0x13288c);
        m.w32(edi, ebp);
        g.setd(0x13288c, edi + 4);
      }
    }
    const c = (m.u16(ebp + 0x34) - 1) & 0xffff;
    m.w16(ebp + 0x34, c & 0x8000 ? 0 : c);
    const h = (m.u32(S(0xd6120) + ((m.u8(ebp + 4) * 0x4a) & 0xffff) + 0x3a) - S(0x10000) + 0x10000) >>> 0;
    if (REPLAYED.has(h)) { d.log = []; g.buildingDraws.set(i, d.log); }
    switch (h) {
      case 0x40c02: building40c02(g, d, ebp); break;
      case 0x413ca: building413ca(g, d, ebp); break;
      case 0x4106f: building4106f(g, d, ebp); break;
      case 0x41ded: building41ded(g, d, ebp); break;
      case 0x403fe: building403fe(g, d, ebp); break;
      case 0x69ae2: break; // types 3, 5, 6: RET
      case 0x42612: break; // type 7: RET
      default: g.unsupported(h, `building type ${m.u8(ebp + 4)} handler`);
    }
    buildingDigits(g, ebp);
    if (g.b(0xff376) !== 0) g.unsupported(0x3f4f1, 'building debug bars');
  }
  d.done();
}

// 0x3f37b..0x3f4e1: rebuild/production timer as digits (formatted only)
function buildingDigits(g, ebp) {
  const m = g.m;
  let eax;
  if (g.b(0x1dc2b7) !== 0) {
    if (m.u16(ebp + 0x49) === 0xffff) return;
    g.setb(0x115e5a, 0);
    const p = (m.u16(ebp + 0x49) * 0x11) >>> 0;
    eax = ((p & 0xffff) * 0x64) >>> 0;
  } else {
    if (g.b(0x115e54) === 0) return;
    eax = m.u32(ebp + 0x45);
    if (eax === 0xffffffff || eax & 0x80000000) return;
  }
  const secs = Math.floor(Math.floor(eax / repairRate(g)) / 0x11);
  const q = Math.floor(secs / 0x3c);
  const r = secs % 0x3c;
  const ax = s16((m.u16(ebp) - g.w(0xf3f60) + 0x10) & 0xffff);
  const bx = s16((m.u16(ebp + 2) - g.w(0xf3f64) + 0x28) & 0xffff);
  const inBox = (x, y) => x >= 0 && y >= 0 && x < 0x100 && y < 0xaa;
  if (inBox(ax, bx)) digits69c7e(g, q, 1);
  if (inBox(s16((ax + 0x10) & 0xffff), bx)) digits69c7e(g, r & 0x7f, 2);
}


// sprite-list capacity test used by the list producers (e.g. 0x2b81a): EDI is the local
// write pointer; a full list sets 0x1c4c6c
function listFull(g, edi) {
  if (g.b(0x1c4c6c) !== 0 || (edi | 0) >= S(0xf55f8) || !((g.d(0xf401c) | 0) < S(0xf68ba))) {
    cover(g.b(0x1c4c6c) !== 0 ? 'draw:listOverflowFlag' : 'draw:listFull');
    g.setb(0x1c4c6c, 1);
    return true;
  }
  return false;
}

// FUN_0002b772 draw_flags: flag poles (64 records of 6 bytes at 0x17fbd4: x, y, team, raise
// counter +5 running 1..0xa / 0xc..0x11, 0xff = up) and the fort flags (positions
// 0x10cdbe.. from the fort corners, owner bytes 0x10d43d..) as pairs of sprite-list entries
export function drawFlags(g) {
  const m = g.m;
  let edi = g.d(0xf4010);
  if (g.d(0xf3f68) !== 0) {
    if (!((g.d(0xf3f68) | 0) < 0x10)) return;
  } else {
    const ax = (g.w(0xf3f60) - 0x10) & 0xffff;
    const cx = (g.w(0xf3f60) + g.w(0xf4104)) & 0xffff;
    const bx = (g.w(0xf3f64) - 0x10) & 0xffff;
    const dx = (g.w(0xf3f64) + g.w(0xf4108)) & 0xffff;
    let esi = S(0x17fbd4);
    for (let n = 0x40; n > 0; n--, esi += 6) {
      if (m.u16(esi) === 0xffff) continue;
      const a = m.u8(esi + 5);
      if (a !== 0xff && a !== 0) {
        const v = (a + 1) & 0xff;
        m.w8(esi + 5, v === 0xb || v === 0x12 ? 0xff : v);
      }
      const x = m.u16(esi);
      const y = m.u16(esi + 2);
      if (s16(ax) > s16(x) || s16(bx) > s16(y) || s16(cx) < s16(x) || s16(dx) < s16(y)) continue;
      if (listFull(g, edi)) continue;
      const sxv = (x - g.w(0xf3f60)) & 0xffff;
      m.w16(edi, sxv);
      m.w16(edi + 8, sxv);
      const syv = (y - g.w(0xf3f64) + 0x20) & 0xffff;
      m.w16(edi + 2, syv);
      m.w16(edi + 0xa, syv - 0x30);
      let spr = (g.w(0xf3d07) + 0x1e0) & 0xffff;
      const f = m.u8(esi + 5);
      if (f !== 0xff && f !== 0) spr = f - 1 + 0xc69;
      m.w16(edi + 4, spr);
      m.w16(edi + 0xc, spr + 4);
      let al = m.u8(esi + 4);
      if (((al << 24) >> 24) > 3) al = (al + 4) & 0xff;
      m.w8(edi + 6, al);
      m.w8(edi + 0xe, al);
      m.w8(edi + 7, 0xe0);
      m.w8(edi + 0xf, 0x10);
      edi += 0x10;
    }
  }
  // 0x2b8c8: fort flags
  const ax = (g.w(0xf3f60) - 0x20) & 0xffff;
  const cx = (g.w(0xf3f60) + g.w(0xf4104)) & 0xffff;
  const bx = (g.w(0xf3f64) - 0x10) & 0xffff;
  const dx = (g.w(0xf3f64) + g.w(0xf4108)) & 0xffff;
  g.setw(0x10cdbe, g.w(0xf3d1f) + 0x53);
  g.setw(0x10cdc0, g.w(0xf3d21) + 0x1b);
  g.setw(0x10cdc2, g.w(0xf3d1b) + 0x53);
  g.setw(0x10cdc4, g.w(0xf3d1d) + 0x1b);
  g.setw(0x10cdc6, 0xffff);
  g.setw(0x10cdca, 0xffff);
  if (g.sw(0xf3d7f) >= 3) {
    g.setw(0x10cdc6, g.w(0xf3d23) + 0x53);
    g.setw(0x10cdc8, g.w(0xf3d25) + 0x1b);
    if (g.sw(0xf3d7f) >= 4) {
      g.setw(0x10cdca, g.w(0xf3d27) + 0x53);
      g.setw(0x10cdcc, g.w(0xf3d29) + 0x1b);
    }
  }
  const forts = [[0x10d43d, 0x10cdbe, 0x4d2, false], [0x10d43e, 0x10cdc2, 0x4d6, false],
    [0x10d43f, 0x10cdc6, 0x4de, true], [0x10d440, 0x10cdca, 0x4e2, true]];
  for (const [flag, pos, base, opt] of forts) {
    if (listFull(g, edi)) continue;
    if (g.b(flag) === 0) continue;
    if (opt && g.w(pos) === 0xffff) continue;
    const px = g.w(pos);
    const py = g.w(pos + 2);
    if (s16(ax) > s16(px) || s16(bx) > s16(py) || s16(cx) < s16(px) || s16(dx) < s16(py)) continue;
    const sxv = (px - g.w(0xf3f60)) & 0xffff;
    m.w16(edi, sxv);
    m.w16(edi + 8, sxv);
    const syv = (py - g.w(0xf3f64)) & 0xffff;
    m.w16(edi + 2, syv);
    m.w16(edi + 0xa, syv - 0x23);
    m.w16(edi + 4, g.w(0xf3d07) + base);
    m.w16(edi + 0xc, g.w(0xf3d07) + 0x4da);
    m.w16(edi + 6, 0);
    m.w16(edi + 0xe, 0x3000);
    edi += 0x10;
  }
  g.setd(0xf4010, edi);
}


// FUN_00049b5e draw_objects (+ 0x49b93): 200 object records of 0x28 bytes at 0x1b188c. Per
// live object: countdown +0x1f, the frame (+0x12 += +0x22, stopping at 0 or 4, on passes with
// 0xfe91b clear), the death timer (0x4a097), then if in view the ground sprite drawn directly
// and the object as sprite-list entries (special kinds: 0x1748 with 0x134ef0, the burning
// kinds of 0x49e25 with their flame entries). Gated: animated kinds wrapping (0x49f6f: RNG,
// explosions), the death timer running out (0x838df), the random smoke (0x2c251).
const OBJ_ANIMATED = new Set([0x22d, 0x1d5, 0x16cc, 0x16d0, 0x16d4, 0x16d8, 0x16de]);
const OBJ_BURNING = new Set([0x1673, 0x1637, 0x200, 0x14c5, 0x163f, 0x1638, 0x1640, 0x163c]);
export function drawObjects(g) {
  const m = g.m;
  const d = new Draw(g);
  let edi = g.d(0xf4010);
  let esi = S(0x1b188c);
  for (let n = 0xc8; n > 0; n--, esi += 0x28) {
    if (m.u16(esi) & 0x8000) continue;
    edi = drawObject(g, d, esi, edi);
  }
  g.setd(0xf4010, edi);
  d.done();
}

// FUN_0007e1e0: a smoke puff record (type 4) at (ax, bx) in the first free of the 20 at 0x17a9e0
export function puffAt(g, ax, bx) {
  const m = g.m;
  for (let n = 0, e = S(0x17a9e0); n < 0x14; n++, e += 6) {
    if (m.u16(e) !== 0xffff) continue;
    m.w16(e, ax);
    m.w16(e + 2, bx);
    m.w8(e + 4, 4);
    m.w8(e + 5, 0);
    return;
  }
}

// FUN_0002ac6c: an unbuilt bridge (flag +0xf bit 1 clear) whose box contains (ax, bx)
function bridgeBox(g, ax, bx) {
  const m = g.m;
  for (let i = 0; i < 0xc; i++) {
    const a = S(0xff3d4) + i * 0x1a;
    if (m.u16(a) === 0xffff || (m.u8(a + 0xf) & 2)) continue;
    const x = m.u16(a), y = m.u16(a + 2);
    if (s16(ax) < s16(x) || s16(ax) > s16((x + m.u16(a + 4)) & 0xffff)) continue;
    if (s16(bx) < s16(y) || s16(bx) > s16((y + m.u16(a + 6)) & 0xffff)) continue;
    return true;
  }
  return false;
}

// 0x49fc3 (the wrap of an animated object's frame): a smoke puff now and then (main RNG), then the
// object explodes where it stands: FUN_0004a03f scales the strength [0x134f57] by [0x10d4cd] % on
// a building / unbuilt bridge ([0x1c5432] = 1), FUN_00084f8f blasts critters and the other
// teams' units, and the object's +0x22 loses 8 (negative: the object is freed with a last puff)
function objectWrap(g, esi, ebp) {
  const m = g.m;
  cover('draw:objAnimatedWrap');
  if ((rand(g, 0x49fc8) & 7) === 7) puffAt(g, m.u16(esi), m.u16(esi + 2)); // 0x7e1e0
  g.setb(0x134f58, m.u8(esi + 0x26));
  const ax = m.u16(esi), bx = m.u16(esi + 2);
  let dl = g.b(0x134f57);
  g.setb(0x13c964, 0xff);
  // FUN_0004a03f
  g.setd(0x1c5432, 0);
  g.setb(0x13ad0c, 1);
  let cf = buildingAt(g, ax, bx, false) !== null; // FUN_00028e6e
  g.setb(0x13ad0c, 0);
  if (!cf) cf = bridgeBox(g, ax, bx); // FUN_0002ac6c
  if (cf) {
    g.setd(0x1c5432, 1);
    let q = Math.floor((dl * g.b(0x10d4cd)) / 100);
    if (q === 0) q = 1;
    dl = q & 0xff;
  }
  blastObject(g, ax, bx, dl, ebp);
  g.setb(0x13c96b, 0);
  g.setb(0x13c964, 0);
  if (m.u8(esi + 0x22) === 0x7f) return;
  const v = (m.u8(esi + 0x22) - 8) & 0xff;
  m.w8(esi + 0x22, v);
  if (!(v & 0x80)) return;
  const px = m.u16(esi), py = m.u16(esi + 2); // 0x4a025
  m.w16(esi, 0xffff);
  puffAt(g, px, py);
}

function drawObject(g, d, esi, edi) {
  const m = g.m;
  const t = (m.u8(esi + 0x1f) - 1) & 0xff;
  m.w8(esi + 0x1f, t & 0x80 ? 0 : t);
  let ebp = m.u32(esi + 4);
  const base = m.u16(ebp);
  if (base === 0x145f) return edi;
  if (listFull(g, edi)) return edi;
  if (g.b(0xfe91b) === 0) {
    if (OBJ_ANIMATED.has(base)) {
      cover('draw:objAnimated');
      // 0x49f6f
      if (base === 0x22d || base === 0x16d8 || base === 0x16de) {
        const v = m.u8(esi + 0x12) + 1;
        m.w8(esi + 0x12, v);
        if ((v & 0xff) >= 6) { m.w8(esi + 0x12, 0); objectWrap(g, esi, ebp); }
      } else {
        const v = (m.u8(esi + 0x12) + 1) & 3;
        m.w8(esi + 0x12, v);
        if (v === 0) objectWrap(g, esi, ebp);
      }
    } else {
      const v = (m.u8(esi + 0x12) + m.u8(esi + 0x22)) & 0xff;
      m.w8(esi + 0x12, v);
      if (v === 0 || v === 4) m.w8(esi + 0x22, 0);
    }
  }
  // 0x4a097: death timer
  if (m.u16(esi + 0x23) !== 0) {
    m.w16(esi + 0x23, m.u16(esi + 0x23) - 1);
    if (m.u16(esi + 0x23) === 0) {
      // 0x4a0a4: the object damages objects where it stands (FUN_000838df with strength 0x50 at +1, +1;
      // [0x13c967] = [0x134f12] = 1 around it) and is freed (STC: the entry is skipped)
      g.setb(0x13c967, 1);
      g.setb(0x134f12, 1);
      objectDamage(g, (m.u16(esi) + 1) & 0xffff, (m.u16(esi + 2) + 1) & 0xffff, 0x50, ebp); // FUN_000838df
      g.setb(0x13c967, 0);
      g.setb(0x134f12, 0);
      m.w16(esi, 0xffff);
      return edi;
    }
  }
  const x = (m.u16(esi) - g.d(0xf3f60)) | 0;
  if (x <= -0x20 || x >= (g.d(0xf4104) | 0)) return edi;
  const y = (m.u16(esi + 2) - g.d(0xf3f64)) | 0;
  if (y <= -0x20 || y >= (g.d(0xf4108) | 0)) return edi;
  if (OBJ_ANIMATED.has(m.u16(m.u32(esi + 4)))) cover(g.b(0xfe91b) === 0 ? 'draw:objAnimatedInViewTick' : 'draw:objAnimatedInView');
  m.w16(edi, x);
  m.w16(edi + 2, y);
  ebp = m.u32(esi + 4);
  const cx = m.u16(ebp + 0x16);
  if (cx !== 0xffff) d.sprite(0xf42ec, cx >= 0xb7c && cx <= 0xb80 ? x + 2 : x, y, cx);
  const spr = (((m.u8(esi + 0x12) + m.u8(esi + 0x21)) & 0xff) + m.u16(ebp)) & 0xffff;
  if (spr === 0x1e0) return edi;
  m.w16(edi + 4, spr);
  if (g.b(0x134ef0) === 1 && m.u16(ebp) === 0x1748) return object1748(g, esi, ebp, edi);
  if (m.u8(esi + 0xd) & 0x20) {
    m.w16(edi + 6, (m.u8(esi + 0xd) >> 1) & 0xf);
    if (OBJ_BURNING.has(spr)) return objectBurning(g, esi, edi, spr);
    return edi + 8;
  }
  const al = m.s8(ebp + 0x13);
  m.w16(edi + 2, m.u16(edi + 2) - al);
  m.w16(edi + 6, ((al & 0xff) << 8) | 0xff);
  return edi + 8;
}

// 0x49d73: object 0x1748 while 0x134ef0 = 1, three entries (the third from table 0x1dc287)
function object1748(g, esi, ebp, edi) {
  const m = g.m;
  const al = m.s8(ebp + 0x13);
  m.w16(edi + 2, m.u16(edi + 2) - al);
  m.w16(edi + 6, ((al & 0xff) << 8) | 0xff);
  m.w16(edi + 8, m.u16(edi) + 1);
  m.w16(edi + 0xa, m.u16(edi + 2) + 8);
  m.w16(edi + 0xc, 0x124);
  regionAt(g, (m.u16(edi) + g.w(0xf3f60)) & 0xffff, (m.u16(edi + 2) + g.w(0xf3f64)) & 0xffff);
  g.setd(0xf4138, m.u8(esi + 8)); // ECX = loop counter (high bytes 0) with CL = +8
  let c = g.d(0xf4138) & 0xf;
  if (c === 4) c = 8;
  m.w8(edi + 0xe, c);
  m.w8(edi + 0xf, m.u8(edi + 7) + 2);
  m.w16(edi + 0x10, m.u16(edi) + 5);
  m.w16(edi + 0x12, m.u16(edi + 2) + 8);
  m.w16(edi + 0x14, m.u32(S(0x1dc287) + (g.d(0x1c5420) >>> 1) * 4) + 0x125);
  m.w8(edi + 0x16, 0);
  m.w8(edi + 0x17, m.u8(edi + 7) + 2);
  return edi + 0x18;
}

// 0x49e25: burning object: smoke chain record, flame and three sparks (offsets from the table
// [0x134f13 + [+0x25]*4]), scratch 0xf4138/0xf413c, a secondary random number per pass
function objectBurning(g, esi, edi, spr) {
  const m = g.m;
  g.setd(0xf4138, m.u16(edi));
  m.w16(edi + 8, m.u16(edi) - 1);
  let eax = m.u16(edi + 2);
  if (spr === 0x1637) eax += 4;
  g.setd(0xf413c, eax);
  m.w16(edi + 0xa, eax + 1);
  m.w16(edi + 0xc, g.w(0xf3d07) + 0x6f6);
  m.w16(edi + 0xe, 0xe900);
  edi += 0x10;
  m.w16(edi, g.d(0xf4138) + 8);
  m.w16(edi + 2, g.d(0xf413c) + 2);
  m.w16(edi + 4, g.b(0xfe92d) + 0x708);
  m.w16(edi + 6, 0xff00);
  edi += 8;
  let ebp = m.u32(S(0x134f13) + m.u8(esi + 0x25) * 4);
  for (const w6 of [0, 0xfe00, 0]) {
    m.w16(edi, g.d(0xf4138) + m.u32(ebp));
    m.w16(edi + 2, g.d(0xf413c) + m.u32(ebp + 2));
    m.w16(edi + 4, g.b(0xf3d07) + 0x6fa);
    m.w16(edi + 6, w6);
    ebp += 4;
    edi += 8;
  }
  if ((randAlt(g) & 0x7f) === 0) smoke(g, g.d(0xf4138) + g.d(0xf3f60) + 4, g.d(0xf413c) + g.d(0xf3f64) - 0x10); // FUN_0002c251 (PUSHAD)
  return edi;
}


// FUN_0007b882: append a sprite-list entry (AX, BX, CX, DX); CF when the list is full
export function listAppend(g, ax, bx, cx, dx) {
  const m = g.m;
  if ((cx & 0xffff) > 0x1c2a) {
    // JMP 0x64675: the fatal error "Sprite number out of range!" (code 0xd, also sets [0x658cb] = 1) [static; the registers are not tracked]
    return g.crash({ entry: 0x64675, eipWord: null, where: `sprite ${cx & 0xffff} out of range (CALL 0x64675 at 0x7b89a, [0x6592c] = the caller's return address)`, regs: { eax: null, ebx: null, ecx: null, edx: null, esi: null, edi: null, ebp: null, esp: null } });
  }
  const edi = g.d(0xf4010);
  if ((edi | 0) >= S(0xf55f8)) return true;
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 4, cx);
  m.w16(edi + 6, dx);
  g.setd(0xf4010, edi + 8);
  return false;
}

// FUN_0007d876 do_tracks: 500 records of 6 bytes at 0x17b520 (+0 x / 0xffff free, +2 y, +4
// life, +5 direction/flags). Tracks (y >= 0) are drawn directly and lose one life per pass
// with 0xfe91b clear; dust puffs (y < 0, at -y) are sprite-list entries that drift by the
// table 0x13be2c and advance their frame (+4 & 0x7f, end at 5, or 6 for set 0x532).
export function doTracks(g) {
  const m = g.m;
  const d = new Draw(g);
  const sx = () => g.w(0xf3f60);
  const sy = () => g.w(0xf3f64);
  const inView = (ax, bx) => !(s16(ax) <= -8 || s16(ax) >= s16(g.w(0xf4104)) ||
    s16(bx) <= -8 || s16(bx) >= s16(g.w(0xf4108)));
  let ebp = S(0x17b520);
  for (let n = 0x1f4; n > 0; n--, ebp += 6) {
    if (m.u16(ebp) === 0xffff) continue;
    const ax = (m.u16(ebp) - sx()) & 0xffff;
    if (m.u16(ebp + 2) & 0x8000) {
      // puff
      const bx = ((-m.u16(ebp + 2)) - sy()) & 0xffff;
      if (inView(ax, bx)) {
        let cx = -1;
        if (m.u8(ebp + 4) & 0x80 && g.w(0x13309a) !== 0xffff) cx = ((m.u8(ebp + 4) & 0x7f) + g.w(0x13309a)) & 0xffff;
        else if (g.w(0x133098) !== 0xffff) cx = (m.u8(ebp + 4) + g.w(0x133098)) & 0xffff;
        if (cx >= 0) listAppend(g, ax, bx, cx, 0xff);
      }
      if (g.b(0xfe91b) !== 0) continue;
      const t = S(0x13be2c) + m.u8(ebp + 5) * 4;
      m.w16(ebp, m.u16(ebp) + m.u16(t));
      m.w16(ebp + 2, m.u16(ebp + 2) - m.u16(t + 2));
      const bl = m.u8(ebp + 4) & 0x80;
      const al = ((m.u8(ebp + 4) & 0x7f) + 1) & 0xff;
      if (al === (g.w(0x133098) === 0x532 ? 6 : 5)) m.w16(ebp, 0xffff);
      else m.w8(ebp + 4, al | bl);
      continue;
    }
    const bx = (m.u16(ebp + 2) - sy()) & 0xffff;
    const f = m.u8(ebp + 5);
    const life = m.u8(ebp + 4);
    if (f & 0x80) {
      if (inView(ax, bx)) {
        let cx = ((f & 0x7f) + 0x72c) & 0xffff;
        const sl = (life << 24) >> 24;
        if (sl < 0x1f) cx += 2;
        else if (sl < 0x3e) cx += 1;
        d.sprite(0xf42ec, ax, bx, cx);
      }
      if (g.b(0xfe91b) !== 0) continue;
      m.w8(ebp + 4, life - 1);
      if (((life - 1) & 0xff) === 0) m.w16(ebp, 0xffff);
      continue;
    }
    if (inView(ax, bx)) {
      let ch = life >> 2;
      if (((ch << 24) >> 24) > 2) ch = 2;
      let cl = (2 - ch) & 0xff;
      const base = g.w(f & 0x40 ? 0x13be2a : 0x13be28);
      if (base !== 0xffff) {
        cl = (cl + (f & 0x40 ? f & 0x1f : f)) & 0xff;
        d.sprite(0xf42ec, ax, bx, (cl + base) & 0xffff);
      }
    }
    if (g.b(0xfe91b) !== 0) continue;
    m.w8(ebp + 4, life - 1);
    if ((life - 1) & 0x80) m.w16(ebp, 0xffff);
  }
  d.done();
}


// FUN_0004c891 set_radar_list: the radar dots (6 bytes at 0x1851c8: x, y, colour, kind; count
// 0xff36b, write pointer 0xf40c0, unit-seen flags 0x1ee486). Each of the player's radar
// buildings (type 8) shows enemy units within 0x50 * min(rate, 0x19) of it and all own units
// (0x4c905); without one, only own units (0x4ca43). Listed units get +0x87 bit 7.
export function setRadarList(g) {
  const m = g.m;
  m.fill(S(0x1ee486), 0x3c * 4, 0);
  g.setb(0xff36b, 0);
  let edi = S(0x1851c8);
  g.setb(0x1ee576, 0);
  for (let i = 0; i < 0x23; i++) {
    const ebp = S(0x17c0d8) + i * 0x50;
    if (m.u8(ebp + 4) !== 8) continue;
    const team = m.u8(m.u32(ebp + 0x1e) + 8);
    if (team !== g.b(0xfe91d)) continue;
    let r = productionRate(g, ebp, 0x41c8a);
    if (r >= 0x1a) r = 0x19;
    edi = radarAround(g, ebp, edi, team, r);
    g.setb(0x1ee576, g.b(0x1ee576) + 1);
  }
  if (g.b(0x1ee576) === 0) radarOwn(g, edi);
}

function radarUnitInMap(g, ebp) {
  const m = g.m;
  const x = m.s16(ebp + 0x2c);
  if (x > g.sw(0xf3d17) || x < 0) return false;
  const y = m.s16(ebp + 0x2e);
  if (y > g.sw(0xf3d19) || y < 0) return false;
  return true;
}

function radarKind(m, ebp) {
  const al = m.u8(ebp + 0x30);
  return al !== 4 && m.u8(ebp + 0x79) === 2 ? 0xfe : al;
}

// FUN_0004c905
function radarAround(g, bld, edi, team, range) {
  const m = g.m;
  g.setd(0xf413c, Math.imul(range * 0x50, range * 0x50) >>> 0);
  g.setd(0xf40c0, edi);
  let ebp = S(0x162e54);
  for (let ch = 0; ch < 0xf0; ch++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (!radarUnitInMap(g, ebp)) continue;
    if ((m.u8(ebp + 0x31) & 3) !== team) {
      const dx = s16((m.u16(bld) - m.u16(ebp + 0x2c)) & 0xffff);
      const dy = s16((m.u16(bld + 2) - m.u16(ebp + 0x2e)) & 0xffff);
      const d2 = (Math.imul(dx, dx) + Math.imul(dy, dy)) >>> 0;
      if (d2 > g.d(0xf413c)) continue;
    }
    if (g.b(0x1ee486 + ch) !== 0) continue;
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x80);
    const p = g.d(0xf40c0);
    m.w16(p, m.u16(ebp + 0x2c));
    m.w16(p + 2, m.u16(ebp + 0x2e));
    let c;
    if ((m.u8(ebp + 0x31) & 3) === g.b(0xfe91d) && (g.d(0xf3f78) & 1) === 0 && m.u8(ebp + 0x67) & 0x80) c = 0x3f;
    else c = (((m.u8(ebp + 0x62) & 3) << 4) + 0x1a) & 0xff;
    m.w8(p + 4, c);
    m.w8(p + 5, radarKind(m, ebp));
    g.setd(0xf40c0, p + 6);
    g.setb(0xff36b, g.b(0xff36b) + 1);
    g.setb(0x1ee486 + ch, 1);
  }
  return g.d(0xf40c0);
}

// FUN_0004ca43
function radarOwn(g, edi) {
  const m = g.m;
  g.setd(0xf40c0, edi);
  let ebp = S(0x162e54);
  for (let ch = 0; ch < 0xf0; ch++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if ((m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) continue;
    if (!radarUnitInMap(g, ebp)) continue;
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 0x80);
    if (g.b(0x1ee486 + ch) !== 0) continue;
    const p = g.d(0xf40c0);
    m.w16(p, m.u16(ebp + 0x2c));
    m.w16(p + 2, m.u16(ebp + 0x2e));
    m.w8(p + 4, g.b(0x1074c7 + (m.u8(ebp + 0x62) & 3)));
    m.w8(p + 5, radarKind(m, ebp));
    g.setd(0xf40c0, p + 6);
    g.setb(0xff36b, g.b(0xff36b) + 1);
    g.setb(0x1ee486 + ch, 1);
  }
}

register(0x6730a, radarScroll);
register(0x67a5c, scrollScreen);
register(0x69bf5, printSyncs);
register(0x1b063, showSpeed);
register(0x4d580, printConfCursor);
register(0x6a3ee, displaySprmem);
register(0x3c257, doScr);
register(0x2b472, drawMarkers);
register(0x4c891, setRadarList);
register(0x7d876, doTracks);
register(0x49b5e, drawObjects);
register(0x2b772, drawFlags);
register(0x3f0a3, drawBuildings);
register(0x2a649, drawBridges);
register(0x3efca, drawBuildingShad);
register(0x495ea, drawSquashedRobots);
register(0x274a6, printMadeGunsList);
register(0x27333, printHardwareManufactured);
register(0x698d7, () => {}); // draw_edit_bar: RET
register(0x9a100, () => {}); // show_attack_ratio: RET
register(RET_STUB, () => {}); // SVGA [0xf435c] restore_barbit, [0xf4368] restore_all_bar, [0xf436c]
