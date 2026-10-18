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

// Negative controls only (tests/unit/segments.test.js): false skips commitDrawState
export const DRAW_CONTROL = { commit: true };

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
  // the line drawers [0xf432c] = 0x3d673 (horizontal) and [0xf4330] = 0x3d70d (vertical):
  // AX, BX, length CX, colour DL; state effect = the SVGA bank (row window table 0x131cd1,
  // row bank 0x131371 + the carry of offset + x; straddling rows 0x131551 switch on wrap)
  hline(ax, bx, cx) {
    this.lineTarget(0xf432c, 0x3d673);
    const g = this.g;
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
  vline(ax, bx, cx) {
    this.lineTarget(0xf4330, 0x3d70d);
    const g = this.g;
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
  // CALL [0xf44dc + slot*4]
  colour(slot) {
    this.pf.setColour(slot);
  }
  done() {
    if (DRAW_CONTROL.commit) this.pf.commitDrawState();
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


// sprite-list capacity test used by the list producers (e.g. 0x2b81a): EDI is the local
// write pointer; a full list sets 0x1c4c6c
function listFull(g, edi) {
  if (g.b(0x1c4c6c) !== 0 || (edi | 0) >= S(0xf55f8) || !((g.d(0xf401c) | 0) < S(0xf68ba))) {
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
      // 0x49f6f
      if (base === 0x22d || base === 0x16d8 || base === 0x16de) {
        const v = m.u8(esi + 0x12) + 1;
        m.w8(esi + 0x12, v);
        if ((v & 0xff) >= 6) g.unsupported(0x49fbd, 'animated object frame wrap (RNG, 0x7e1e0, 0x84f8f)');
      } else {
        const v = (m.u8(esi + 0x12) + 1) & 3;
        m.w8(esi + 0x12, v);
        if (v === 0) g.unsupported(0x49fc3, 'animated object frame wrap (RNG, 0x7e1e0, 0x84f8f)');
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
      g.unsupported(0x4a0a4, 'object death timer ran out (explosion 0x838df)');
      return edi;
    }
  }
  const x = (m.u16(esi) - g.d(0xf3f60)) | 0;
  if (x <= -0x20 || x >= (g.d(0xf4104) | 0)) return edi;
  const y = (m.u16(esi + 2) - g.d(0xf3f64)) | 0;
  if (y <= -0x20 || y >= (g.d(0xf4108) | 0)) return edi;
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
  if ((randAlt(g) & 0x7f) === 0) g.unsupported(0x49f45, 'smoke spawn FUN_0002c251');
  return edi;
}


// FUN_0007b882: append a sprite-list entry (AX, BX, CX, DX); CF when the list is full
export function listAppend(g, ax, bx, cx, dx) {
  const m = g.m;
  if ((cx & 0xffff) > 0x1c2a) {
    g.unsupported(0x7b89a, `sprite ${cx & 0xffff} out of range (fatal error 0x64675)`);
    return false;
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


// ---- selection / pointer HUD ----------------------------------------------------------
// The paths below run only with a selection, a pointed unit/object, a drag box, a held
// object or a debug display. Their entry conditions and the state written before the first
// untranslated step are reproduced; the rest is gated.

// FUN_00067d72: pointer (screen) in AX/BX; 0xfe97b selects the alternative position
function pointerScreen(g) {
  if (g.b(0xfe97b) !== 0) return [g.w(0xf3d51), g.w(0xf3d53)];
  return [g.w(0xf3cdb), g.w(0xf3cdd)];
}

// FUN_000291d1: object under the map point (AX, BX): [record, type] or null; clears 0x11d769
function objectAt(g, ax, bx) {
  const m = g.m;
  ax &= 0xffff;
  bx &= 0xffff;
  let esi = S(0x1b188c);
  for (let n = 0xc8; n > 0; n--, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    if (g.b(0x11d6f0) === 0 && (m.u8(esi + 0xd) & 0x50) === 0) continue;
    if (s16(ax) < m.s16(esi) || s16(bx) < m.s16(esi + 2)) continue;
    const edi = m.u32(esi + 4);
    let edx;
    if (g.b(0x11d769) === 0) edx = (((m.u8(edi + 0x12) + 1) & 3) << 3) & 0xff;
    else edx = m.u8(edi + 0x14);
    if (s16((ax - edx) & 0xffff) > m.s16(esi)) continue;
    if (s16((bx - edx) & 0xffff) > m.s16(esi + 2)) continue;
    g.setb(0x11d769, 0);
    return [esi, edi];
  }
  g.setb(0x11d769, 0);
  return null;
}

// FUN_00078db3: unit under the pointer (live record) or null; [0xf404c] = 0x13b65c (the
// per-type box offsets, via 0x1394e8; applied by 0x78f25)
function unitAtPointer(g) {
  const m = g.m;
  g.setd(0xf404c, S(0x13b65c));
  let [ax, bx] = pointerScreen(g);
  if (s16(ax) >= s16(g.w(0xf4104))) return null;
  ax = (ax + g.w(0xf3f60)) & 0xffff;
  bx = (bx + g.w(0xf3f64)) & 0xffff;
  const si0 = (ax - 2) & 0xffff;
  const di0 = (bx - 2) & 0xffff;
  const ax0 = (ax - 0xe) & 0xffff;
  const bx0 = (bx - 0xe) & 0xffff;
  let ebp = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.u8(ebp + 0x35) === 0x12) continue;
    if (m.u8(ebp + 0x87) & 0x10) continue;
    let a = ax0, b = bx0, s = si0, d = di0;
    if (m.u8(ebp + 0x30) !== 0xff) {
      const t = (g.d(0xf404c) + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
      a = (a + m.s8(t)) & 0xffff;
      b = (b + m.s8(t + 1)) & 0xffff;
      s = (s + m.s8(t + 2)) & 0xffff;
      d = (d + m.s8(t + 3)) & 0xffff;
    }
    const ux = m.s16(ebp + 0x2c);
    const uy = m.s16(ebp + 0x2e);
    if (s16(a) > ux || s16(s) < ux || s16(b) > uy || s16(d) < uy) continue;
    return ebp;
  }
  return null;
}

// FUN_000192e2 draw_cursor_type: pointer shape and pointed unit/object (0x1dfc89, 0x1dfc8d,
// 0x1dfc91/95), pointer positions 0xf3e9b/0x11d6ec (screen) and 0x11d6f7/0x11d6e8 (map).
// Translated: no pointed unit, no selection -> the plain arrow (0x19caf); the banner hit test.
export function drawCursorType(g) {
  if (g.b(0x1cd2f6) !== 0) {
    g.setb(0x10d361, 1);
    return;
  }
  g.setd(0xf41ec, 0xffffffff);
  g.setd(0xf41f0, 0xffffffff);
  const [sx, sy] = pointerScreen(g);
  g.setw(0xf3e9b, sx);
  g.setw(0xf3e9d, sy);
  g.setw(0x11d6ec, sx);
  g.setw(0x11d6ee, sy);
  g.setd(0x11d6f7, (sx + g.w(0xf3f60)) & 0xffff);
  g.setd(0x11d6fb, (sy + g.w(0xf3f64)) & 0xffff);
  const arrow = () => {
    g.setb(0xfe974, 1);
    g.setw(0xf3d5d, 0);
    g.setw(0xf3db7, 0);
    g.setw(0xf3d5f, 0);
    g.setw(0xf3d61, 0);
  };
  if (g.d(0x11eab8) !== 0) {
    const svga = g.b(0xff352) !== 0;
    g.setw(0x11ed8b, svga ? 0xe0 : 0x40);
    g.setw(0x11ed8d, svga ? 0x188 : 0xe8);
    g.setw(0x11ed8f, 8);
    g.setw(0x11ed91, 0x11);
    const ax = s16(g.w(0x11d6ec));
    const bx = s16(g.w(0x11d6ee));
    if (!(ax < g.sw(0x11ed8b) || ax > g.sw(0x11ed8d) || bx < g.sw(0x11ed8f) || bx > g.sw(0x11ed91))) {
      arrow();
      return;
    }
  }
  if (s16(g.w(0xf3e9b)) >= s16(g.w(0xf4104)) || s16(g.w(0xf3e9d)) >= s16(g.w(0xf4108))) {
    arrow();
    return;
  }
  g.setd(0x1dfc91, 0);
  const mx = (g.w(0xf3e9b) + g.w(0xf3f60)) & 0xffff;
  const my = (g.w(0xf3e9d) + g.w(0xf3f64)) & 0xffff;
  g.setw(0x11d6e8, mx);
  g.setw(0x11d6ea, my);
  const hit = objectAt(g, mx, my);
  if (hit && g.m.u16(hit[1]) !== 0x145f) {
    g.setd(0x1dfc91, hit[0]);
    g.setb(0x1dfc95, 0x32);
  }
  g.setd(0x1dfc89, 0);
  g.setd(0x1dfc8d, 0);
  const ebp = unitAtPointer(g);
  if (ebp !== null) {
    const m = g.m;
    g.setd(0x1dfc89, ebp);
    if (m.u8(ebp + 0xa5) === 0 && !(m.u8(ebp + 0x67) & 0x40) && !unitPointerExcluded(m, ebp)) {
      g.setd(0x1dfc89, ebp);
      g.setd(0x1dfc8d, ebp);
      if ((m.u8(ebp + 0x31) & 3) === g.b(0xfe91d)) {
        if (g.w(0xf3ce1) === 0) {
          arrow();
          return;
        }
        // 0x194ad: an own unit under the pointer with a selection
        const sel = selectedUnit(g);
        if (ebp !== sel) {
          selectCursor(g); // another own unit: 0x1951a -> 0x19c83
          return;
        }
        if (m.u8(sel + 0x30) === 0x20) {
          g.unsupported(0x194c4, 'pointer over the selected unit in state 0x20');
          return;
        }
        if (m.u8(sel + 0x79) !== 2 || (m.u8(m.u32(sel + 0x10) + 0x81) & 0x7f) === 0x10 ||
          (m.u8(m.u32(sel + 0x10)) & 0x7f) === 0x10) {
          selectCursor(g);
          return;
        }
        g.unsupported(0x19cdb, 'gun cursor with path preview (0x5eefa)');
        return;
      }
    }
  }
  if (g.w(0xf3ce1) === 0) {
    arrow();
    return;
  }
  g.unsupported(0x19539, 'pointer shape with a selection');
}

// 0x19c83: the "select" pointer
function selectCursor(g) {
  g.setb(0xfe974, 1);
  g.setw(0xf3d5d, 7);
  g.setw(0xf3db7, 0xae8);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
}

// FUN_00019059 show_selected_name: counter 0x11d6e0; the name of the selected unit for 0x22
// passes after a selection (through draw_pointed_name)
export function showSelectedName(g) {
  if (g.d(0xf3f68) !== 0) return;
  g.setd(0x11d6e0, g.d(0x11d6e0) + 1);
  if (g.d(0x11d6e0) > 0x22) return;
  if (g.w(0xf3ce1) === 0) return;
  const saved = g.d(0x1dfc8d); // PUSH/POP around the call
  g.setd(0x1dfc8d, selectedUnit(g));
  drawPointedName(g);
  g.setd(0x1dfc8d, saved);
}

// FUN_000676b2: the selected unit [0xf3ce1]-1 (MUL CX: AX only)
function selectedUnit(g) {
  return S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
}

// FUN_00068cae: CF = the unit is not pointable (+0x96 = 0xfe, or state 0x24 in the sub-states
// 0x2f/0x30/0x32/0x38/0x39/0x3a, unless +0x28 = 0x2084)
function unitPointerExcluded(m, ebp) {
  if (m.u8(ebp + 0x96) === 0xfe) return true;
  if (m.u32(ebp + 0x28) === 0x2084) return false;
  if (m.u8(ebp + 0x30) !== 0x24) return false;
  const al = m.u8(m.u32(ebp + 0x10)) & 0x7f;
  return [0x32, 0x2f, 0x30, 0x3a, 0x38, 0x39].includes(al);
}

// FUN_00019098 draw_pointed_name: the unit's name (small font 0x5b9d0) centred above it and
// its rank icon 0x2ce + [+0x43] after the text; the squad record (0x1857a4) in 0xf40c0, the
// half width base in 0x11d6dc. The names "BMT"/"VTB"/"APC" (by language 0x10d44b) come from
// [0x141394]; a "Flamer" name is rewritten to "Pyros" in place (original quirk).
export function drawPointedName(g) {
  const m = g.m;
  if (g.d(0x1dfc8d) === 0) return;
  if (g.d(0xf3f68) !== 0) return;
  let ebp = g.d(0x1dfc8d);
  if (g.b(0xfe91d) !== (m.u8(ebp + 0x31) & 3) && !(m.u8(ebp + 0x87) & 0x80)) return;
  const esi = (S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0;
  if (m.u8(esi + 0x13) === 0xff) return;
  ebp = S(0x162e54) + ((0xb8 * m.u8(esi + 0x13)) & 0xffff);
  const edi = esi;
  g.setd(0xf40c0, edi);
  let eax = (m.u32(esi) + 2) >>> 0;
  const lang = g.b(0x10d44b);
  const tag = lang === 3 ? [0x4d42, 0x54] : lang === 2 ? [0x5456, 0x42] : [0x5041, 0x43];
  if (m.u16(eax) === tag[0] && m.u8(eax + 2) === tag[1]) eax = g.d(0x141394);
  if (m.u32(eax) === 0x6d616c46 && m.u16(eax + 4) === 0x7265) {
    m.w32(eax, 0x6f727950);
    m.w8(eax + 4, 0x73);
    m.w8(eax + 5, 0);
  }
  const str = eax;
  let ax = 0xfffffff6;
  let bx = 0xfffffff5;
  g.setd(0x11d6dc, 0xe);
  if (m.u8(ebp + 0x79) !== 0 && m.u8(ebp + 0x79) !== 3) {
    ax = 0xfffffff8;
    g.setd(0x11d6dc, 0x12);
  }
  const lo = (r, v) => ((r & 0xffff0000) | (v & 0xffff)) >>> 0; // 16-bit ops on AX/BX
  ax = lo(ax, ax + m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60));
  bx = lo(bx, bx + m.u16(ebp + 0x2e) - 1 - g.w(0xf3f64));
  // FUN_00019235: offsets by unit kind (table 0x11d8fd via 0x1394e8)
  if (m.u8(ebp + 0x30) !== 0xff) {
    const c = g.b(0x1394e8 + m.u8(ebp + 0x30));
    ax = lo(ax, ax + g.w(0x11d8fd + c * 4));
    bx = lo(bx, bx + g.w(0x11d8ff + c * 4));
  }
  ax = lo(ax, ax + 3);
  bx = lo(bx, bx + 2);
  const dx = (g.d(0x11d6dc) - (textWidth(g, str) >>> 1)) >>> 0;
  ax = lo(ax, ax + dx);
  const d = new Draw(g);
  smallText(d, ax, bx, str, 0x1272, 0x80); // 0x5b9d0
  const cx = (m.u8(g.d(0xf40c0) + 0x43) + 0x2ce) >>> 0;
  d.sprite(0xf42ec, g.w(0x138de1) + 2, g.w(0x138de3) + 2, cx);
  d.done();
}

// FUN_0005bba6: width of a string in the small font (advance table 0x138e02)
function textWidth(g, esi) {
  let bp = 0;
  for (;;) {
    let al = g.m.u8(esi++);
    if (al === 0x93) al = 0x6f;
    else if (al === 0x9a) al = 0x75;
    else if (al === 0x84) al = 0x61;
    if (al === 0 || al & 0x80) return bp & 0xffff;
    if (al > 0x5a) al -= 0x20;
    bp = (bp + g.b(0x138e02 + al)) & 0xffff;
  }
}

// characters FUN_0005c439 draws from extra sprites (accents, symbols): not translated
const SMALL_FONT_SPECIAL = new Set([0x84, 0x94, 0x81, 0x85, 0x83, 0x87, 0x82, 0x8a, 0x88, 0x8b, 0x8c,
  0x93, 0x96, 0xa3, 0x91, 0xa0, 0xa1, 0xa2, 0x95, 0x97, 0x92, 0x80, 0x8e, 0x99, 0x9a, 0xf8, 0xe1, 0xae,
  0xaf, 0xa8, 0xad, 0xa5, 0xa4, 0x02, 0x23, 0x24, 0x5f, 0x26, 0x7e, 0x5e, 0x5c, 0x7c, 0x9c]);

// FUN_0005bd14: text at (EAX, EBX) with the font ECX - 0x20 (0x138dcc), stopping past
// EAX + EDX (0x138dd0); character count 0x138de5, last position 0x138de1/0x138de3
function smallText(d, eax, ebx, esi, ecx, edx) {
  const g = d.g;
  const m = g.m;
  g.setb(0x138de5, 0);
  ecx = (ecx - 0x20) >>> 0;
  g.setd(0x138dcc, ecx);
  if (g.b(0x1d5b1c) !== 0) {
    if (ecx === 0x1252) {
      g.setd(0x138dcc, 0x1aeb);
      g.setb(0x1d5b1c, 2);
    } else if (ecx === 0x133f) {
      g.setd(0x138dcc, 0x1b40);
      g.setb(0x1d5b1c, 2);
    }
  }
  g.setd(0x138dd0, (edx + eax) >>> 0);
  for (;;) {
    let dl = m.u8(esi++);
    if (dl === 0) return;
    const font = g.d(0x138dcc);
    if (font === 0x12ea || font === 0x1aeb) {
      g.unsupported(font === 0x12ea ? 0x5bde3 : 0x5bdd6, `small font 0x${font.toString(16)}`);
      return;
    }
    if (font === 0x1252) {
      // FUN_0005c439
      g.setd(0x1cce99, 0);
      g.setd(0x1d59bd, 0);
      if (SMALL_FONT_SPECIAL.has(dl)) {
        g.unsupported(0x5c44d, `small font special character 0x${dl.toString(16)}`);
        return;
      }
    }
    if (((dl << 24) >> 24) > 0x5a) dl -= 6;
    d.sprite(0xf42ec, eax, ebx, (dl + g.d(0x138dcc)) & 0xffff);
    g.setw(0x138de5, g.w(0x138de5) + 1);
    const adv = g.b(0x138e02 + dl);
    eax = (eax + adv) >>> 0;
    if (g.b(0x1d5b1c) === 2) eax = (eax + adv) >>> 0;
    g.setw(0x138de1, eax);
    g.setw(0x138de3, ebx);
    if (!((eax | 0) < (g.d(0x138dd0) | 0))) return;
  }
}

// FUN_00019256 draw_object_name
export function drawObjectName(g) {
  if (g.d(0xf3f68) !== 0) return;
  const ebp = g.d(0x1dfc91);
  if (ebp === 0) return;
  if (!(g.m.u8(g.m.u32(ebp + 4) + 0x12) & 0x20)) return;
  g.unsupported(0x1927f, 'name of the pointed object');
}

// FUN_0004d79b draw_cursor_object: the object held at the pointer ([0xff37d + team] >= 0)
export function drawCursorObject(g) {
  if (g.sb(0xff37d + g.b(0xfe91d)) < 0) return;
  g.unsupported(0x4d7af, 'held object at the pointer');
}

// FUN_0004d639: gun placement grid (0x13529f, first half of the 8-pass cycle 0xfe92e)
export function gunPlacement(g) {
  if (g.b(0x13529f) === 0) return;
  if (g.sb(0xfe92e) >= 4) return;
  g.unsupported(0x4d653, 'gun placement grid');
}

// FUN_0004d149 show_current_order: clears the conf cursor sprite 0x13527c, then with a
// selection and 0x135281 the order path of the selected unit
export function showCurrentOrder(g) {
  g.setd(0x13527c, 0xffffffff);
  if (g.w(0xf3ce1) === 0) return;
  if (g.b(0x135281) === 0) return;
  g.unsupported(0x4d16e, 'current order path of the selection');
}

// FUN_0005eb6a print_lock: lock markers of the selection, or of the followed unit 0xf3de9
export function printLock(g) {
  const m = g.m;
  if (g.w(0xf3ce1) !== 0) {
    const ebp = selectedUnit(g);
    const d = new Draw(g);
    let group = null;
    if (m.s8(ebp + 0x5c) < 0) group = squadGroup(g, m.u8(ebp + 0x5d)); // FUN_0006dae1
    if (group === null) {
      lockMarker(g, d, ebp);
    } else {
      for (let i = 1; i <= 0xf0; i++) {
        const b = m.u8(group + i);
        if (b === 0xff) continue;
        const rec = S(0x1857a4) + ((0x48 * b) & 0xffff);
        lockMarker(g, d, S(0x162e54) + ((0xb8 * m.u8(rec + 0x13)) & 0xffff));
      }
    }
    d.done();
    return;
  }
  if (g.w(0xf3de9) === 0) return;
  if (g.sb(0xfe92e) > 4) return;
  g.unsupported(0x5ebf9, 'lock marker of the followed unit');
}

// FUN_0006dae1: the squad group record (0xf0 records of 0xf4 bytes at 0x18e804, first byte
// 0xff = free) that holds AL in its first 0xf1 bytes, or null (CF)
function squadGroup(g, al) {
  const m = g.m;
  if (al === 0xff) return null;
  let esi = S(0x18e804);
  for (let n = 0xf0; n > 0; n--, esi += 0xf4) {
    if (m.u8(esi) === 0xff) continue;
    if (m.u8(esi) === al) return esi;
    for (let i = 1; i <= 0xf0; i++) if (m.u8(esi + i) === al) return esi;
  }
  return null;
}

// FUN_0005ec72: the corner brackets of the lock marker around unit EBP, in the colour
// (+0x62 & 3) * 16 + 0x18, then the colour slot +0x62 & 3; box from FUN_0005ed26 (unit kind
// offsets, table [0xf404c] = 0x13963b, via 0x78f25)
function lockMarker(g, d, ebp) {
  const m = g.m;
  let ax = (m.u16(ebp + 0x2c) - 1 - g.w(0xf3f60)) & 0xffff;
  let bx = (m.u16(ebp + 0x2e) - 1 - g.w(0xf3f64)) & 0xffff;
  let si = 0;
  let di = 0;
  if (m.u8(ebp + 0x30) !== 0xff) {
    g.setd(0xf404c, S(0x13963b));
    const t = (g.d(0xf404c) + ((m.u8(S(0x1394e8) + m.u8(ebp + 0x30)) << 2) & 0xff)) >>> 0;
    const a = (ax + m.s8(t)) & 0xffff;
    const b = (bx + m.s8(t + 1)) & 0xffff;
    si = (((ax + m.s8(t + 2)) & 0xffff) - a) & 0xffff;
    di = (((bx + m.s8(t + 3)) & 0xffff) - b) & 0xffff;
    ax = a;
    bx = b;
  }
  const team = m.u8(ebp + 0x62) & 3;
  d.hline(ax, bx, 5);
  d.vline(ax, bx, 5);
  ax = (ax + 0xe + si) & 0xffff;
  d.hline(ax, bx, 4);
  ax = (ax + 4) & 0xffff;
  d.vline(ax, bx, 5);
  ax = (ax - 0x12 - si) & 0xffff;
  bx = (bx + 0x12 + di) & 0xffff;
  d.hline(ax, bx, 5);
  bx = (bx - 4) & 0xffff;
  d.vline(ax, bx, 4);
  ax = (ax + 0x12 + si) & 0xffff;
  d.vline(ax, bx, 4);
  ax = (ax - 4) & 0xffff;
  bx = (bx + 4) & 0xffff;
  d.hline(ax, bx, 5);
  d.colour(team);
}

// FUN_00068a38 draw_drag_box
export function drawDragBox(g) {
  if (g.b(0xff37c) === 0) return;
  g.unsupported(0x68a45, 'drag box');
}

// FUN_00018c6a display_waypoints: numbered waypoints of the unit [0x11d648] (debug, 0x11d633)
export function displayWaypoints(g) {
  const m = g.m;
  if (g.b(0x11d633) === 0) return;
  const ebp = g.d(0x11d648);
  if (ebp === 0) return;
  let esi = m.u32(ebp + 0x14);
  if (m.u8(ebp + 0x31) & 0x20) esi = m.u32(ebp + 0xc);
  while (esi !== 0 && esi !== 0xffffffff) {
    const ax = s16((m.u16(esi) - 8 - g.w(0xf3f60)) & 0xffff);
    const bx = s16((m.u16(esi + 2) - 8 - g.w(0xf3f64)) & 0xffff);
    if (ax > 0 && ax <= s16((g.w(0xf4104) - 0xf) & 0xffff) && bx > 0 && bx <= s16((g.w(0xf4108) - 0xf) & 0xffff)) {
      g.unsupported(0x18cf1, 'waypoint box [0xf4318] and number');
      return;
    }
    esi = m.u32(esi + 4);
  }
}

// FUN_0001aeea show_unit_values (debug 0x11d638)
export function showUnitValues(g) {
  if (g.b(0x11d638) === 0) return;
  g.unsupported(0x1aef7, 'unit values debug display');
}

// FUN_0002bce2 show_objects_values (debug 0xff376)
export function showObjectsValues(g) {
  if (g.b(0xff376) === 0) return;
  g.unsupported(0x2bcef, 'object values debug display');
}

// FUN_0001b212 show_resource (0x11d636, VGA only)
export function showResource(g) {
  if (g.b(0x11d636) === 0) return;
  if (g.b(0xff352) !== 0) return;
  g.unsupported(0x1b22c, 'resource display (VGA)');
}

// FUN_00025974 draw_building_box: the building panel ([0x11eab4])
export function drawBuildingBox(g) {
  if (g.d(0x11eab4) === 0) return;
  g.unsupported(0x25981, 'building panel');
}

register(0x6730a, radarScroll);
register(0x67a5c, scrollScreen);
register(0x69bf5, printSyncs);
register(0x1b063, showSpeed);
register(0x4d580, printConfCursor);
register(0x6a3ee, displaySprmem);
register(0x3c257, doScr);
register(0x2b472, drawMarkers);
register(0x192e2, drawCursorType);
register(0x19059, showSelectedName);
register(0x19098, drawPointedName);
register(0x19256, drawObjectName);
register(0x4d79b, drawCursorObject);
register(0x4d639, gunPlacement);
register(0x4d149, showCurrentOrder);
register(0x5eb6a, printLock);
register(0x68a38, drawDragBox);
register(0x18c6a, displayWaypoints);
register(0x1aeea, showUnitValues);
register(0x2bce2, showObjectsValues);
register(0x1b212, showResource);
register(0x25974, drawBuildingBox);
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
