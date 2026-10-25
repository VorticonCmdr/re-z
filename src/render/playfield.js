// In-game playfield renderer: the 544x368 viewport drawn by one pass of the original's main
// loop (ZED.EXE 0x14741..0x17d93), rendered from the game state in the port's Memory (live
// DOS/4GW layout) into an indexed Framebuffer. All addresses are static LE addresses.
// render() produces the whole displayed 640x400 frame: the viewport, then the control panel
// and bottom bar (src/render/panel.js), then the mouse pointer.
//
// The original draws straight into banked SVGA memory (bank switch 0x37bb1, rows straddling
// a 64 KB bank use the per-row table 0x131af1). That is a hardware artefact: the pixels are
// the same in a linear framebuffer, so only the linear behaviour is reproduced.
//
// Contract: each routine reads the state exactly as the original's drawing instructions see
// it, i.e. after the bookkeeping the original runs before drawing in the same pass. A
// caller (the future in-pass simulation) must have applied, before calling render():
//   `animation` 0x1a900 (0xfe91b, 0xfe92e, 0xf3d07, ...), scroll_screen, the fort position
//   copy at 0x14741, background_animation AFTER drawing the terrain, the building loop's
//   +0x34 decrement (0x3f35b) and 0x41cd1 for fort factories, draw_objects' frame advance,
//   show_selected_name's counter increment, and the whole simulation step (do_robots ...)
//   before the sprite list / objects. Post-draw updates (marker, track, building part and
//   production counters) are NOT done here; they belong to the simulation port. Two drawers
//   read their own counter before their own update: target_aquired (0xfe928, decremented
//   between its test and its draw) and the pointer (0x1d59ea, advanced before its draw);
//   src/render/selection.js and drawCursor apply those updates themselves.
//
// Draw-time state: the original's draw routines keep state in globals while they run (the
// remap table 0xd0008, the silhouette flag 0xff324, the clip window 0xf40fc..0xf4108, the
// rotozoom angle/zoom 0xf4130/0xd052c). They are modelled in `this.st`, seeded from memory,
// so rendering never writes to the game memory. See docs/evidence/playfield.md.
import { Game } from '../game/core.js';
import { S } from '../game/memory.js';
import { Panels } from './panel.js';
import { drawDragBox, drawCurrentOrder, drawLock, drawCommandSelect, drawTargetAcquired, drawSelectedName, drawPointedName } from './selection.js';

export const VIEW_W = 544;
export const VIEW_H = 368;

const sx16 = (v) => (v << 16) >> 16;

// EAX returned by INT 10h/4F05 for window 1 in the reference DOSBox (see commitDrawState)
export const VESA_4F05_EAX = 0x014f;

// Sprite source reading the original's sprite cache in memory (pointer table 0x19cd68;
// entry: u8 height, u8 width/8, one byte per row, pixels from the next 4-aligned address,
// already linear in SVGA mode). A sprite that is not loaded would need the file loader
// FUN_000438ed (unsupported here).
export class MemorySprites {
  constructor(g) {
    this.g = g;
  }
  get(i) {
    const m = this.g.m;
    const p = m.u32(S(0x19cd68) + i * 4);
    if (p === 0xffffffff) {
      this.g.unsupported(0x438fe, `sprite ${i} not in the cache (file load)`);
      return { index: i, width: 0, height: 0, rows: new Uint8Array(0), pixels: new Uint8Array(0) };
    }
    const height = m.u8(p);
    const width = m.u8(p + 1) * 8;
    const pix = (p + 2 + height + 3) & ~3;
    return { index: i, width, height, rows: m.get(p + 2, height), pixels: m.get(pix, width * height) };
  }
}

export class Playfield {
  // mem: Memory (live layout). sprites: SpriteFile (SPRITES.RSC) - the original's sprite
  // cache (pointers at 0x19cd68) holds exactly these decoded entries (tests/unit/playfield).
  constructor(mem, sprites, { strict = true } = {}) {
    this.g = new Game(mem, { strict });
    this.m = mem;
    this.sprites = sprites;
    this.onDemand = []; // sprite indices whose cache pointer was -1 (the original loads them)
    this.skip = new Set(); // subsystem names to skip (negative controls only)
    this.overlay = null; // Uint16Array 640x400 of the pass's screen draws (see render)
    this.beforeCursor = null; // (fb) => void, called before the pointer is drawn
    // Dependence on the draw state inherited from the previous pass (seeded from memory):
    // remapped team-colour pixels (source 0x10..0x1f) and silhouette draws made before the
    // first colour selection of the render. Zero means the seed did not affect the frame.
    this.inherited = { remapPixels: 0, silhouettes: 0 };
    // the control panel and bottom bar (src/render/panel.js), transferred before swap_wait
    this.panels = new Panels(this.g);
  }

  // ---- draw state (globals of the original) ----
  initState() {
    const g = this.g;
    this.st = {
      xmin: g.d(0xf40fc) | 0, ymin: g.d(0xf4100) | 0, xmax: g.d(0xf4104) | 0, ymax: g.d(0xf4108) | 0,
      remap: Uint8Array.from(this.m.get(S(0xd0008), 256)),
      ff324: g.b(0xff324),
      f4130: g.d(0xf4130) | 0,
      d052c: g.d(0xd052c), // dword (the chain code clears it as a dword)
      seeded: true, // no colour selected yet in this render
      // further globals written by the drawing code (see commitDrawState)
      bank: g.w(0x1e6652), // current SVGA bank (0x37bb1)
      bankWritten: false,
      colourXYC: null, // 0x115661/63/65: x, y, sprite of the last colour-selecting list entry
      ymaxAtChain: null, // 0x13be26
      rz: null, // rotozoom globals 0x132470/74 (u, v of the last drawn row), 78/7c, 80
      locals: null, // 0x3cf46.. locals of the sprite core (code object)
    };
    // rotozoom scratch buffer 0x1e6898 (0x4000 sampled, writes may run 0x300 past it) and
    // span table 0x1eaca8 (8 bytes per screen row), seeded from memory (see the doc)
    this.scratch = Uint8Array.from(this.m.get(S(0x1e6898), 0x4400));
    this.spans = new Int32Array(1024);
    for (let i = 0; i < 1024; i++) this.spans[i] = this.m.s32(S(0x1eaca8) + i * 4);
    if (g.d(0x131349) !== 0 || g.d(0x13134d) !== 0) g.unsupported(0x3d07f, 'screen origin 0x131349/0x13134d != 0');
  }

  sprite(idx) {
    const g = this.g;
    if (g.m.u32(S(0x19cd68) + idx * 4) === 0xffffffff) {
      // FUN_000438ed loads the sprite into the cache now (file I/O, a state change): done by the
      // simulation's instances (this.loadSprite, src/game/sprites.js loadSprite); a renderer
      // instance records it (the pixels drawn are those of the same SPRITES.RSC entry).
      if (this.loadSprite) {
        // the converter FUN_0003c5e1 uses the rotozoom scratch 0x1e6898 as its temporary buffer:
        // the scratch kept here goes to memory first and is read back after the load
        this.m.set(S(0x1e6898), this.scratch);
        this.loadSprite(idx);
        this.scratch.set(this.m.get(S(0x1e6898), 0x4400));
      } else {
        if (g.b(0x10d4cb) !== 0) g.unsupported(0x438fe, 'sprite load with 0x10d4cb set');
        this.onDemand.push(idx);
      }
    }
    return this.sprites.get(idx);
  }

  // ---- SVGA bank state (0x37bb1): the drawing code selects 64 KB windows; the current
  // bank lives at 0x1e6652 and the VESA window position (bank << 6 / granularity) at
  // 0x1e649c. Only the last selection survives; the pixels do not depend on it.
  selectBank(b) {
    const st = this.st;
    b &= 0xffff;
    if (b === st.bank && st.bank !== 0xffff) return;
    st.bank = b;
    st.bankWritten = true;
  }

  // ---- FUN_0003cf5a: draw sprite CX at (AX, BX) through the active clip window ----
  // Row bytes select the span mode: 0 opaque, 2 colour 0 transparent, 4 remapped opaque,
  // 6 remapped with colour 0 transparent (jump tables 0x3c6ac/0x3c787/0x3c896/0x3ca51/
  // 0x3cd51/0x3cdf6). With 0xff324 = 1 every non-zero pixel is drawn as colour 255
  // (0x3ceb3/0x3cef8) and the flag is cleared after the draw.
  blit(fb, ax, bx, cx, ptr = 0xf42ec) {
    const g = this.g;
    const st = this.st;
    if (g.b(0xff352) === 0) { this.vgaDraw(ptr, ax, bx, cx); return; }
    let x = sx16(ax & 0xffff);
    let y = sx16(bx & 0xffff);
    const c = sx16(cx & 0xffff);
    if ((c & 0xffff) < g.w(0x19cd66)) this.sprite(c & 0xffff); // 0x438ed (load on demand)
    const L = (st.locals = { x: x | 0, y: y | 0, skip: 0, h: null, w: null });
    if ((c & 0xffff) >= g.w(0x19cd66)) return; // CMP CX,[0x19cd66]; JNC
    const spr = this.sprite(c & 0xffff);
    let h = spr.height;
    let w = spr.width;
    L.h = h;
    L.w = w;
    let row0 = 0;
    let pix = 0;
    if (y >= st.ymax) return;
    if (y + h <= 0) return;
    if (x >= st.xmax) return;
    if (x + w <= 0) return;
    let d = y - st.ymin;
    if (d < 0) {
      d = -d;
      h -= d;
      L.h = h;
      if (h <= 0) return;
      row0 += d;
      pix += d * w;
      y = st.ymin;
      L.y = y;
    }
    if (y + h > st.ymax) {
      h = st.ymax - y;
      L.h = h;
      if (h <= 0) return;
    }
    const stride = w;
    let skip = 0; // ECX of the clipped row drawers: source bytes skipped per row
    let clipped = false;
    if (((x - st.xmin) | 0) < 0) {
      // left clip: x is set to 0, not to xmin (0x3d2ab)
      skip = st.xmin - x;
      w -= skip;
      pix += skip;
      x = 0;
      clipped = true;
      L.skip = skip;
      L.w = w;
    } else if (x + w - st.xmax > 0) {
      skip = x + w - st.xmax;
      w -= skip;
      clipped = true;
      L.skip = skip;
      L.w = w;
    }
    // bank of the first row, then of the row after the last (row-end checks, 0x3c753..)
    L.x = x; // screen origin 0x131349/0x13134d is 0 (checked in initState)
    L.y = y;
    const page = g.d(0x131365);
    this.selectBank(((y * 640 + x) >>> 16) + page);
    this.selectBank((((y + h) * 640 + x) >>> 16) + page);
    // the row loops (0x3d0ec / 0x3d311 / 0x3d38d) advance [0x3cf4a]/[0x3cf52] by groups of
    // rows that do not straddle a bank (table 0x131af1 by row; 0 = straddling row, drawn by
    // 0x3cddf); the last group is drawn without updating them
    {
      let yy = y;
      let hh = h;
      for (;;) {
        const n = g.b(0x131af1 + yy);
        if (n === 0) {
          yy++;
          hh--;
          if (hh === 0) break;
          continue;
        }
        if (hh < n) break;
        yy += n;
        hh -= n;
        if (hh === 0) break;
      }
      L.y = yy;
      L.h = hh;
    }
    // the row loops count with an 8-bit register (DH/BL); a zero count would loop 2^32 times
    if (clipped && (w & 0xff) === 0) g.unsupported(0x3cd3a, `clipped width ${w}`);
    if (!clipped && ((w & 0xff) >> 2) === 0 && w !== 8 && w !== 16 && w !== 32) g.unsupported(0x3c693, `width ${w}`);
    const bw = clipped ? (w & 0xff) : (w === 8 || w === 16 || w === 32 ? w : ((w & 0xff) >> 2) << 2);
    const out = fb.pixels;
    const W = fb.width;
    const src = spr.pixels;
    if (st.ff324 === 1) {
      if (st.seeded) this.inherited.silhouettes++;
      // silhouette (reached from both the clipped and the unclipped path, 0x3d072/0x3d308)
      for (let r = 0; r < h; r++) {
        const o = (y + r) * W + x;
        const s = pix + r * stride;
        for (let i = 0; i < bw; i++) if (src[s + i] !== 0) out[o + i] = 0xff;
      }
      st.ff324 = 0;
      return;
    }
    const remap = st.remap;
    if (st.seeded) this.countInherited(spr, row0, h, pix, stride, bw);
    for (let r = 0; r < h; r++) {
      const mode = spr.rows[row0 + r];
      const o = (y + r) * W + x;
      const s = pix + r * stride;
      switch (mode) {
        case 0:
          for (let i = 0; i < bw; i++) out[o + i] = src[s + i];
          break;
        case 2:
          for (let i = 0; i < bw; i++) { const v = src[s + i]; if (v !== 0) out[o + i] = v; }
          break;
        case 4:
          for (let i = 0; i < bw; i++) out[o + i] = remap[src[s + i]];
          break;
        case 6:
          for (let i = 0; i < bw; i++) { const v = src[s + i]; if (v !== 0) out[o + i] = remap[v]; }
          break;
        default:
          g.unsupported(0x3c6a5, `sprite ${c} row byte ${mode}`);
      }
    }
  }

  // VGA mode: the driver's own entry draws into the VGA model from the game memory; the draw
  // state this Playfield keeps (clip window rows, remap table, silhouette flag) goes there first
  vgaDraw(ptr, ax, bx, cx) {
    const g = this.g;
    const st = this.st;
    if (!g.vgaCall) throw new Error('VGA drawing needs the simulation (g.vgaCall)');
    this.m.set(S(0xd0008), st.remap);
    g.setb(0xff324, st.ff324);
    g.setd(0xf4100, st.ymin >>> 0);
    g.setd(0xf4108, st.ymax >>> 0);
    g.vgaCall(ptr, ax & 0xffff, bx & 0xffff, cx & 0xffff);
    st.ff324 = g.b(0xff324);
  }

  countInherited(spr, row0, h, pix, stride, bw) {
    for (let r = 0; r < h; r++) {
      if (!(spr.rows[row0 + r] & 4)) continue;
      for (let i = 0; i < bw; i++) {
        const v = spr.pixels[pix + r * stride + i];
        if (v >= 0x10 && v < 0x20) this.inherited.remapPixels++;
      }
    }
  }

  // Write the drawing globals of the original back to memory (used when the sprite list
  // is drawn as part of a simulated pass: src/game/subsys/unitsprites.js). The pixels are
  // not affected by any of these.
  commitDrawState() {
    const g = this.g;
    const m = this.m;
    const st = this.st;
    m.set(S(0xd0008), st.remap);
    g.setb(0xff324, st.ff324);
    g.setd(0xf4130, st.f4130 >>> 0);
    g.setd(0xd052c, st.d052c >>> 0);
    g.setd(0xf4100, st.ymin >>> 0);
    g.setd(0xf4108, st.ymax >>> 0);
    if (st.colourXYC) {
      g.setw(0x115661, st.colourXYC[0]);
      g.setw(0x115663, st.colourXYC[1]);
      g.setw(0x115665, st.colourXYC[2]);
    }
    if (st.ymaxAtChain !== null) g.setw(0x13be26, st.ymaxAtChain);
    if (st.rz) {
      if (st.rz.u !== undefined) { g.setd(0x132470, st.rz.u >>> 0); g.setd(0x132474, st.rz.v >>> 0); }
      g.setd(0x132478, st.rz.cosz >>> 0);
      g.setd(0x13247c, st.rz.sinz >>> 0);
      g.setd(0x132480, st.rz.row >>> 0);
    }
    m.set(S(0x1e6898), this.scratch);
    for (let i = 0; i < 1024; i++) m.w32(S(0x1eaca8) + i * 4, this.spans[i]);
    if (st.bankWritten) {
      g.setw(0x1e6652, st.bank);
      // VESA path (chipset [0x1e6896] = 0x1b, 0x38041): window position for INT 10h/4F05,
      // called for window 0 then 1 (0x1e6494 = 1 at the end)
      if (g.b(0x1e6896) !== 0x1b) g.unsupported(0x37c7d, `SVGA chipset ${g.b(0x1e6896)}`);
      const gran = sx16(g.d(0x1e6656) >>> 16);
      g.setw(0x1e649c, Math.trunc((sx16(st.bank) << 6) / gran));
      g.setw(0x1e6494, 1);
      // int386 (0x9ef70 -> 0xaa5c2) stores the BIOS outputs of the last call (window 1) in
      // the REGS struct 0x1e6490: EAX = 0x014f (AH = 1: DOSBox has no window B) and cflag
      // (+0x18) = 0; EBX..EDI come back unchanged. Environment constant [obs: p200, all
      // segments after a bank switch].
      g.setd(0x1e6490, VESA_4F05_EAX);
      g.setd(0x1e64a8, 0);
    }
    if (st.locals) {
      // FUN_0003cf5a's variables in the code object
      g.setd(0x3cf46, st.locals.x >>> 0);
      g.setd(0x3cf4a, st.locals.y >>> 0);
      g.setd(0x3cf56, st.locals.skip >>> 0);
      if (st.locals.h !== null) g.setd(0x3cf52, st.locals.h >>> 0);
      if (st.locals.w !== null) g.setd(0x3cf4e, st.locals.w >>> 0);
    }
  }

  // ---- team colour selectors, table 0xf44dc (SVGA) ----
  // 0x5f3c9/0x5f3e2/0x5f3fb/0x5f414: remap[0x10+i] = base+i (base 0x10/0x20/0x30/0x40) and
  // clear 0xff324; slots 4..7 = 0x5f42d (silhouette: 0xff324 = 1, remap untouched);
  // slots 8..11 = 0x5f3b7 (base 0x50, 0xff324 untouched). Slots 12..15 (0x726b0, 0, 0x72ca4, 0x72c3c)
  // are other code.
  setColour(n) {
    const st = this.st;
    st.seeded = false;
    const fns = [0x10, 0x20, 0x30, 0x40];
    if (n < 4) {
      for (let i = 0; i < 16; i++) st.remap[0x10 + i] = fns[n] + i;
      st.ff324 = 0;
    } else if (n < 8) {
      st.ff324 = 1; // 0x5f42d: a no-op debug call (0x1b08c is RET), then 0xff324 = 1
    } else if (n <= 11) { // table entries 8..11 (0xf44fc..0xf4508) are all 0x5f3b7
      for (let i = 0; i < 16; i++) st.remap[0x10 + i] = 0x50 + i;
    } else {
      this.g.unsupported(0x5f42d, `colour slot ${n}`);
    }
  }

  // ---- do_scr (SVGA 0x3c257 via [0xf4314]): terrain ----
  // Map planes at 0xf6910 (+0x4000 plane 1, bit 7 = tile bit 8), tiles of 256 bytes at the
  // live pointer [0xf4188]. Columns start at (scroll x & ~3) (the four row-drawer variants
  // 0x3b51c/0x3b676/0x3b99b/0x3bcc0 handle x offsets 0/4/8/12); [0x131359] tiles per row
  // and [0x131355] rows. The map pointer walks linearly (no clamping at the map edge).
  drawTerrain(fb) {
    const g = this.g;
    const m = this.m;
    const sx = g.w(0xf3f60);
    const sy = g.w(0xf3f64);
    const tiles = g.d(0xf4188);
    const cols = g.d(0x131359) * 16;
    const rows = g.d(0x131355);
    const map = S(0xf6910);
    const x0 = (sx >> 4) << 4;
    const off = sx & 0xc;
    const out = fb.pixels;
    const W = fb.width;
    const u8 = m.u8a;
    for (let y = 0; y < rows; y++) {
      const my = sy + y;
      const mrow = map + (my >> 4) * 128;
      const fy = (my & 15) << 4;
      for (let x = 0; x < cols; x++) {
        const mx = x0 + off + x;
        const a = mrow + ((mx - x0) >> 4) + (sx >> 4);
        const t = u8[a] | ((u8[a + 0x4000] >> 7) << 8);
        out[y * W + x] = u8[tiles + (t << 8) + fy + (mx & 15)];
      }
    }
  }

  // ---- draw_markers 0x2b472: 0x1000 records of 6 bytes at 0xff70c ----
  // +0 x, +2 y (map pixels), +4 type, +5 animation. Static markers (anim 0) draw sprite
  // 0x9d0+type via [0xf42fc]; animated ones draw 0x9d5+type one pixel lower while bit 3 of
  // the counter is set. Post-draw mutation (simulation, not done here): visible animated
  // markers advance the counter (0x2b525: INC, AND 15, 0 -> 1).
  drawMarkers(fb) {
    const m = this.m;
    for (const [a, x, y] of this.visibleMarkers()) {
      const anim = m.u8(a + 5);
      if (anim === 0) this.blit(fb, x, y, 0x9d0 + m.u8(a + 4), 0xf42fc); // [0xf42fc]
      else this.blit(fb, x, (y + ((anim & 8) >> 3)) & 0xffff, 0x9d5 + m.u8(a + 4)); // [0xf42ec]
    }
  }

  // the records draw_markers draws, with their screen position (0x2b4b9's tests)
  visibleMarkers() {
    const g = this.g;
    const m = this.m;
    const sx = g.d(0xf3f60) | 0; // MOV ESI,[0xf3f60] (dword; high word is the next global)
    const sy = g.d(0xf3f64) | 0;
    const xmax = this.st ? this.st.xmax : g.d(0xf4104) | 0;
    const ymax = this.st ? this.st.ymax : g.d(0xf4108) | 0;
    const out = [];
    for (let i = 0; i < 0x1000; i++) {
      const a = S(0xff70c) + i * 6;
      if (m.u16(a) === 0xffff) continue;
      const x = (m.u16(a) - sx) | 0;
      if (x > xmax || x <= -8) continue;
      const y = (m.u16(a + 2) - sy) | 0;
      if (y > ymax || y <= -8) continue;
      out.push([a, x, y]);
    }
    return out;
  }

  // ---- do_tracks 0x7d876: 500 records of 6 bytes at 0x17b520 ----
  // +0 x (0xffff = free), +2 y, +4 life, +5 direction/flags. y < 0: dust puffs, appended
  // to the sprite list (consumed by drawSpriteList). Otherwise drawn directly with the
  // 16-bit view test (-8 < x < xmax, -8 < y < ymax):
  //   flag 0x80: sprite 0x72c + (f&0x7f) + (life < 0x1f ? 2 : life < 0x3e ? 1 : 0);
  //   flag 0x40: [0x13be2a] + (2 - min(life>>2, 2)) + (f&0x1f) (none if [0x13be2a] = -1);
  //   else:      [0x13be28] + (2 - min(life>>2, 2)) + f        (none if [0x13be28] = -1).
  // Post-draw mutations (simulation, not done here): with 0xfe91b clear every live record
  // decrements its life and is freed when it runs out; puffs move and advance.
  drawTracks(fb) {
    const g = this.g;
    const m = this.m;
    for (const t of this.visibleTracks()) this.blit(fb, t.x, t.y, t.cx);
  }

  // the direct track draws: [{a, x, y, cx}]
  visibleTracks(lifeOf) {
    const g = this.g;
    const m = this.m;
    const out = [];
    const xmax = sx16((this.st ? this.st.xmax : g.d(0xf4104)) & 0xffff);
    const ymax = sx16((this.st ? this.st.ymax : g.d(0xf4108)) & 0xffff);
    for (let i = 0; i < 500; i++) {
      const a = S(0x17b520) + i * 6;
      if (m.u16(a) === 0xffff) continue;
      if (m.u16(a + 2) & 0x8000) continue; // puff: sprite list
      const x = sx16((m.u16(a) - g.w(0xf3f60)) & 0xffff);
      const y = sx16((m.u16(a + 2) - g.w(0xf3f64)) & 0xffff);
      if (x <= -8 || x >= xmax || y <= -8 || y >= ymax) continue;
      const f = m.u8(a + 5);
      const life = lifeOf ? lifeOf(a) : m.u8(a + 4);
      let cx;
      if (f & 0x80) {
        cx = (f & 0x7f) + 0x72c + ((life << 24 >> 24) < 0x1f ? 2 : (life << 24 >> 24) < 0x3e ? 1 : 0);
      } else {
        const base = g.w(f & 0x40 ? 0x13be2a : 0x13be28);
        if (base === 0xffff) continue;
        let ch = life >> 2;
        if ((ch << 24 >> 24) > 2) ch = 2;
        const cl = (2 - ch + (f & 0x40 ? f & 0x1f : f)) & 0xff;
        cx = (cl + base) & 0xffff;
      }
      out.push({ a, x, y, cx });
    }
    return out;
  }

  // ---- draw_building_shad 0x3efca: 0x23 building records of 0x50 bytes at 0x17c0d8 ----
  // Type (+4) 1 draws sprite 0x609, type 4 sprite 0x608, at (x+0x40, y) via 0x3f035
  // (16-bit view test, then [0xf42ec]). Type 0xff = empty slot.
  drawBuildingShadows(fb) {
    const g = this.g;
    const m = this.m;
    for (let i = 0; i < 0x23; i++) {
      const a = S(0x17c0d8) + i * 0x50;
      const t = m.u8(a + 4);
      if (t === 0xff) continue;
      if (t === 1) this.shadowAt(fb, m.u16(a) + 0x40, m.u16(a + 2), 0x609);
      else if (t === 4) this.shadowAt(fb, m.u16(a) + 0x40, m.u16(a + 2), 0x608);
    }
  }

  shadowAt(fb, ax, bx, cx) { // 0x3f035
    const g = this.g;
    const x = sx16((ax - g.w(0xf3f60)) & 0xffff);
    if (x < -0x10) return;
    const y = sx16((bx - g.w(0xf3f64)) & 0xffff);
    if (x < -0x20) return;
    if (x >= sx16(this.st.xmax & 0xffff)) return;
    if (y >= sx16(this.st.ymax & 0xffff)) return;
    this.blit(fb, x, y, cx);
  }

  // ---- draw_forts 0x12e2f ----
  // Fort positions are the words at 0xf3d1b.. (copied from 0x1dcce0.. at the loop head,
  // 0x14741). Each fort is six sprites (0x12f4a); the base sprite is [0x107dd2] while the
  // team's flag byte 0x10d43d+team is set, else [0x107ddc].
  drawForts(fb) {
    const g = this.g;
    const base = (flag) => (g.b(flag) !== 0 ? g.w(0x107dd2) : g.w(0x107ddc));
    let ax = g.w(0xf3d1b);
    let bx = g.w(0xf3d1d);
    this.fortSprites(fb, ax, bx, base(0x10d43e), 0);
    this.fortFlag(fb, ax, bx); // 0x12fb3
    ax = g.w(0xf3d1f);
    bx = g.w(0xf3d21);
    this.fortSprites(fb, ax, bx, base(0x10d43d), 4);
    if (g.b(0xfe91e) === 0) return;
    if (sx16(g.w(0xf3d7f)) <= 2) return;
    if (g.b(0x1ee596) < 3) return;
    this.fortSprites(fb, g.w(0xf3d23), g.w(0xf3d25), base(0x10d43f), 4);
    if (sx16(g.w(0xf3d7f)) <= 2) return;
    if (g.b(0x1ee596) < 4) return;
    ax = g.w(0xf3d27);
    bx = g.w(0xf3d29);
    const c = g.w(0xf3d7f) === 3 ? g.w(0x107ddc) : base(0x10d440);
    this.fortSprites(fb, ax, bx, c, 0);
    if (g.w(0xf3d7f) === 3) return;
    this.fortFlag(fb, ax, bx); // 0x12fe5 (same code as 0x12fb3)
  }

  fortSprites(fb, ax, bx, cx, dx) { // 0x12f4a
    const at = (x, y, c) => this.blit(fb, (x - this.g.w(0xf3f60)) & 0xffff, (y - this.g.w(0xf3f64)) & 0xffff, c);
    at(ax, bx + 0x10, cx);
    at(ax + 0x78, bx + 0x10, cx + 1);
    at(ax, bx, cx + 2 + dx);
    at(ax + 0x78, bx, cx + 3 + dx);
    at(ax, bx + 0x70, cx + 4 + dx);
    at(ax + 0x78, bx + 0x70, cx + 5 + dx);
  }

  fortFlag(fb, ax, bx) { // 0x12fb3 / 0x12fe5
    const g = this.g;
    let cx = g.w(0xf3d55);
    if ((cx & 0xff) === 0) return;
    cx = (cx & 0xff00) | (((cx & 0xff) - 1) & 0xff); // DEC CL
    cx = (cx + g.w(0x107dda)) & 0xffff;
    this.blit(fb, (ax + 0x40 - g.w(0xf3f60)) & 0xffff, (bx + 0x90 - g.w(0xf3f64)) & 0xffff, cx);
  }

  // ---- draw_buildings 0x3f0a3: drawing part ----
  // 0x23 records of 0x50 bytes at 0x17c0d8; per building the loop runs the production /
  // repair bookkeeping (simulation, not ported) and then the type's handler [ESI+0x3a]
  // (type table 0xd6120, 0x4a bytes per type). The handlers mix drawing and state updates;
  // the drawing of the handlers below is translated, other types are unsupported when
  // reached. The timer "digits" (0x3f37b, enabled by 0x1dc2b7 / 0x115e54) only format
  // numbers into 0xff397 (0x69c7e has no drawing call left): nothing to draw. The debug
  // bars (0xff376, [0xf4318] boxes and 0x69d5a/0x44211 text) are unsupported when enabled.
  drawBuildings(fb) {
    const g = this.g;
    const m = this.m;
    for (let i = 0; i < 0x23; i++) {
      const a = S(0x17c0d8) + i * 0x50;
      const t = m.u8(a + 4);
      if (t === 0xff) continue;
      const handler = this.buildingHandler(a);
      // handlers whose drawing the simulation recorded in this pass (src/game/subsys/draw.js
      // drawBuildings: g.buildingDraws): replayed as drawn, with the counters as they were
      if (this.buildingDraws && (handler === 0x41ded || handler === 0x403fe || handler === 0x4106f)) {
        for (const e of this.buildingDraws.get(i) || []) {
          if (e[0] === 1) this.setColour(e[1]);
          else this.blit(fb, e[1], e[2], e[3]);
        }
        if (g.b(0xff376) !== 0) g.unsupported(0x3f4e4, 'building debug bars');
        continue;
      }
      switch (handler) {
        case 0x40c02: this.building40c02(fb, a); break;
        case 0x4106f: this.building4106f(fb, a); break;
        case 0x413ca: this.building413ca(fb, a); break;
        default: g.unsupported(handler, `building type ${t} handler`);
      }
      if (g.b(0xff376) !== 0) g.unsupported(0x3f4e4, 'building debug bars');
    }
  }

  buildingHandler(a) { // static address of [0xd6120 + type*0x4a + 0x3a]
    return this.m.u32(S(0xd6120) + this.m.u8(a + 4) * 0x4a + 0x3a) - (S(0x10000) - 0x10000);
  }

  // building screen test of the handlers (0x40c6a / 0x4107d): 16-bit compares
  buildingPos(a, ymin) {
    const g = this.g;
    const m = this.m;
    const x = sx16((m.u16(a) - g.w(0xf3f60)) & 0xffff);
    const y = sx16((m.u16(a + 2) - g.w(0xf3f64)) & 0xffff);
    if (x > sx16(this.st.xmax & 0xffff) || y > sx16(this.st.ymax & 0xffff)) return null;
    if (x <= -0x40 || y <= ymin) return null;
    return [x, y];
  }

  // part sprite at (x+dx, y+dy) with the 16-bit view test of 0x40d54/0x40dd0/0x40e28
  buildingPart(fb, x, y, dx, dy, cx) {
    const ax = sx16((x + dx) & 0xffff);
    const bx = sx16((y + dy) & 0xffff);
    if (ax > sx16(this.st.xmax & 0xffff) || bx > sx16(this.st.ymax & 0xffff)) return;
    if (ax <= -0x10 || bx <= -0x20) return;
    this.blit(fb, ax, bx, cx);
  }

  // 0x40c02 (type 8 in level 1). Base sprite [0x1328d0 + [0x1078bc]*4] (0x40fd2); owner
  // team < 4 also draws [0x1330c9] 32 px lower in the team colour; then 0x40eb6 (sprite
  // list), the parts 0xb4b+[+0x11] (0x40d54), 0xb62+[+0x13] (0x40dd0), 0xb38+[+0x12]
  // (0x40e28). Destroyed buildings ([+0x1c] = 0) draw [0x1328d0 + idx*4 + 2].
  building40c02(fb, a) {
    const g = this.g;
    const m = this.m;
    const p = this.buildingPos(a, -0x30);
    if (!p) return;
    const [x, y] = p;
    const tbl = S(0x1328d0) + g.w(0x1078bc) * 4;
    if (m.u16(a + 0x1c) === 0) {
      this.blit(fb, x, y, m.u16(tbl + 2));
      return;
    }
    this.blit(fb, x, y, m.u16(tbl));
    const team = m.u8(m.u32(a + 0x1e) + 8);
    if (team < 4) {
      this.setColour(g.b(0xfe950 + team));
      this.blit(fb, x, y + 0x20, g.w(0x1330c9));
    }
    // Post-draw mutations (simulation, not done here): +0x11 := powered && hp > max -
    // max/5*4 (0x40d9a), and with 0xfe91b set +0x13 toggles (0x40e1f) and +0x12 advances
    // modulo 12 while powered && hp > max - max/5*3 (0x40ea7); each only when the part is
    // in view. 0x4258d: "powered" = owner team <= 3.
    const v11 = m.u8(a + 0x11);
    const v12 = m.u8(a + 0x12);
    const v13 = m.u8(a + 0x13);
    this.buildingPart(fb, x, y, 0x29, 0, 0xb4b + v11);
    this.buildingPart(fb, x, y, 0x10, 0x16, 0xb62 + v13);
    this.buildingPart(fb, x, y, 0x12, 0xe, 0xb38 + v12);
  }

  // 0x413ca (type 2, the fort's factory record): draws the production clock "M:SS" at
  // (x+0x4a, y+0x4a) when its fort is owned (0x127ce finds the fort whose position equals
  // (x, y-0x10); its flag 0x10d43d+index must be set):
  //   [+0x34] != 0 (unit just produced): "0:00" while ([0xf3d07] & 2), else nothing;
  //   [+0x34] == 0, [+7] != 0xff: rate = 0x41c81; rate 0 -> "*:**" (0x40bbf), else the
  //   remaining time [+0x22] / rate / 17 seconds (0x42188 -> 0x421ae -> 0x27083).
  // Post-draw mutations (simulation): [+0x22] -= rate (0x41594) and, when it runs out,
  // the unit is produced and [+0x34] = 0x44. [+0x34] itself is decremented by the
  // building loop (0x3f35b) before the handler runs.
  building413ca(fb, a) {
    const g = this.g;
    const m = this.m;
    const c = this.fortClock(a);
    if (!c) return;
    const ax = (0x4a + m.u16(a) - g.w(0xf3f60)) & 0xffff;
    const bx = (0x4a + m.u16(a + 2) - g.w(0xf3f64)) & 0xffff;
    if (c.kind === 'stars') this.text(fb, ax, bx, '*:**');
    else this.clockText(fb, ax, bx, c.secs);
  }

  // what 0x413ca draws for record a: null, {kind:'stars'} or {kind:'time', secs}
  fortClock(a) {
    const g = this.g;
    const m = this.m;
    if (g.b(0x1dc2b7) !== 0) return null;
    if (m.u16(a + 0x1c) === 0) return null;
    if (m.u8(m.u32(a + 0x1e) + 8) >= 4) return null;
    // 0x127ce: fort index whose coordinate words equal (x, y-0x10)
    let fort = -1;
    for (let i = 0; i < 4; i++) {
      const px = m.u32(S(0x11c1a8) + i * 8);
      const py = m.u32(S(0x11c1ac) + i * 8);
      if (m.u16(px) === m.u16(a) && m.u16(py) === ((m.u16(a + 2) - 0x10) & 0xffff)) { fort = i; break; }
    }
    if (fort < 0 || g.b(0x10d43d + fort) === 0) return null;
    if (m.u16(a + 0x34) !== 0) {
      if ((g.w(0xf3d07) & 2) === 0) return null;
      if (g.d(0xf3f68) !== 0) return null;
      return { kind: 'time', secs: 0 }; // 0x414e9: ECX = 0
    }
    if (m.u8(a + 7) === 0xff) return null;
    if (g.d(0xf3f68) !== 0) return null;
    const rate = this.productionRate(a);
    if (rate === 0) return { kind: 'stars' };
    const v = m.s32(a + 0x22);
    if (v < 0) return g.divideError(0x4219d, 'negative production counter (CDQ makes the DIV overflow)');
    return { kind: 'time', secs: Math.floor(Math.floor(v / rate) / 17) };
  }

  productionRate(a) { // 0x41c81 / 0x41ca9
    const g = this.g;
    const m = this.m;
    const pct = Math.floor((100 * m.u16(a + 0x1c)) / m.u16(a + 0x1a)); // MUL/DIV word
    if (pct > 0xffff) return g.divideError(0x41c8a, 'production rate: quotient above 16 bits');
    const cl = g.b(0x133001 + (m.u8(m.u32(a + 0x1e) + 8) & 3));
    const q = Math.floor(((pct & 0xff) * cl) / 100); // MUL CL (AL only); DIV BL
    if (q > 0xff) return g.divideError(0x41ca1, 'production rate: DIV BL');
    return q;
  }

  // 0x421ae + 0x27083: "M:SS" (minutes >= 10 shown as 9:59) via the text renderer
  clockText(fb, ax, bx, secs) {
    let mins = Math.floor(secs / 60);
    let s = secs % 60;
    if (mins > 0xff) return this.g.divideError(0x421b5, 'clock minutes above 8 bits');
    if (mins >= 10) { mins = 9; s = 59; }
    this.text(fb, ax, bx, `${mins % 10}:${String(s % 100).padStart(2, '0')}`);
  }

  // 0x5b988: text with the sprite font at 0x214 + char (chars above 'Z' minus 0x20), the
  // advance per char from the byte table 0x138dc7; drawn with the current remap state.
  text(fb, ax, bx, str) {
    const g = this.g;
    for (const ch of str) {
      let c = ch.charCodeAt(0);
      if (c === 0 || c >= 0x80) break;
      if (c > 0x5a) c -= 0x20;
      this.blit(fb, ax, bx, (c + 0x214) & 0xffff);
      ax = (ax + g.b(0x138dc7 + c)) & 0xffff;
    }
  }

  // 0x4106f (type 4, factory) in view: base [0x1328a8 + frame*4] (owner < 4: [0x1330c5] in its
  // colour at +0x10/+0x40), light 0x83b + (+0x10 bit 3 clear) at +0x10/+0x30 (0x419aa: +0x10
  // advances before the draw, so the loop-head value is the drawn one), level badge 0x3f5b3,
  // chimney 0x82b + [+0x14] at +0xa/-2, part 0xb38 + [+0x11] at +0xd/+0xd, six lamps
  // 0xb57 + bit (+0x13, 0 drawn as 1) from +0x22/+0xe every 4 px, part 0xb51 + [+0x12] at
  // +0x26/+0x27 (each part with the view test of 0x4180e). The counters a powered owner
  // (team <= 3) or a running production (+0xa) changes after their draws are gated in the
  // simulation (src/game/subsys/draw.js factoryInView), so the loop-head values are drawn.
  building4106f(fb, a) {
    const g = this.g;
    const m = this.m;
    const p = this.buildingPos(a, -0x70);
    if (!p) return;
    const [x, y] = p;
    if (m.u16(a + 0x1c) === 0) { g.unsupported(0x41343, 'destroyed factory in view'); return; }
    const team = m.u8(m.u32(a + 0x1e) + 8);
    if (team <= 3 || (m.u8(a + 0xa) !== 0 && m.u8(a + 0xa) !== 0xff)) {
      g.unsupported(0x4185b, 'powered or producing factory in view');
      return;
    }
    this.blit(fb, x, y, m.u16(S(0x1328a8) + g.w(0x1078bc) * 4));
    const at = (dx, dy) => [sx16((m.u16(a) + dx - g.w(0xf3f60)) & 0xffff), sx16((m.u16(a + 2) + dy - g.w(0xf3f64)) & 0xffff)];
    this.blit(fb, ...at(0x10, 0x30), 0x83b + ((m.u8(a + 0x10) & 8) === 0 ? 1 : 0));
    {
      const cx = (Math.floor(m.u16(a + 0xc) / 0x3e8) + g.w(0x1330c2) - 1) & 0xffff;
      const t = m.u8(a + 4);
      const by = m.u16(S(0x132fc7) + t * 4);
      if (by !== 0xffff) {
        const bax = sx16((m.u16(S(0x132fc5) + t * 4) + m.u16(a) - g.w(0xf3f60)) & 0xffff);
        this.blit(fb, bax, sx16((by + m.u16(a + 2) - g.w(0xf3f64)) & 0xffff), cx);
      }
    }
    this.blit(fb, ...at(0xa, -2), (0x82b + m.u8(a + 0x14)) & 0xffff);
    this.buildingPart(fb, x, y, 0xd, 0xd, 0xb38 + m.u8(a + 0x11));
    let dl = m.u8(a + 0x13) || 1;
    for (let i = 0; i < 6; i++, dl >>= 1) this.buildingPart(fb, x, y, 0x22 + 4 * i, 0xe, 0xb57 + (dl & 1));
    this.buildingPart(fb, x, y, 0x26, 0x27, 0xb51 + m.u8(a + 0x12));
  }

  // ---- mouse pointer: [0xf4360] = 0x80f5c, called by swap_wait after the page flip ----
  // Drawn onto the page that has just become visible, so it is part of the displayed
  // frame. Position = [0xf3cdb]/[0xf3cdd] (or 0xf3d51/0xf3d53 when 0xfe97b) + 0xf3d5f/
  // 0xf3d61, negative -> 0; colour slot 0xfe948&3; sprite from [0xf3db7] (0x80dbb); clip
  // 640 x [0xf412c] in SVGA (else 320 x 200). The save-under (0x812b7) only affects the
  // other page. The routine advances the animation counter 0x1d59ea ((+1) & 7) before the
  // draw; like every drawer here it reads the state before the routine (target_aquired, which
  // runs earlier in the pass, uses the same counter unadvanced; loophead.js restores it).
  drawCursor(fb) {
    const g = this.g;
    const st = this.st;
    if (g.b(0x10d361) !== 0 || g.b(0xfe974) === 0) return;
    let ax = g.w(0xf3cdb);
    let bx = g.w(0xf3cdd);
    if (g.b(0xfe97b) !== 0) { ax = g.w(0xf3d51); bx = g.w(0xf3d53); }
    ax = (ax + g.w(0xf3d5f)) & 0xffff;
    bx = (bx + g.w(0xf3d61)) & 0xffff;
    if (ax & 0x8000) ax = 0;
    if (bx & 0x8000) bx = 0;
    const saved = st.remap.slice(0x10, 0x20); // 0x5f385 / 0x5f39e
    this.setColour(g.b(0xfe948) & 3);
    const anim = ((g.b(0x1d59ea) + 1) & 7) >> 1; // 0x80f78: INC, AND 7
    let cx = g.w(0xf3db7);
    const animated = { 4: 0xadb, 0x2d: 0xabf, 3: 0xab7, 0x2b: 0xac7, 0x2c: 0xacf, 0xa: 0xb15, 0xae4: 0xae4, 0xae8: 0xae8, 0xaec: 0xaec, 6: 0xb0d };
    if (cx === 0) cx = 0xad7;
    else if (cx === 0xad8) cx = 0xad8;
    else if (animated[cx] !== undefined) cx = animated[cx] + anim;
    else if (cx === 0x824) cx = 0;
    const clip = [st.xmax, st.ymax];
    st.xmax = (st.xmax & ~0xffff) | 0x140;
    st.ymax = (st.ymax & ~0xffff) | 0xc8;
    if (g.b(0x1c51b9) !== 1 && g.b(0xff20e) !== 0 && g.b(0xff352) !== 0) {
      st.xmax = (st.xmax & ~0xffff) | 0x280;
      st.ymax = (st.ymax & ~0xffff) | (g.d(0xf412c) & 0xffff);
    }
    this.blit(fb, ax, bx, cx);
    [st.xmax, st.ymax] = clip;
    st.remap.set(saved, 0x10);
  }

  // ---- draw_objects 0x49b5e: direct part ----
  // 200 object records of 0x28 bytes at 0x1b188c (+0 x, +2 y, +4 live pointer to the
  // object type, whose +0 word is the base sprite and +0x16 an optional ground sprite).
  // For each visible object the ground sprite (if not 0xffff) is drawn immediately via
  // [0xf42ec] with the current remap state; the object sprite itself goes to the sprite list
  // (consumed in drawSpriteList). Animation/death-timer updates are simulation (skipped);
  // an object whose death timer expired during the pass has x = 0xffff at the loop head
  // and was not drawn, consistent with skipping it here.
  drawObjects(fb) {
    const g = this.g;
    const m = this.m;
    if (g.b(0x1c4c6c) !== 0) { g.unsupported(0x49bb1, 'object list overflow flag 0x1c4c6c set'); return; }
    if (g.d(0xf4010) >= S(0xf55f8) || g.d(0xf401c) >= S(0xf68ba)) g.unsupported(0x49bba, 'sprite list full');
    const sx = g.d(0xf3f60) | 0; // SUB EAX,dword [0xf3f60]
    const sy = g.d(0xf3f64) | 0;
    const animated = new Set([0x22d, 0x1d5, 0x16cc, 0x16d0, 0x16d4, 0x16d8, 0x16de]);
    for (let i = 0; i < 200; i++) {
      const a = S(0x1b188c) + i * 0x28;
      if (m.u16(a) & 0x8000) continue;
      const type = m.u32(a + 4);
      const base = m.u16(type);
      if (base === 0x145f) continue;
      const x = (m.u16(a) - sx) | 0;
      if (x <= -0x20 || x >= this.st.xmax) continue;
      const y = (m.u16(a + 2) - sy) | 0;
      if (y <= -0x20 || y >= this.st.ymax) continue;
      // 0x49f6f (frame wrap) may leave EAX's high word non-zero before MOV AX,[ESI]
      if (g.b(0xfe91b) === 0 && animated.has(base)) g.unsupported(0x49c18, `animated object 0x${base.toString(16)} in view`);
      const cx = m.u16(type + 0x16);
      if (cx === 0xffff) continue;
      this.blit(fb, cx >= 0xb7c && cx <= 0xb80 ? x + 2 : x, y, cx);
    }
  }

  // ---- do_sprite_list 0x7c057: the depth-sorted sprite list of the pass ----
  // Entries of 8 bytes at 0xf4978..[0xf4010]: x, y, sprite, word6. The list is reset after
  // the loop head (0x14b5b) and sorted in place by 0x7bf86 (an unstable quicksort on y)
  // before it is drawn, so at a loop head it holds exactly the list drawn by the previous
  // pass, in drawing order. It is drawn in stored order (re-sorting could swap equal keys).
  //   word6 = 0xffff: [+4] is an offset of a 16-byte record chain at 0xf55fa (0x7c106).
  //   else low byte bit 7 set: no colour change; else colour slot low&15 (8 if 0x10cc16=1);
  //   high byte (signed) is added to y.
  drawSpriteList(fb) {
    const g = this.g;
    const m = this.m;
    const st = this.st;
    const end = g.d(0xf4010);
    const n = ((end - S(0xf4978)) << 16 >> 16) >> 3; // SUB ECX,0xf4978; SAR CX,3
    let p = S(0xf4978);
    for (let k = 0; k < n; k++, p += 8) {
      st.ff324 = 0;
      const w6 = m.u16(p + 6);
      if (w6 === 0xffff) {
        this.drawChain(fb, S(0xf55fa) + m.u16(p + 4));
        continue;
      }
      const bl = w6 & 0xff;
      const dy = sx16((w6 >> 8) << 8) >> 8;
      const x = m.u16(p);
      const y = (m.u16(p + 2) + dy) & 0xffff;
      const c = m.u16(p + 4);
      if (bl & 0x80) {
        this.blit(fb, x, y, c); // [0xf42ec]
      } else {
        this.setColour(g.b(0x10cc16) === 1 ? 8 : bl & 0xf);
        st.colourXYC = [x, y, c];
        this.blit(fb, x, y, c, 0xf42f0); // [0xf42f0] -> 0x3d415 -> 0x3cf5a
      }
    }
  }

  // 0x7c106: chain of 16-byte records: +0 x, +2 y, +4 sprite, +6 colour (bit 7: zoom
  // -[+6] when 0xff36d >= 2, drawn by the rotozoom), +7 flags, +8 height for flag 2,
  // +9 angle for flag 0x10, +0xa/+0xc clip top/bottom (map y) for flags 4/8, +0xe dy (flag
  // 0x20). Flag 1 ends the chain. The clip window is saved and restored around the chain.
  drawChain(fb, rec) {
    const g = this.g;
    const m = this.m;
    const st = this.st;
    const saveYmin = st.ymin;
    const saveYmax = st.ymax;
    const ymaxAtStart = st.ymax & 0xffff; // 0x13be26 (word)
    st.ymaxAtChain = ymaxAtStart;
    const setLo16 = (v32, w) => ((v32 & ~0xffff) | (w & 0xffff)) | 0;
    for (;;) {
      st.d052c = 0;
      const fl = m.u8(rec + 7);
      st.f4130 = fl & 0x10 ? 0xff - m.u8(rec + 9) : 0;
      const col = m.u8(rec + 6);
      if (col & 0x80) {
        let z = (-col) & 0xff;
        if (g.b(0xff36d) < 2) z = 0;
        st.d052c = z; // word store after the dword clear
        let bx = m.u16(rec + 2);
        if (fl & 0x20) bx = (bx + m.s8(rec + 0xe)) & 0xffff;
        this.rotozoom(fb, m.u16(rec), bx, m.u16(rec + 4));
      } else {
        this.setColour(g.b(0x10cc16) === 1 ? 8 : col & 7);
        const ax = m.u16(rec);
        let bx = m.u16(rec + 2);
        const cx = m.u16(rec + 4);
        let drawIt = true;
        if (fl & 4) {
          let v = (m.u16(rec + 0xa) - g.w(0xf3f64)) & 0xffff;
          if ((v - st.ymin) & 0x8000) v = 0; // CMP AX,[0xf4100]; JNS (16-bit result sign)
          st.ymin = setLo16(st.ymin, v);
        }
        if (fl & 8) {
          let v = (m.u16(rec + 0xc) - g.w(0xf3f64)) & 0xffff;
          if (sx16(v) > sx16(st.ymax & 0xffff)) v = (st.ymax - 1) & 0xffff;
          st.ymax = setLo16(st.ymax, v);
        }
        if (fl & 2) {
          const dl = (m.u8(rec + 8) + bx) & 0xffff;
          if (sx16(dl) <= sx16(st.ymax & 0xffff)) {
            if (sx16(dl) <= sx16(st.ymin & 0xffff)) drawIt = false;
            else st.ymax = setLo16(st.ymax, dl);
          }
        }
        if (drawIt) {
          if (fl & 0x40) st.ymax = setLo16(st.ymax, ymaxAtStart);
          if (fl & 0x20) bx = (bx + m.s8(rec + 0xe)) & 0xffff;
          if (fl & 0x10) this.rotozoom(fb, ax, bx, cx);
          else this.blit(fb, ax, bx, cx);
        }
      }
      if (fl & 1) break;
      rec += 0x10;
    }
    st.ymax = saveYmax;
    st.ymin = saveYmin;
  }

  // ---- [0xf4308] = 0x466a8: rotated/zoomed sprite (SVGA 0x3dd7c) ----
  // 0x466a8: CX >= 0x1c2a is ignored; x and y are moved to the sprite centre
  // (+ (byte width/8) << 2, an 8-bit shift); angle = [0xf4130] & 0xff, zoom = [0xd052c] + 16
  // (in 1/16); SVGA (0xff352 != 0) -> 0x3dd7c.
  rotozoom(fb, ax, bx, cx) {
    const g = this.g;
    const st = this.st;
    const c = cx & 0xffff;
    if (c >= 0x1c2a) return;
    if (g.b(0xff352) === 0) { // VGA: FUN_0003e3dc (src/game/subsys/vgadraw.js)
      if (!g.vgaRotozoom) throw new Error('VGA drawing needs the simulation (g.vgaRotozoom)');
      this.sprite(c); // FUN_000438ed: the sprite is loaded on demand
      g.vgaRotozoom(this, ax, bx, c);
      return;
    }
    const spr = this.sprite(c);
    const half = ((spr.width >> 3) << 2) & 0xff; // MOV DL,[EDI+1]; SHL DL,2
    const x = (sx16(ax & 0xffff) + half) | 0;
    const y = (sx16(bx & 0xffff) + half) | 0;
    this.rotozoomSvga(fb, x, y, c, spr, (st.d052c & 0xffff) + 0x10, st.f4130 & 0xff); // MOVZX EDX,word [0xd052c]
  }

  // 0x3dd7c (SVGA). The sprite is copied into the 256-byte-stride scratch buffer 0x1e6898
  // (0x3d78d: 2 zero rows, then each row framed by 2 zero bytes, remapped through 0xd0008
  // when its row byte has bit 2 set, then zero rows), the w x w square is rotated and
  // scaled, its four corners give left/right spans per screen row (0x3dcb1 -> table
  // 0x1eaca8) and each span is texture-mapped with a 0x3fff index mask (0x3d85a), colour 0
  // transparent. Sprites of 64+ pixels, or narrower than tall, are drawn unrotated.
  rotozoomSvga(fb, x, y, c, spr, zoom, a) {
    const st = this.st;
    if ((zoom | 0) <= 0) return;
    const h = spr.height;
    const w = spr.width;
    if (h >= 0x40 || w >= 0x40 || w === 0 || w < h) {
      this.blit(fb, x, y, c);
      return;
    }
    // 0x3d78d: fill the scratch buffer (state kept across calls like the original's)
    const buf = this.scratch;
    let o = 0;
    const zr = () => { buf.fill(0, o, o + w + 4); o += 0x100; };
    zr(); zr();
    for (let r = 0; r < h; r++) {
      buf[o] = 0; buf[o + 1] = 0;
      const s = r * w;
      if (spr.rows[r] & 4) for (let i = 0; i < w; i++) buf[o + 2 + i] = st.remap[spr.pixels[s + i]];
      else for (let i = 0; i < w; i++) buf[o + 2 + i] = spr.pixels[s + i];
      buf[o + 2 + w] = 0; buf[o + 3 + w] = 0;
      o += 0x100;
    }
    for (let n = Math.max(w - h, 0) + 2; n > 0; n--) zr();
    const sin = (i) => this.m.s32(S(0x132488) + (i & 0xff) * 4);
    const div16 = (v) => (v < 0 ? -((-v) >> 4) : v >> 4); // trunc toward zero (SBB trick)
    const hw = w >> 1;
    const A = -hw, B = -hw, C = hw + 2, D = hw + 2;
    const Ss = div16(Math.imul(sin(a), zoom));
    const Cc = div16(Math.imul(sin(a + 0x40), zoom));
    const sinz = Math.trunc((sin(a) << 4) / zoom) | 0;
    const cosz = Math.trunc((sin(a + 0x40) << 4) / zoom) | 0;
    const X = [
      x + ((A * Ss + B * Cc + 0x80) >> 8), x + ((A * Ss + C * Cc + 0x80) >> 8),
      x + ((D * Ss + C * Cc + 0x80) >> 8), x + ((D * Ss + B * Cc + 0x80) >> 8),
    ];
    const Y = [
      y + ((A * Cc - B * Ss + 0x80) >> 8), y + ((A * Cc - C * Ss + 0x80) >> 8),
      y + ((D * Cc - C * Ss + 0x80) >> 8), y + ((D * Cc - B * Ss + 0x80) >> 8),
    ];
    const i0 = a >> 6;
    const i1 = (i0 + 1) & 3;
    const i2 = (i1 + 1) & 3;
    const i3 = (i2 + 1) & 3;
    if (X[i0] >= st.xmax || X[i2] < st.xmin) return;
    if (Y[i1] >= st.ymax || Y[i3] < st.ymin) return;
    let top = Y[i1] < st.ymin ? st.ymin : Y[i1];
    const bottom = Y[i3] >= st.ymax ? st.ymax - 1 : Y[i3];
    this.edge(0, X[i1], Y[i1], X[i0], Y[i0]);
    this.edge(0, X[i0], Y[i0], X[i3], Y[i3]);
    this.edge(1, X[i1], Y[i1], X[i2], Y[i2]);
    this.edge(1, X[i2], Y[i2], X[i3], Y[i3]);
    const base = (hw << 8) + 0x80;
    const out = fb.pixels;
    const W = fb.width;
    const spans = this.spans;
    const rz = (st.rz = st.rz || {});
    rz.cosz = cosz; // 0x132478
    rz.sinz = sinz; // 0x13247c
    const page = this.g.d(0x131365);
    const lin = (row) => ((page << 16) + row * 640) | 0;
    this.selectBank(sx16(lin(top) >>> 16));
    this.selectBank(sx16(lin(bottom < top ? top : bottom + 1) >>> 16));
    rz.row = 0xa0000 + (lin(bottom < top ? top : bottom + 1) & 0xffff); // 0x132480
    for (let yy = top; yy <= bottom; yy++) {
      let L = spans[(yy * 2) & 0x3ff] | 0; // table rows are 8 bytes; see edge()
      let R = spans[(yy * 2 + 1) & 0x3ff] | 0;
      if (R < st.xmin || L >= st.xmax) continue;
      if (L >= R) continue;
      if (L < st.xmin) L = st.xmin;
      if (R >= st.xmax) R = st.xmax - 1;
      let u = (base + Math.imul(L - x, cosz) - Math.imul(yy - y, sinz) + 2) | 0;
      let v = (base + Math.imul(yy - y, cosz) + Math.imul(L - x, sinz) + 2) | 0;
      rz.u = u; // 0x132470
      rz.v = v; // 0x132474
      let p = yy * W + L;
      for (let n = R - L + 1; n > 0; n--, p++) {
        const px = buf[(((v >> 8) & 0xff) << 8 | ((u >> 8) & 0xff)) & 0x3fff];
        if (px !== 0) out[p] = px;
        u = (u + cosz) | 0;
        v = (v + sinz) | 0;
      }
    }
  }

  // 0x3dcb1: write the x of one polygon side (0 left, 1 right) for rows y0..y1 into the
  // span table (0x1eaca8, 8 bytes per row), in 8.8 fixed point (+0x80 left, -0x7f right).
  edge(side, x0, y0, x1, y1) {
    const st = this.st;
    if (y0 === y1 || y0 >= st.ymax) return;
    if (y1 < st.ymin) return;
    const slope = Math.trunc(((x1 - x0) << 8) / (y1 - y0)) | 0;
    let acc = ((x0 << 8) + (side === 0 ? 0x80 : -0x7f)) | 0;
    for (let yy = y0; yy <= y1; yy++) {
      if (yy >= st.ymin && yy < st.ymax) this.spans[(yy * 2 + side) & 0x3ff] = acc >> 8;
      acc = (acc + slope) | 0;
    }
  }

  // ---- draw_bridges 0x2a649: 12 records of 0x1a bytes at 0xff3d4 (BRIDGEnn.DAT) ----
  // +0 x, +2 y (0xffff = none), +4/+6 width/height, +8/+0xa build progress, +0xc
  // orientation (0 horizontal), +0xe segments, +0xf flags (bit 1 = built). The timer and
  // destruction bookkeeping before the draw is simulation (not done here).
  //   built: segments from (x+16, y) (horizontal, sprite [0x107dd8]+1 via [0xf42f0]) or
  //     (x, y+16) (vertical, [0x107dd8] via [0xf42ec]), CL = [+0xe]-1 segments (8-bit);
  //   unbuilt with [+8] != 0xffff and [+8] <= [+0xa]>>1: construction sprites 0x2a7b5.
  // Each segment is skipped unless -0x40 < x-sx < xmax and -0x40 < y-sy < ymax (32-bit).
  drawBridges(fb) {
    const g = this.g;
    const m = this.m;
    const sx = g.d(0xf3f60) | 0;
    const sy = g.d(0xf3f64) | 0;
    const vis = (x, y) => {
      const ax = (x - sx) | 0;
      const by = (y - sy) | 0;
      return ax > -0x40 && ax < this.st.xmax && by > -0x40 && by < this.st.ymax ? [ax, by] : null;
    };
    for (let i = 0; i < 12; i++) {
      const a = S(0xff3d4) + i * 0x1a;
      if (m.u16(a) === 0xffff) continue;
      const vertical = m.u16(a + 0xc) !== 0;
      if (m.u8(a + 0xf) & 2) {
        let x = m.u16(a) + (vertical ? 0 : 0x10);
        let y = m.u16(a + 2) + (vertical ? 0x10 : 0);
        let cl = (m.u8(a + 0xe) - 1) & 0xff;
        do {
          const p = vis(x, y);
          if (p) {
            const c = g.w(0x107dd8);
            if (vertical) this.blit(fb, p[0], p[1], c); // word test (0x2a756)
            else this.blit(fb, p[0], p[1], c + 1);
          }
          if (m.u8(a + 0xc) !== 0) y += 0x10; // byte test (0x2a771)
          else x += 0x10;
          cl = (cl - 1) & 0xff;
        } while (cl !== 0);
      } else {
        const half = m.u16(a + 0xa) >> 1;
        if (m.u16(a + 8) === 0xffff || sx16(m.u16(a + 8)) > sx16(half)) continue;
        // 0x2a7b5: alternating construction sprites from (x+16, y+16)
        let toggle = 0;
        let x = m.u16(a) + 0x10;
        let y = m.u16(a + 2) + 0x10;
        let cl = (((m.u16(a + (vertical ? 6 : 4)) >> 4) - 2) & 0xff);
        do {
          const p = vis(x, y);
          if (p) this.blit(fb, p[0], p[1], ((vertical ? g.w(0x1c4c93) : g.w(0x1c4c95)) + toggle) & 0xffff);
          toggle ^= 1;
          if (m.u8(a + 0xc) !== 0) y += 0x10;
          else x += 0x10;
          cl = (cl - 1) & 0xff;
        } while (cl !== 0);
      }
      // 0x2a566 (after each record): only formats a timer with 0x69c7e, no drawing
    }
  }

  // ---- draw_squashed_robots 0x495ea: 50 records of 6 bytes at 0x17a8b4 ----
  // +0 x (0 = free; negative = mirrored: -x and sprite+1), +2 y, +4 colour slot. Sprite
  // [0x133084] (+1), then 0x13d at the same place (0x13e if the SCREEN x is negative - the
  // original negates a copy and reloads the position, 0x49676..0x49686). View test: 16-bit,
  // -0x10 <= x-sx <= xmax and -0x10 <= y-sy <= ymax.
  drawSquashedRobots(fb) {
    const g = this.g;
    const m = this.m;
    for (let i = 0; i < 0x32; i++) {
      const a = S(0x17a8b4) + i * 6;
      if (m.u16(a) === 0) continue;
      this.setColour(m.u8(a + 4));
      let ax = m.u16(a);
      let cx = g.w(0x133084);
      if (ax & 0x8000) { ax = (-ax) & 0xffff; cx = (cx + 1) & 0xffff; }
      ax = sx16((ax - g.w(0xf3f60)) & 0xffff);
      if (ax < -0x10 || ax > sx16(this.st.xmax & 0xffff)) continue;
      const bx = sx16((m.u16(a + 2) - g.w(0xf3f64)) & 0xffff);
      if (bx < -0x10 || bx > sx16(this.st.ymax & 0xffff)) continue;
      this.blit(fb, ax, bx, cx);
      this.blit(fb, ax, bx, ax < 0 ? 0x13e : 0x13d);
    }
  }

  // ---- print_made_guns_list 0x274a6: icons over the playfield ----
  // While the player's fort flag (0x10d43d + [0xfe91d]) is set: for each of the player's
  // buildings (owner team & 3 = [0xfe91d]) whose +0x4b is not 0xff, sprite 0x12d7 at the
  // current slot (from (8,8), 16 px right per icon: 0x27603), then if +0x4c.. hold more
  // entries the count icons 0x12aa / 0x1283+n (0x275b7); the slot moves 16 px down per
  // building and wraps to the next column of 32 px at [0xf412c]-32 (SVGA) or 200-32.
  drawMadeGunsList(fb) {
    const g = this.g;
    const m = this.m;
    const team = g.b(0xfe91d);
    if (g.b(0x10d43d + team) === 0) return;
    let x = 8;
    let y = 8;
    let col = 8;
    let limit = (g.b(0xff352) !== 0 ? g.d(0xf412c) : 0xc8) - 0x20;
    for (let i = 0; i < 0x23; i++) {
      const a = S(0x17c0d8) + i * 0x50;
      if (m.u8(a + 4) === 0xff) continue;
      if ((m.u8(m.u32(a + 0x1e) + 8) & 3) !== team) continue;
      if (m.u8(a + 0x4b) === 0xff) continue;
      this.blit(fb, x, y, 0x12d7);
      x += 0x10;
      let n = 0;
      if (m.u8(a + 0x4c) !== 0xff) { n++; if (m.u8(a + 0x4d) !== 0xff) { n++; if (m.u8(a + 0x4e) !== 0xff) n++; } }
      if (n !== 0) {
        this.blit(fb, x + 2, y + 3, 0x12aa);
        this.blit(fb, x + 9, y + 3, 0x1283 + n);
      }
      y += 0x10;
      if (y >= limit) { y = 8; col += 0x20; }
      x = col;
    }
  }

  // ---- print_conf_cursor 0x4d580: sprite [0x13527c] at ([0x135274], [0x135278]) ----
  drawConfCursor(fb) {
    const g = this.g;
    if (g.d(0x13527c) === 0xffffffff) return;
    this.blit(fb, g.d(0x135274), g.d(0x135278), g.d(0x13527c));
  }

  // The effect draws of the pass in their order: [0, ax, bx, cx] sprite core 0x3cf5a, [1, slot]
  // colour slot, [2, ax, bx, cx, angle, zoom] rotozoom 0x466a8 with [0xf4130] / [0xd052c] as
  // they were, [3, x, y, colour] the SVGA put-pixel FUN_0003d5d9 (no clipping: the callers
  // clip; linear offset y * 640 + x of the page, screen origin 0)
  drawFx(fb) {
    const st = this.st;
    const angle = st.f4130, zoom = st.d052c;
    for (const op of this.fxDraws) {
      switch (op[0]) {
        case 0: this.blit(fb, op[1], op[2], op[3]); break;
        case 1: this.setColour(op[1]); break;
        case 2:
          st.f4130 = op[4];
          st.d052c = op[5];
          this.rotozoom(fb, op[1], op[2], op[3]);
          break;
        case 3: {
          const o = op[2] * fb.width + op[1];
          if (o >= 0 && o < fb.pixels.length) fb.pixels[o] = op[3];
          break;
        }
        default: throw new Error(`fx draw op ${op[0]}`);
      }
    }
    st.f4130 = angle;
    st.d052c = zoom;
  }

  // Routines of the pass that draw into the viewport but are not translated: their entry
  // conditions are evaluated and g.unsupported() is raised when one of them would draw.
  // Each takes its condition from the routine's first instructions (see the doc).
  gates() {
    const g = this.g;
    const m = this.m;
    const any = (base, n, stride, empty = 0xffff) => {
      for (let i = 0; i < n; i++) if (m.u16(S(base) + i * stride) !== empty) return true;
      return false;
    };
    return {
      // pre-list
      gunPlacement: () => g.b(0x13529f) !== 0 && g.sb(0xfe92e) < 4 && !(this.drawn && this.drawn.gunGrid), // 0x4d639 (drawn by the pass: replayed)
      losDebug: () => g.b(0xff356) !== 0, // 0x6cac4 (do_robots, do_explosions, stop_gun_placement)
      // post-list
      pixelFx: () => { for (let i = 0; i < g.d(0xf41ac); i++) if (m.u16(S(0x149714) + i * 0x2c) !== 0xfc18) return true; return false; }, // 0x6c1b4
      bullets: () => any(0x17fd54, 200, 0x1c), // do_bullets 0x59f76
      missileTrails: () => any(0x16e424, 400, 10), // 0x59465
      projectiles: () => any(0x16db8c, 50, 0x2c), // 0x5896f
      shwing: () => { for (let i = 0; i < 64; i++) if (m.u32(S(0x1c4104) + i * 0x18) !== 0) return true; return false; }, // play_shwing 0x3eb7d
      objectName: () => g.d(0xf3f68) === 0 && g.d(0x1dfc91) !== 0 && (m.u8(m.u32(g.d(0x1dfc91) + 4) + 0x12) & 0x20) !== 0, // 0x19256
      cursorObject: () => g.sb(0xff37d + g.b(0xfe91d)) >= 0 && !(this.drawn && this.drawn.cursorObject), // draw_cursor_object 0x4d79b
      messages1: () => g.d(0x11d751) !== 0, // 0x1bfd4
      messages2: () => g.d(0x11d755) !== 0, // 0x1c0ed
      waypoints: () => g.b(0x11d633) !== 0 && g.d(0x11d648) !== 0, // display_waypoints 0x18c6a
      buildingBox: () => g.d(0x11eab4) !== 0 && !this.overlay, // draw_building_box 0x25974 (drawn by the pass: overlay)
      hardware: () => !this.overlay && g.d(0xf3f68) === 0 && g.d(0x11eab8) !== 0 && g.b(0x11d63a) === 0 && g.b(0x10d43d + g.b(0xfe91d)) !== 0, // 0x27333
      chat: () => g.b(0x11587b) !== 0 && g.w(0x1c4734 + 0x16d) !== 0xffff, // 0x4366e
      // 0x4366e second part: only a line that holds a message is drawn (0x43742)
      messageBox: () => g.d(0x1c5177) !== 0 && m.u16(S(0x1c4734) + ((0x49 * (g.d(0x1c517b) & 0xff)) & 0xffff)) !== 0xffff,
      network: () => g.b(0xfe91e) !== 0, // 0x43280, sync_wait 0x46a5c, 0x8b755 (multiplayer)
      recorder: () => g.b(0x1a4709) !== 0, // show_recorder_status 0x17d93
    };
  }

  // drawing the simulation recorded in this pass (Draw.log: [0, ax, bx, cx] blits, [1, slot] colours)
  replayDraws(fb, log) {
    if (!log) return;
    for (const e of log) {
      if (e[0] === 1) this.setColour(e[1]);
      else this.blit(fb, e[1], e[2], e[3]);
    }
  }

  checkGates(names) {
    const gates = this.gates();
    for (const n of names) if (gates[n]()) this.g.unsupported(n, 'untranslated drawing would run');
  }

  render(fb) {
    this.initState();
    const run = (name, f) => { if (!this.skip.has(name)) f.call(this, fb); };
    // main-loop order (0x14741..): do_scr, draw_markers, draw_building_shad, do_tracks,
    // background_animation (no drawing), draw_bridges, draw_forts, 0x4d639, draw_buildings,
    // draw_squashed_robots, show_current_order, ... simulation ..., draw_objects, ...,
    // do_sprite_list, post-list drawers, the panel copy, swap_wait (pointer)
    run('terrain', this.drawTerrain);
    run('markers', this.drawMarkers);
    run('buildingShadows', this.drawBuildingShadows);
    run('tracks', this.drawTracks);
    run('bridges', this.drawBridges);
    run('forts', this.drawForts);
    this.checkGates(['gunPlacement']);
    run('gunGrid', () => this.replayDraws(fb, this.drawn && this.drawn.gunGrid)); // FUN_0004d639 (src/game/subsys/gunplace.js)
    run('buildings', this.drawBuildings);
    run('squashed', this.drawSquashedRobots);
    run('currentOrder', () => drawCurrentOrder(this, fb)); // show_current_order 0x4d149
    this.checkGates(['losDebug']);
    run('objects', this.drawObjects);
    run('spritelist', this.drawSpriteList);
    // do_pixel_fx, do_bullets, do_missile_trails, do_projectiles, play_shwing: replayed from the
    // draws the simulation recorded in the pass (src/game/subsys/draw.js fxPixel); without a
    // recording (a captured loop head) they are gated as before
    if (this.fxDraws) run('fx', this.drawFx);
    else this.checkGates(['pixelFx', 'bullets', 'missileTrails', 'projectiles', 'shwing']);
    // selection HUD (src/render/selection.js), main-loop steps 0x1621f..0x164ea
    run('lock', () => drawLock(this, fb)); // print_lock 0x5eb6a
    run('dragBox', () => drawDragBox(this, fb)); // draw_drag_box 0x68a38
    run('commandSelect', () => drawCommandSelect(this, fb)); // call_command_select 0x1a23d
    run('targetAcquired', () => drawTargetAcquired(this, fb)); // target_aquired 0x729c1
    run('selectedName', () => drawSelectedName(this, fb)); // show_selected_name 0x19059
    run('pointedName', () => drawPointedName(this, fb, this.g.d(0x1dfc8d))); // draw_pointed_name 0x19098
    this.checkGates(['objectName', 'cursorObject', 'messages1', 'messages2', 'waypoints']);
    run('cursorObject', () => this.replayDraws(fb, this.drawn && this.drawn.cursorObject)); // draw_cursor_object 0x4d79b
    run('confCursor', this.drawConfCursor);
    run('madeGuns', this.drawMadeGunsList);
    this.checkGates(['buildingBox', 'hardware', 'chat', 'messageBox', 'network', 'recorder']);
    // what the pass drew straight onto the draw page (draw_building_box 0x25974): the session's
    // screen layer (src/host/session.js; 0xffff = not drawn)
    run('overlay', () => {
      const o = this.overlay;
      if (!o) return;
      const px = fb.pixels;
      for (let i = 0; i < o.length; i++) if (o[i] !== 0xffff) px[i] = o[i];
    });
    // panel step 0x170a2 (FUN_00036b19 -> panel copy 0x2e5df), after every viewport drawer and
    // before swap_wait, so the pointer is drawn over the panels
    run('panels', () => this.panels.render(fb));
    if (this.beforeCursor) this.beforeCursor(fb); // the page without the pointer (dialog pages)
    run('cursor', this.drawCursor);
    return fb;
  }
}
