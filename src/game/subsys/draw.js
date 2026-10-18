// Main-loop drawing subsystems: their memory/state effects (static addresses in comments).
// Pixels are produced by src/render/playfield.js from the game state; here each routine
// reproduces every write the original makes outside the frame buffer: counters, scratch
// globals, the sprite list, the drawing globals of the sprite core (remap, clip, SVGA bank,
// the code-object locals of FUN_0003cf5a), through Playfield + commitDrawState() like
// do_sprite_list (src/game/subsys/unitsprites.js).
import { S } from '../memory.js';
import { register } from '../pass.js';
import { randAlt } from '../core.js';
import { Playfield, MemorySprites } from '../../render/playfield.js';
import { Framebuffer } from '../../render/framebuffer.js';

export const s16 = (v) => (v << 16) >> 16;
const SCRATCH_FB = new Framebuffer(); // pixels are discarded

// Static targets of the video driver entries that are the sprite core (0x3cf5a and its
// thunks 0x3d415/0x3d41a/0x3d41f)
const SPRITE_CORE = new Set([0x3cf5a, 0x3d415, 0x3d41a, 0x3d41f]);
export const RET_STUB = 0x69ae2; // SVGA [0xf436c]/[0xf435c]/[0xf4368]: a bare RET

export const codeTarget = (g, ptr) => (g.d(ptr) - S(0x10000) + 0x10000) >>> 0;

// Drawing context: a Playfield seeded from memory whose draw state is written back by
// done() (commitDrawState). Every blit goes through the driver pointer the original calls.
export class Draw {
  constructor(g) {
    this.g = g;
    const pf = new Playfield(g.m, new MemorySprites(g), { strict: g.strict });
    pf.g = g;
    pf.initState();
    this.pf = pf;
  }
  // CALL [ptr] with AX, BX, CX
  sprite(ptr, ax, bx, cx) {
    const t = codeTarget(this.g, ptr);
    if (!SPRITE_CORE.has(t)) {
      this.g.unsupported(ptr, `video driver entry -> 0x${t.toString(16)}`);
      return;
    }
    this.pf.blit(SCRATCH_FB, ax & 0xffff, bx & 0xffff, cx & 0xffff);
  }
  // CALL [0xf44dc + slot*4]
  colour(slot) {
    this.pf.setColour(slot);
  }
  done() {
    this.pf.commitDrawState();
  }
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
  if (cx === 0) g.unsupported(0x69ca7, 'LOOP with ECX = 0');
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
  if (cx === 0) g.unsupported(0x69d23, 'LOOP with ECX = 0');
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
  if (cx === 0) g.unsupported(0x69d93, 'LOOP with ECX = 0');
  for (let n = cx; n > 0; n--) {
    g.m.w8(edi--, 0x30 + (v % 10));
    v = Math.floor(v / 10);
  }
  if (g.b(0x1ef16e) !== 0) g.m.w8(edi, 0x2d);
}

// FUN_00044211 (SVGA): text at (AX, BX) in the VGA planar font; with [0xf436c] = RET the
// SVGA path only stores the position (the character loop has no drawing left)
export function text44211(g, ax, bx) {
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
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
  const d = new Draw(g);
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
// Only the x offset 0 variant (0x3b51c/0x3b5c3/0x3b618/0x3bfe5) is translated.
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
  pf.selectBank(g.d(0x131365)); // CALL 0x37bb1 with EAX = [0x131365]
  const variant = (g.w(0xf3f60) & 0xf) >> 2;
  const ptrs = SCR_VARIANTS[variant];
  for (let i = 0; i < 4; i++) g.setd(0x132455 + 4 * i, S(ptrs[i]));
  if (variant !== 0) g.unsupported(0x3c2ae, `terrain x offset ${variant * 4}`);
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
// paths, the timer digits. Gated: production completion / choice of the next item (0x41710,
// 0x41aa6, 0x9c3f7, 0x9c451, 0x26ace), the destroyed-building rebuild (0x25682, 0x3f715),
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
  if (bl === 0) { g.unsupported(0x41d94, 'DIV BL by zero'); return 0; }
  const q = Math.floor((100 * bh) / bl);
  if (q > 0xff) { g.unsupported(0x41d94, 'DIV BL overflow'); return 0; }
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
function productionRate(g, ebp, site) {
  const m = g.m;
  const div = m.u16(ebp + 0x1a);
  if (div === 0) { g.unsupported(site, 'DIV by zero'); return 0; }
  const pct = Math.floor((100 * m.u16(ebp + 0x1c)) / div);
  if (pct > 0xffff) { g.unsupported(site, 'DIV overflow'); return 0; }
  const cl = g.b(0x133001 + (m.u8(m.u32(ebp + 0x1e) + 8) & 3));
  const q = Math.floor(((pct & 0xff) * cl) / 100);
  if (q > 0xff) { g.unsupported(site, 'DIV BL overflow'); return 0; }
  return q;
}

// FUN_000421ae + FUN_00027083: clock "M:SS" of ECX seconds at (AX, BX) + building - scroll;
// minutes/seconds kept in 0x13d78f/0x13d793, the string in 0x1a4208
function clockText(g, d, ebp, ax, bx, ecx) {
  const m = g.m;
  const v = ecx & 0xffff;
  const q = Math.floor(v / 60);
  if (q > 0xff) { g.unsupported(0x421b5, 'DIV BL overflow'); return; }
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
    if (v & 0x80000000) { g.unsupported(0x4219d, 'negative production counter (DIV overflow)'); return; }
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
      if (spr === 0x6f6 && (randAlt(g) & 0x1f) === 0) g.unsupported(0x82c08, 'smoke spawn FUN_0002c251');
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
    g.unsupported(0x82c83, 'building effect spawn (FUN_00082e0c, FUN_0002c251)');
  }
}

// FUN_00027922: CF = item AL is a gun (its weapon class is 2, 4, 5 or 6); keeps the item
// record in 0xf413c
function isGun(g, al) {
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
    if (q > 0xff) { g.unsupported(0x49403, 'DIV BL overflow'); return 0; }
    if (q !== 5 && q !== 0x15 && q !== 0x16 && q !== 0x17) continue;
    if (regionAt(g, m.u16(edi), m.u16(edi + 2)) === g.d(0x10cd5e)) g.setd(0x10cd62, g.d(0x10cd62) + 1);
  }
  return (g.d(0x10cd62) + g.d(0xf4138)) >>> 0;
}

// FUN_0002776f: CF = building EBP may not produce item AL now: unit limit (0x276bf: team's
// armed units + queued items >= [0x17e730], or fewer than 7 free unit slots), else for a
// gun 4 guns already in the region (0x27741 -> 0x27748)
function productionBlocked(g, ebp, al) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x276ec, 'multiplayer unit limit'); return true; }
  const team = m.u8(m.u32(ebp + 0x1e) + 8);
  const dl = (g.b(0xfe934 + team) + queuedItems(g, team)) & 0xff;
  if (!(dl < g.b(0x17e730))) return true;
  let free = 0;
  let u = S(0x162e54);
  let ok = false;
  for (let i = 0; i < 0xf0; i++, u += 0xb8) {
    if (m.u8(u + 0x31) & 4) continue;
    if (++free === 7) { ok = true; break; }
  }
  if (!ok) return true;
  if (!isGun(g, al)) return false;
  // 0x27748
  const saved = m.u8(ebp + 7);
  m.w8(ebp + 7, 0xff);
  const n = gunsInRegion(g, m.u8(m.u32(ebp + 0x1e) + 8) & 3, m.u32(ebp + 0x1e));
  m.w8(ebp + 7, saved);
  return (n | 0) >= 4;
}

// the production step shared by 0x4106f (0x41235..) and 0x413ca (0x4151e..): rate into
// 0xf4138, the wobble word +0xa, the counter +0x22 -= rate unless blocked
function productionStep(g, ebp, site) {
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
  g.unsupported(site, 'production complete (0x41710, 0x41aa6, next item)');
  return 'done';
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
        if (m.u8(ebp + 0x15) === 0) g.unsupported(0x40c5f, 'FUN_00046371 (speech)');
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
  if (g.b(0x13446b) !== 0) g.unsupported(0x40f92, 'building top cycle sound (0x82d00, 0x456fe)');
}

// 0x4106f: type 4 (factory)
function building4106f(g, d, ebp) {
  const m = g.m;
  g.setb(0xf3e93, 0);
  g.setb(0x133000, 0);
  const ax = s16((m.u16(ebp) - g.w(0xf3f60)) & 0xffff);
  const bx = s16((m.u16(ebp + 2) - g.w(0xf3f64)) & 0xffff);
  if (!(ax > s16(g.w(0xf4104)) || bx > s16(g.w(0xf4108)) || ax <= -0x40 || bx <= -0x70)) {
    g.unsupported(0x410c1, 'factory 0x4106f in view');
    return;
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

// 0x41199.. / 0x4144a..: production state of a factory; the clock at (ax, bx)
function factoryProduction(g, d, ebp, ax, bx, site, fort = false) {
  const m = g.m;
  if (m.u16(ebp + 0x34) !== 0) {
    m.w16(ebp + 0xa, 0);
  } else if (m.u8(ebp + 7) === 0xff) {
    g.unsupported(site, 'factory without an item: choose the next one (0x9c3f7/0x9c451/0x26ace, 0x41710)');
    return;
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
  const r = productionStep(g, ebp, site);
  if (fort) g.setd(0x1ebe00, r === 'idle' ? 9 : r === 'blocked' ? 0xa : 0xb);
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

export function drawBuildings(g) {
  const m = g.m;
  countArmedUnits(g);
  for (let t = 0; t < 4; t++) g.setb(0x133001 + t, regionShare(g, t));
  resetBuildingLists(g);
  const d = new Draw(g);
  for (let i = 0; i < 0x23; i++) {
    const ebp = S(0x17c0d8) + i * 0x50;
    if (m.u8(ebp + 4) === 0xff) continue;
    if (m.u16(ebp + 0x1c) === 0 && m.u32(ebp + 0x45) !== 0xffffffff) {
      const rate = repairRate(g);
      if ((m.u16(ebp + 0x45) % (rate * 0x1e)) === 0) g.unsupported(0x3f153, 'rebuild effect FUN_00025682');
      const v = (m.u32(ebp + 0x45) - repairRate(g)) | 0;
      m.w32(ebp + 0x45, v >>> 0);
      if (v < 0) g.unsupported(0x3f1bd, 'building rebuilt (FUN_0003f715)');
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
    switch (h) {
      case 0x40c02: building40c02(g, d, ebp); break;
      case 0x413ca: building413ca(g, d, ebp); break;
      case 0x4106f: building4106f(g, d, ebp); break;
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

register(0x6730a, radarScroll);
register(0x67a5c, scrollScreen);
register(0x69bf5, printSyncs);
register(0x1b063, showSpeed);
register(0x4d580, printConfCursor);
register(0x6a3ee, displaySprmem);
register(0x3c257, doScr);
register(0x2b472, drawMarkers);
register(0x3f0a3, drawBuildings);
register(0x2a649, drawBridges);
register(0x3efca, drawBuildingShad);
register(0x495ea, drawSquashedRobots);
register(0x274a6, printMadeGunsList);
register(0x27333, printHardwareManufactured);
register(0x698d7, () => {}); // draw_edit_bar: RET
register(0x9a100, () => {}); // show_attack_ratio: RET
register(RET_STUB, () => {}); // SVGA [0xf435c] restore_barbit, [0xf4368] restore_all_bar, [0xf436c]
