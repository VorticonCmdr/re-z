// Main-loop drawing subsystems: their memory/state effects (static addresses in comments).
// Pixels are produced by src/render/playfield.js from the game state; here each routine
// reproduces every write the original makes outside the frame buffer: counters, scratch
// globals, the sprite list, the drawing globals of the sprite core (remap, clip, SVGA bank,
// the code-object locals of FUN_0003cf5a), through Playfield + commitDrawState() like
// do_sprite_list (src/game/subsys/unitsprites.js).
import { S } from '../memory.js';
import { register } from '../pass.js';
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

register(0x6730a, radarScroll);
register(0x67a5c, scrollScreen);
register(0x69bf5, printSyncs);
register(0x1b063, showSpeed);
register(0x4d580, printConfCursor);
register(0x6a3ee, displaySprmem);
register(0x3c257, doScr);
register(0x2b472, drawMarkers);
register(0x3efca, drawBuildingShad);
register(0x495ea, drawSquashedRobots);
register(0x274a6, printMadeGunsList);
register(0x27333, printHardwareManufactured);
register(0x698d7, () => {}); // draw_edit_bar: RET
register(0x9a100, () => {}); // show_attack_ratio: RET
register(RET_STUB, () => {}); // SVGA [0xf435c] restore_barbit, [0xf4368] restore_all_bar, [0xf436c]
