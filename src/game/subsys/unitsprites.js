// Sprite-list producer of the unit update and the state effects of do_sprite_list.
// Static addresses in comments; the list format is described in docs/re/NOTES.md
// ("Sprite list") and src/render/playfield.js (drawSpriteList).
//   entries:  8 bytes at 0xf4978.. (end pointer [0xf4010]): x, y, sprite, word6
//   chains:  16 bytes at 0xf55fa.. (end pointer [0xf401c])
import { S } from '../memory.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import { Playfield, MemorySprites } from '../../render/playfield.js';
import { Framebuffer } from '../../render/framebuffer.js';

const sx16 = (v) => (v << 16) >> 16;
const sx8 = (v) => (v << 24) >> 24;

// ---------------------------------------------------------------------------------------
// FUN_0007bf86 / FUN_0007bfae: in-place quicksort of the list on the y word (signed),
// translated move for move (the temporary entry lives at 0xf3fc4..0xf3fcb and the scans
// may read the 8 bytes before the list, 0xf4970).
export function sortSpriteList(g) {
  const m = g.m;
  let ebp = (g.d(0xf4010) - 8) >>> 0;
  if (ebp === S(0xf4978)) return;
  let ebx = S(0xf4970);
  if (ebp <= ebx) return;
  quick(g, ebp + 2, ebx + 2);
}

function copy8(m, dst, src) {
  m.w32(dst, m.u32(src));
  m.w32(dst + 4, m.u32(src + 4));
}

function quick(g, ebp, ebx) {
  const m = g.m;
  const tmp = S(0xf3fc4);
  // explicit stack instead of recursion (the original recurses: same order of work)
  const work = [[ebp, ebx]];
  while (work.length) {
    [ebp, ebx] = work.pop();
    if (ebp <= ebx) continue;
    const ax = m.s16(ebp);
    let esi = ebx - 8;
    let edi = ebp;
    while (edi > esi) {
      do esi += 8; while (ax > m.s16(esi));
      do edi -= 8; while (ax < m.s16(edi));
      // swap entries (ESI-2) and (EDI-2) through the temporary
      m.w32(tmp, m.u32(esi - 2));
      m.w32(tmp + 4, m.u32(esi + 2));
      copy8(m, esi - 2, edi - 2);
      copy8(m, edi - 2, tmp);
    }
    // 0x7c008 (MOVSD copies [ESI] to [EDI])
    copy8(m, edi - 2, esi - 2);
    copy8(m, esi - 2, ebp - 2);
    copy8(m, ebp - 2, tmp);
    // recurse (lo part first, then hi part)
    work.push([ebp, esi + 8]);
    work.push([esi - 8, ebx]);
  }
}

// FUN_0007c057 do_sprite_list: sorts the list, then draws it. The pixels are produced by
// src/render/playfield.js; here only the memory the drawing code writes is reproduced
// (remap table, 0xff324, 0xd052c, 0xf4130, 0x115661.., 0x13be26, rotozoom buffers and
// globals, the SVGA bank variables, FUN_0003cf5a's locals).
export function doSpriteList(g) {
  g.setw(0xd052c, 0);
  sortSpriteList(g);
  const pf = new Playfield(g.m, new MemorySprites(g), { strict: g.strict });
  pf.g = g;
  pf.initState();
  pf.drawSpriteList(new Framebuffer());
  pf.commitDrawState();
}

register(0x7c057, doSpriteList);

// ---------------------------------------------------------------------------------------
// Unit sprite-list producer: the common tail of the unit update, entered by
// `JMP 0x0007b8cc` at the end of FUN_0005f92f (unit at `ebp`, a live address). It appends
// the unit's list entry, or chain records for units that wade, stand behind a building or
// fort, or are drawn from several sprites (state 9 / +0x79 = 1), and updates unit fields
// +0x62 (bit 2 cleared), +0x93 (wading depth), +0x94; FUN_000625ce/FUN_000626ae may switch
// a wading unit into the drowning state 0x2a. RNG calls inside: 0x7c706 (deep water),
// 0x6f2f1 (wading, via FUN_0006f2ec), 0x62665/0x62746 (drowning start).
export function appendUnitSprites(g, ebp) {
  new UnitSprites(g, ebp).run();
}

// Water idle starters used by FUN_0005fa8e; true = started (CF clear)
export const waterIdle626ae = (g, ebp) => new UnitSprites(g, ebp).drown626ae();
export const waterIdle625ce = (g, ebp) => new UnitSprites(g, ebp).drown625ce();
export const waterIdle62757 = (g, ebp) => new UnitSprites(g, ebp).water62757();

const CHAIN_CLASSES = [0x1e, 0x1f, 0x2c, 0x3e, 0x3f, 0x40, 0x41, 0x42];
const CHAIN_CLASSES_24 = [0x30, 0x32, 0x2f, 0x39, 0x3a, 0x38];
const SHALLOW = [0x09, 0x26, 0x27, 0x2a]; // FUN_000622f9: terrain classes with CF clear

class UnitSprites {
  constructor(g, ebp) {
    this.g = g;
    this.m = g.m;
    this.ebp = ebp;
  }

  ub(o) { return this.m.u8(this.ebp + o); }
  uw(o) { return this.m.u16(this.ebp + o); }
  setub(o, v) { this.m.w8(this.ebp + o, v & 0xff); }
  levelSet() { return this.g.b(0xd2402 + ((0xf0 * this.g.b(0xf3d63)) & 0xffff)); }

  // AL(+0x39) * byte[t+2] + word[t] (+ word +0x32), t = 0x13ba18 + 4*state
  frameSprite(state, withFrame = true) {
    const tb = S(0x13ba18) + (state & 0xff) * 4;
    let ax = (((this.ub(0x39) * this.m.u8(tb + 2)) & 0xffff) + this.m.u16(tb)) & 0xffff;
    if (withFrame) ax = (ax + this.uw(0x32)) & 0xffff;
    return ax;
  }

  // AL = +0x62 & 7 (taken before bit 2 of +0x62 is cleared)
  colourBits() {
    const al = this.ub(0x62) & 7;
    if (al & 4) this.setub(0x62, this.ub(0x62) & 0xfb);
    return al;
  }

  // 16-bit view test (0x7b8f6 / 0x7c340): [screen x, screen y] or null
  inView() {
    const g = this.g;
    const ax = (this.uw(0x2c) - g.w(0xf3f60)) & 0xffff;
    if (sx16(ax) <= -0x20) return null;
    if (sx16((ax - 0x20) & 0xffff) >= sx16(g.w(0xf4104))) return null;
    const bx = (this.uw(0x2e) - g.w(0xf3f64)) & 0xffff;
    if (sx16(bx) <= -0x30) return null;
    if (sx16((bx - 0x20) & 0xffff) >= sx16(g.w(0xf4108))) return null;
    return [ax, bx];
  }

  run() {
    const g = this.g;
    const m = this.m;
    g.setb(0x13be20, this.levelSet());
    g.setb(0xf3e95, 0);
    if (this.water()) return; // FUN_0007c298: CF
    const p = this.inView();
    if (!p) return;
    const [ax, bx] = p;
    if (!(this.ub(0x67) & 4)) return;
    if (g.b(0x1c4c6c) !== 0 || g.d(0xf4010) >= S(0xf55f8) || g.d(0xf401c) >= S(0xf68ba)) {
      g.setb(0x1c4c6c, 1);
      return;
    }
    // 0x7b989: class byte of the unit's [+0x10] record
    const dl = m.u8(m.u32(this.ebp + 0x10)) & 0x7f;
    if (CHAIN_CLASSES.includes(dl) || (this.ub(0x30) === 0x24 && CHAIN_CLASSES_24.includes(dl))) {
      if (this.chainPath(ax, bx)) return;
    }
    this.entryPath(ax, bx);
  }

  // 0x7ba15: the unit's own entry
  entryPath(ax, bx) {
    const g = this.g;
    const m = this.m;
    if (this.ub(0x35) === 0x44) { this.state44(ax, bx); return; }
    let edi = g.d(0xf4010);
    g.setw(0x13be21, ax);
    m.w16(edi, ax);
    const y = (sx8(this.ub(0x73)) + bx) & 0xffff;
    g.setw(0x13be23, y);
    m.w16(edi + 2, y);
    edi += 4;
    const bl = this.ub(0x35);
    if (bl === 9) { this.composite(edi); return; }
    if (bl === 0x43) { this.state43(edi); return; }
    if (bl === 0x12) return; // 0x7bbf7: x, y written, the entry is not counted
    if (this.ub(0x79) === 1) { this.composite(edi); return; }
    let sprite = null;
    if (this.ub(0x79) === 2) sprite = this.vehicle(edi);
    if (sprite === null) sprite = this.frameSprite(bl); // 0x7bd69
    m.w16(edi, sprite);
    const al = this.colourBits();
    m.w16(edi + 2, al | (((-this.ub(0x73)) & 0xff) << 8));
    g.setd(0xf4010, edi + 4);
  }

  // 0x7bc14: vehicles (+0x79 = 2): position offsets for states 0x32..0x34 and the weapon
  // frame sprite when [+0x81] != -1 (null: the frame sprite)
  vehicle(edi) {
    const m = this.m;
    const st = this.ub(0x35);
    const add = (tbl) => {
      const e = S(tbl) + this.ub(0x39) * 4;
      m.w16(edi - 4, m.u16(edi - 4) + m.u16(e));
      m.w16(edi - 2, m.u16(edi - 2) + m.u16(e + 2));
    };
    const w81 = this.uw(0x81);
    let hi;
    let dyLow = 0xc;
    if (st === 0x32) {
      if (w81 === 0xffff) return null;
      add(0x13bdc0);
      hi = 0x974;
    } else if (st === 0x33) {
      add(0x13bde0);
      if (w81 === 0xffff) return null;
      hi = 0x970;
    } else if (st === 0x34) {
      add(0x13be00);
      if (w81 === 0xffff) return null;
      hi = 0x978;
    } else {
      if (w81 === 0xffff) return null;
      hi = 0x96c;
      dyLow = 8;
    }
    if (sx16(w81) < 3) {
      m.w16(edi - 4, m.u16(edi - 4) + 0xc);
      m.w16(edi - 2, m.u16(edi - 2) + dyLow);
      return (w81 + 0x96c) & 0xffff;
    }
    return (w81 + hi) & 0xffff;
  }

  // 0x7ba52: state 0x43: frame entry, then a column of 0x1737/0x1738 (and 0x1739)
  state43(edi) {
    const g = this.g;
    const m = this.m;
    m.w16(edi, this.frameSprite(0x43));
    const al = this.colourBits();
    m.w16(edi + 2, al | (((-this.ub(0x73)) & 0xff) << 8));
    edi += 4;
    g.setd(0xf4010, edi);
    if (sx8(this.ub(0x32)) < 2) return;
    let ecx = this.uw(0x7f); // the high word of ECX is the do_robots loop counter's: 0
    if (ecx === 0) { g.unsupported(0x7bad7, 'LOOP with ECX = 0'); return; }
    const ax = (g.w(0x13be21) - 2) & 0xffff;
    let bx = (g.w(0x13be23) + 8) & 0xffff;
    const dx = ((-this.ub(0x73)) & 0xff) << 8;
    do {
      m.w16(edi, ax);
      m.w16(edi + 2, bx);
      m.w16(edi + 4, ecx === 1 ? 0x1738 : 0x1737);
      m.w16(edi + 6, dx);
      edi += 8;
      bx = (bx + 4) & 0xffff;
    } while (--ecx !== 0);
    g.setd(0xf4010, edi);
    if (!(this.ub(0x7c) & 1)) return;
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w16(edi + 4, 0x1739);
    m.w16(edi + 6, dx);
    g.setd(0xf4010, edi + 8);
  }

  // 0x7bb11: state 0x44
  state44(ax, bx) {
    const g = this.g;
    const m = this.m;
    g.setw(0x13be21, ax);
    g.setw(0x13be23, (sx8(this.ub(0x73)) + bx) & 0xffff);
    const w32 = sx16(this.uw(0x32));
    if (w32 < (g.b(0x13be20) === 4 ? 5 : 3)) {
      const e = g.d(0xf4010); // 0x7bb46 (inside PUSHAD/POPAD)
      m.w16(e, g.w(0x13be21));
      m.w16(e + 2, g.w(0x13be23));
      m.w16(e + 4, this.frameSprite(0, false));
      const al = this.colourBits();
      m.w16(e + 6, al | (((-this.ub(0x73)) & 0xff) << 8));
      g.setd(0xf4010, e + 8);
    }
    const e = g.d(0xf4010);
    m.w16(e, g.w(0x13be21));
    m.w16(e + 2, (g.w(0x13be23) - (w32 >= 7 ? 0xc : 0x10)) & 0xffff);
    let s = this.frameSprite(0x44, false);
    if (g.b(0x13be20) !== 4) s = (s + 0x12) & 0xffff;
    m.w16(e + 4, (s + this.uw(0x32)) & 0xffff);
    m.w16(e + 6, this.ub(0x62)); // AL = +0x62 (all bits), AH = 0
    g.setd(0xf4010, e + 8);
  }

  // 0x7bda1: chain record for a unit possibly hidden by a building or fort. Returns true
  // when the chain record was emitted; false continues with the plain entry (0x7be40).
  chainPath(ax0, bx0) {
    const g = this.g;
    const m = this.m;
    const entry = g.d(0xf4010);
    m.w16(entry + 6, 0xffff);
    m.w16(entry + 4, (g.d(0xf401c) - S(0xf55fa)) & 0xffff);
    const edi = g.d(0xf401c);
    m.w16(edi, ax0);
    g.setw(0x13be21, ax0);
    m.w16(edi + 2, bx0);
    g.setw(0x13be23, bx0);
    g.setd(0xf4138, 2);
    const ax = ax0;
    let bx = bx0;
    let hit = false;
    for (;;) {
      const mx = (ax + g.w(0xf3f60)) & 0xffff;
      const my = (bx + g.w(0xf3f64)) & 0xffff;
      let cf = false;
      if (this.ub(0x30) === 0x24) cf = buildingAt(g, mx, my, true); // FUN_00028f3f
      if (!cf) cf = buildingAt(g, mx, my, false); // FUN_00028e6e
      if (cf) { hit = true; break; }
      if (m.u8(g.d(0xf4154) + 4) === 0) bx = (bx + 0x20) & 0xffff; // [0xf4154] may be stale
      g.setd(0xf4138, (g.d(0xf4138) - 1) >>> 0);
      if (g.d(0xf4138) === 0) break;
    }
    if (!hit) {
      if (!this.fortOcclusion(ax, bx, edi)) {
        g.setw(0xf3e95, 0);
        return false;
      }
    } else {
      // 0x7be46: building [0xf4154] covers the unit: clip at its edge (by side)
      const bp = g.d(0xf4154);
      const te = S(0xd6120) + ((0x4a * m.u8(bp + 4)) & 0xffff);
      const by = m.u16(bp + 2);
      const below = sx16((by - bx0 - g.w(0xf3f64)) & 0xffff) >= 0;
      const is24 = this.ub(0x30) === 0x24;
      const v = (by + m.u16(te + (is24 ? (below ? 0x44 : 0x42) : (below ? 0x40 : 0x3e)))) & 0xffff;
      m.w8(edi + 7, below ? 9 : 5);
      g.setb(0xf3e95, below ? 8 : 4);
      m.w16(edi + (below ? 0xc : 0xa), v);
      g.setw(0xf3e97, v);
    }
    // 0x7bf25: EBX is the original screen y again, so BL is its low byte
    if (this.ub(0x35) === 9 || (bx0 & 0xff) === 0x12 || this.ub(0x79) === 1) return false;
    m.w16(edi + 4, this.frameSprite(this.ub(0x35)));
    m.w8(edi + 6, this.colourBits());
    m.w8(edi + 8, 0x10);
    g.setd(0xf401c, g.d(0xf401c) + 0x10);
    g.setd(0xf4010, g.d(0xf4010) + 8);
    return true;
  }

  // FUN_0007c77f: inside a fort's rectangle -> clip at the fort's edge (CF)
  fortOcclusion(ax, bx, edi) {
    const g = this.g;
    const m = this.m;
    const esi = (sx16(ax) + (g.d(0xf3f60) | 0)) | 0;
    const ed = (sx16(bx) + (g.d(0xf3f64) | 0)) | 0;
    const inside = (x0, y0, x1, y1) => esi >= x0 && esi <= x1 && ed >= y0 && ed <= y1; // 0x28ffd
    const hit = (flag, yAddr, add) => {
      m.w8(edi + 7, flag);
      g.setb(0xf3e95, flag - 1);
      const v = (g.w(yAddr) + add) & 0xffff;
      m.w16(edi + (flag === 5 ? 0xa : 0xc), v);
      g.setw(0xf3e97, v);
      return true;
    };
    let x = g.w(0xf3d1b);
    let y = g.w(0xf3d1d);
    if (inside(x, y, x + 0xa0, y + 0x100)) return hit(5, 0xf3d1d, 0x91);
    x = g.w(0xf3d1f);
    y = g.w(0xf3d21) - 0x38;
    if (inside(x, y, x + 0xa0, y + 0xa0)) return hit(9, 0xf3d21, 0x10);
    if (g.b(0xfe91e) === 0 || sx16(g.w(0xf3d7f)) <= 2) return false;
    x = g.w(0xf3d23);
    y = g.w(0xf3d25) - 0x38;
    if (inside(x, y, x + 0xa0, y + 0xa0)) return hit(9, 0xf3d25, 0x10);
    if (sx16(g.w(0xf3d7f)) <= 3) return false;
    x = g.w(0xf3d27);
    y = g.w(0xf3d29);
    if (inside(x, y, x + 0xa0, y + 0xa0)) return hit(5, 0xf3d29, 0x91);
    return false;
  }

  // FUN_0007c298: the wading depth +0x93 moves one step per pass towards the value of
  // table 0x10742c for the class of the cell under (x+5, y+11). CF (true) = no entry here.
  water() {
    const g = this.g;
    const m = this.m;
    if (g.b(0x11ed8a) !== 0) return false;
    const cell = mapCell(this.uw(0x2c) + 5, this.uw(0x2e) + 0xb);
    const dl = sx8(g.b(0x10742c + (m.u8(cell + 0x4000) & 0x7f)));
    const d = sx8(this.ub(0x93));
    if (dl > d) this.setub(0x93, this.ub(0x93) + 1);
    else if (dl < d) this.setub(0x93, this.ub(0x93) - 1);
    const v = this.ub(0x93);
    if (v >= 0x10) {
      this.deepWater();
      return true;
    }
    if (v === 0) return false;
    if (this.levelSet() === 3) { // FUN_0007c74a
      g.unsupported(0x7c76c, 'unit death in water (FUN_00060a52)');
      return true;
    }
    this.wading();
    return true;
  }

  // FUN_0007c700: once in 64 passes a splash effect (FUN_00085c8b, kind 0x19)
  deepWater() {
    const g = this.g;
    if ((rand(g, 0x7c706) & 0x3f) !== 0) return;
    g.setw(0xf3e93, 0);
    g.setw(0xf3e95, 0);
    g.setb(0xf3e97, 0x10);
    startEffect(g, this.uw(0x2c), (this.uw(0x2e) - 0x10) & 0xffff, 0x19, 0xffffffff, 0xffffffff, 2, 0xff);
  }

  // FUN_0007c30d: wading unit: may start drowning, then a chain record shortened by the
  // depth (flags 3: end + height clip)
  wading() {
    const g = this.g;
    const m = this.m;
    const r = randRange(g, 1, this.ub(0x35) <= 1 ? 0x3ff : 0xfff);
    if (r === 1) this.drown626ae();
    if (r === 2) this.drown625ce();
    const p = this.inView();
    if (!p) return;
    let [ax, bx] = p;
    const entry = g.d(0xf4010);
    m.w16(entry + 6, 0xffff);
    m.w16(entry + 4, (g.d(0xf401c) - S(0xf55fa)) & 0xffff);
    let edi = g.d(0xf401c);
    const depth = this.ub(0x93);
    const st = this.ub(0x35);
    if (st === 0x44) { // 0x7c425
      g.setb(0x13be25, 0);
      const w32 = sx16(this.uw(0x32));
      const small = w32 < (g.b(0x13be20) === 4 ? 5 : 3);
      if (small) {
        m.w16(edi, ax);
        g.setw(0x13be21, ax);
        g.setw(0x13be23, bx);
        m.w16(edi + 2, (bx + depth) & 0xffff);
        const tb = S(0x13ba18);
        m.w16(edi + 4, (((4 * m.u8(tb + 2)) & 0xffff) + m.u16(tb)) & 0xffff);
        m.w8(edi + 6, this.colourBits());
        m.w8(edi + 7, 2);
        m.w8(edi + 8, (0x10 - depth) & 0xff);
        g.setd(0xf401c, g.d(0xf401c) + 0x10);
        ax = g.w(0x13be21);
        bx = g.w(0x13be23);
      }
      edi = g.d(0xf401c);
      m.w16(edi, ax);
      if (small) bx = (bx - 0x10 + ((this.uw(0x32) << 1) & 0xffff)) & 0xffff;
      else if (g.b(0x13be20) !== 4) { if (w32 < 5) bx = (bx - 0x10) & 0xffff; } else if (w32 < 7) bx = (bx - 0x10) & 0xffff;
      m.w16(edi + 2, bx);
      let s = this.frameSprite(0x44, false);
      if (this.levelSet() !== 4) s = (s + 0x12) & 0xffff;
      m.w16(edi + 4, (s + this.uw(0x32)) & 0xffff);
      m.w8(edi + 6, this.ub(0x62) & 7);
      m.w8(edi + 7, 3);
      m.w8(edi + 8, 0x20);
      g.setd(0xf401c, g.d(0xf401c) + 0x10);
      g.setd(0xf4010, g.d(0xf4010) + 8);
      return;
    }
    if (st === 0x43) { // 0x7c571
      g.setb(0x13be20, this.levelSet());
      m.w16(edi, ax);
      g.setw(0x13be21, ax);
      bx = (bx + depth) & 0xffff;
      g.setw(0x13be23, bx);
      m.w16(edi + 2, bx);
      m.w16(edi + 4, this.frameSprite(0x43));
      const cl = (0x10 - depth) & 0xff;
      m.w8(edi + 6, this.colourBits());
      m.w8(edi + 7, 2);
      m.w8(edi + 8, cl);
      g.setd(0xf401c, g.d(0xf401c) + 0x10);
      if (this.ub(0x7f) === 0) {
        m.w8(edi - 9, m.u8(edi - 9) | 1); // sic: [EDI-9]
      } else {
        edi = g.d(0xf401c);
        let ecx = this.uw(0x7f);
        const x2 = (g.w(0x13be21) - 2) & 0xffff;
        let y2 = (g.w(0x13be23) + 8) & 0xffff;
        do {
          const b81 = this.ub(0x81);
          if (ecx === 1 && b81 !== 0xff && sx8(b81) < 9) {
            m.w16(edi, x2);
            m.w16(edi + 2, (y2 + 1) & 0xffff);
            m.w16(edi + 4, (b81 + (g.b(0x13be20) === 1 ? 0x1074 : 0x187d)) & 0xffff);
            m.w8(edi + 6, 0);
            m.w8(edi + 7, 0x40);
            g.setd(0xf401c, g.d(0xf401c) + 0x10);
            edi = g.d(0xf401c);
          }
          m.w16(edi, x2);
          m.w16(edi + 2, y2);
          m.w16(edi + 4, ecx === 1 ? 0x1738 : 0x1737);
          m.w8(edi + 6, this.ub(0x62) & 7);
          m.w8(edi + 7, ecx === 1 ? 0x41 : 0x40);
          g.setd(0xf401c, g.d(0xf401c) + 0x10);
          edi += 0x10;
          y2 = (y2 + 4) & 0xffff;
          ecx = (ecx - 1) >>> 0;
        } while (ecx !== 0);
        g.setd(0xf401c, edi);
        if (this.ub(0x7c) & 1) {
          m.w8(edi - 9, m.u8(edi - 9) & 0xfe);
          m.w16(edi, x2);
          m.w16(edi + 2, y2);
          m.w16(edi + 4, 0x1739);
          m.w8(edi + 6, 0);
          m.w8(edi + 7, 9);
          m.w16(edi + 0xc, (y2 + 0x10 + g.w(0xf3f64)) & 0xffff);
          g.setd(0xf401c, g.d(0xf401c) + 0x10);
        }
      }
      g.setd(0xf4010, g.d(0xf4010) + 8);
      return;
    }
    m.w16(edi, ax);
    m.w16(edi + 2, (bx + depth) & 0xffff);
    m.w16(edi + 4, this.frameSprite(st));
    const cl = (0x10 - depth) & 0xff;
    m.w8(edi + 6, this.colourBits());
    m.w8(edi + 7, 3);
    m.w8(edi + 8, cl);
    g.setd(0xf401c, g.d(0xf401c) + 0x10);
    g.setd(0xf4010, g.d(0xf4010) + 8);
  }

  // FUN_000626ae: deep water on level sets 2/4 for the states listed at 0x1396b6
  drown626ae() {
    const g = this.g;
    const m = this.m;
    const set = this.levelSet();
    if (set !== 4 && set !== 2) return false;
    let found = false;
    for (let p = S(0x1396b6); m.u8(p) !== 0xff; p++) if (this.ub(0x35) === m.u8(p)) { found = true; break; }
    if (!found) return false;
    const cell = mapCell(this.uw(0x2c) + 5, this.uw(0x2e) + 0xb);
    if (!SHALLOW.includes(m.u8(cell + 0x3f80) & 0x7f) || !SHALLOW.includes(m.u8(cell + 0x3f00) & 0x7f)) return false;
    this.startDrowning(0x44, false, 2, 1, 0x62746);
    return true;
  }

  // FUN_000625ce: level sets 0/1, states 0/1, water on the 3x4 cells around the unit
  drown625ce() {
    const g = this.g;
    const m = this.m;
    if (this.ub(0x35) !== 0 && this.ub(0x35) !== 1) return false;
    const set = this.levelSet();
    if (set !== 0 && set !== 1) return false;
    const cell = mapCell(this.uw(0x2c) + 5, this.uw(0x2e) + 0xb);
    const col = (c) => [0x4000, 0x4080, 0x4100, 0x4180].every((o) => SHALLOW.includes(m.u8(c + o) & 0x7f)); // 0x62676
    if (!col(cell) || !col(cell - 1) || !col(cell + 1)) return false;
    this.startDrowning(0x43, true, 3, 1, 0x62665);
    return true;
  }

  // FUN_00062757: level set 1, water at the cell 2 rows below the unit
  water62757() {
    if (this.levelSet() !== 1) return false;
    const cell = mapCell(this.uw(0x2c) + 5, this.uw(0x2e) + 0xb);
    if (!SHALLOW.includes(this.m.u8(cell + 0x4100) & 0x7f)) return false;
    this.startDrowning(0x45, false, 0x10, 3, 0x627c6);
    return true;
  }

  startDrowning(kind, clear81, base, mask, ret) {
    this.setub(0x85, kind);
    this.setub(0x35, 0x2a);
    this.setub(0x86, 4);
    this.setub(0x32, 0);
    this.setub(0x7f, 0);
    if (clear81) this.setub(0x81, 0xff);
    this.setub(0x7b, randRange(this.g, 5, 7));
    this.setub(0x7c, 0);
    this.setub(0x7d, (rand(this.g, ret) & mask) + base);
  }

  // ---- 0x7c8e0: composite units (state 9, or +0x79 = 1), by unit type +0x30 ----
  composite(edi) {
    switch (this.ub(0x30)) {
      case 0x1e: return this.compA(edi, 0x13bbf0, 0x1657, 0x1c, 0x13bbaf, 0x1663, false);
      case 0x22: return this.comp22(edi);
      case 0x18: return this.comp18(edi);
      case 0x19: return this.compA(edi, 0x13bbe0, 0x14b9, 0, 0x13bb9f, 0x14d1, false);
      case 0x20: return this.comp20(edi);
      case 0x24: return this.comp24(edi);
      case 0x26: this.g.unsupported(0x7ce4d, 'type 0x26: RET without POP ECX'); return undefined;
      default: return this.compA(edi, 0x13bbd0, 0x1e8, 0xc, 0x13bb8f, 0x201, true);
    }
  }

  // prologue: the entry becomes a chain reference at (x-6, y+8); [0xf3e2d]/[0xf3e2f] =
  // x-6 / y-dy (dy 0 for the default type, 8 for 0x18, else 6)
  compPrologue(edi, dy) {
    const g = this.g;
    const m = this.m;
    g.setw(0xf3e2f, (m.u16(edi - 2) - dy) & 0xffff);
    const x = (m.u16(edi - 4) - 6) & 0xffff;
    m.w16(edi - 4, x);
    g.setw(0xf3e2d, x);
    m.w16(edi - 2, m.u16(edi - 2) + 8);
    m.w16(edi + 2, 0xffff);
    const off = (g.d(0xf401c) - S(0xf55fa)) >>> 0;
    m.w16(edi, off);
    g.setd(0xf4010, g.d(0xf4010) + 8);
    return (S(0xf55fa) + off) >>> 0;
  }

  // FUN_0007d253: clip flags and edge from 0xf3e95 / 0xf3e97
  clipOf(rec) {
    const g = this.g;
    const m = this.m;
    m.w8(rec + 7, m.u8(rec + 7) | g.b(0xf3e95));
    m.w16(rec + (g.b(0xf3e95) & 8 ? 0xc : 0xa), g.w(0xf3e97));
  }

  rec(edi, x, y, sprite, last) {
    const m = this.m;
    m.w16(edi, x);
    m.w16(edi + 2, y);
    m.w16(edi + 4, sprite);
    m.w8(edi + 6, this.ub(0x62) & this.ub(0x94));
    m.w8(edi + 7, last ? 1 : 0);
    this.clipOf(edi);
    return edi + 0x10;
  }

  compEnd(edi) {
    if (this.ub(0x62) & 4) {
      this.setub(0x62, this.ub(0x62) & 0xfb);
      this.setub(0x94, 7);
    }
    this.g.setd(0xf401c, edi);
  }

  // default type (0x7c926), 0x19 (0x7caa7), 0x1e (0x7cbe7): body, turret, (barrel), parts
  compA(edi, posTbl, base, dmg, turTbl, turBase, barrel) {
    const g = this.g;
    const m = this.m;
    edi = this.compPrologue(edi, barrel ? 0 : 6);
    const dl = this.ub(0x39) & 3;
    const e = S(posTbl) + dl * 4;
    const x = (g.w(0xf3e2d) + m.u16(e)) & 0xffff;
    const y = (g.w(0xf3e2f) + m.u16(e + 2)) & 0xffff;
    g.setw(0xf3e31, x);
    g.setw(0xf3e33, y);
    let ax = (((dl * 3 + this.ub(0x32)) & 0xff) + base) & 0xffff;
    const b = m.u32(this.ebp + 8);
    if (dmg && (m.u16(b + 0xa) >> 2) >= m.u16(b + 8)) ax = (ax + dmg) & 0xffff;
    edi = this.rec(edi, x, y, ax, false);
    const cl = m.u8(b + 0x15);
    const t = S(turTbl) + cl * 2;
    const tx = (sx8((m.u8(t) + 6) & 0xff) + g.w(0xf3e2d)) & 0xffff;
    const ty = (sx8((m.u8(t + 1) - 3) & 0xff) + g.w(0xf3e2f)) & 0xffff;
    edi = this.rec(edi, tx, ty, (cl + turBase) & 0xffff, false);
    if (barrel) {
      const p = t + 0x30;
      edi = this.rec(edi, (sx8(m.u8(p)) + tx) & 0xffff, (sx8(m.u8(p + 1)) + ty) & 0xffff, (cl + 0x209) & 0xffff, false);
    }
    edi = this.parts(edi);
    this.compEnd(edi);
  }

  // FUN_0007d277: parts from the [EBP+8] record (+4, +0x15, +0x19); the part functions
  // come from the table 0x13b9d8 (8 bytes per direction +0x15)
  parts(edi) {
    const g = this.g;
    const m = this.m;
    const b = m.u32(this.ebp + 8);
    if (m.u8(b + 4) === 0xff) {
      m.w8(edi - 9, m.u8(edi - 9) | 1); // end flag on the previous record
      return edi;
    }
    if (m.u8(b + 0x19) === 0xff) {
      this.part3b5(edi, b);
    } else {
      const dir = m.u8(b + 0x15);
      if (dir > 7) { g.unsupported(0x7d29a, `part table index ${dir}`); return edi; }
      const first = dir >= 3 && dir <= 5 ? 'part3b5' : 'part2d7';
      const second = first === 'part3b5' ? 'part2d7' : 'part3b5';
      this[first](edi, b);
      m.w8(edi + 6, this.ub(0x62) & 7);
      m.w8(edi + 7, 0);
      this.clipOf(edi);
      edi += 0x10;
      this[second](edi, b);
    }
    m.w8(edi + 6, this.ub(0x62) & 7);
    m.w8(edi + 7, 1);
    this.clipOf(edi);
    return edi + 0x10;
  }

  part2d7(edi, b) { // FUN_0007d2d7
    const g = this.g;
    const m = this.m;
    let cl = m.u8(b + 0x19);
    const bl = m.u8(b + 0x15);
    const type = this.ub(0x30);
    let cx;
    if (sx8(cl) >= 3) {
      cl = (cl - 3 + 2 * bl) & 0xff;
      cx = (cl + 0x5c0) & 0xffff;
      const e = S(type === 0x1e ? 0x13bcb0 : type === 0x19 ? 0x13bcd0 : 0x13bc70) + bl * 4;
      m.w16(edi, (m.u16(e) + g.w(0xf3e2d)) & 0xffff);
      m.w16(edi + 2, (m.u16(e + 2) + g.w(0xf3e2f)) & 0xffff);
    } else {
      cx = (cl + 0x5b8) & 0xffff;
      let ax = g.w(0xf3e2d);
      let dx = g.w(0xf3e2f);
      if (type === 0x1e) { ax += m.u16(S(0x13bc90) + bl * 4); dx += m.u16(S(0x13bc92) + bl * 4); }
      else if (type === 0x19) { ax += m.u16(S(0x13bcf0) + bl * 4); dx += m.u16(S(0x13bcf2) + bl * 4); }
      else { ax += 6; dx -= 6; }
      m.w16(edi, ax & 0xffff);
      m.w16(edi + 2, dx & 0xffff);
    }
    m.w16(edi + 4, cx);
  }

  part3b5(edi, b) { // FUN_0007d3b5
    const g = this.g;
    const m = this.m;
    const cl = m.u8(b + 4) & 0xf;
    const ch = m.u8(b + 0x15);
    const type = this.ub(0x30);
    const w = m.u16(S(type === 0x1e ? 0x13bc30 : type === 6 ? 0x13bc20 : 0x13bc40) + ch * 2);
    m.w16(edi, (sx8(w & 0xff) + g.w(0xf3e2d)) & 0xffff);
    m.w16(edi + 2, (sx8(w >> 8) + g.w(0xf3e2f)) & 0xffff);
    m.w16(edi + 4, (((ch * 3 + cl) & 0xff) + 0x215) & 0xffff);
  }

  comp20(edi) { // 0x7cd21
    const g = this.g;
    const m = this.m;
    edi = this.compPrologue(edi, 6);
    const dl = this.ub(0x39) & 7;
    const x = g.w(0xf3e2d);
    const y = g.w(0xf3e2f);
    g.setw(0xf3e31, x);
    g.setw(0xf3e33, y);
    edi = this.rec(edi, x, y, (((dl * 3 + this.ub(0x32)) & 0xff) + 0x1617) & 0xffff, false);
    const t = S(0x13bc60) + this.ub(0x39) * 2;
    const tx = (sx8(m.u8(t)) + g.w(0xf3e2d)) & 0xffff;
    const ty = (sx8(m.u8(t + 1)) + g.w(0xf3e2f)) & 0xffff;
    edi = this.rec(edi, tx, ty, (g.b(0xfe92e) + 0x162f) & 0xffff, true);
    this.compEnd(edi);
  }

  comp22(edi) { // 0x7ce4e
    const g = this.g;
    const m = this.m;
    edi = this.compPrologue(edi, 6);
    m.w16(edi, g.w(0xf3e2d));
    m.w16(edi + 2, g.w(0xf3e2f));
    const d39 = this.ub(0x39);
    if (d39 !== 0 && d39 !== 4) {
      edi = this.rec(edi, g.w(0xf3e2d), g.w(0xf3e2f), (m.u16(S(0x13bd50) + d39 * 2) + this.ub(0x32)) & 0xffff, false);
    }
    const x = g.w(0xf3e2d);
    const y = g.w(0xf3e2f);
    g.setw(0xf3e31, x);
    g.setw(0xf3e33, y);
    const b = m.u32(this.ebp + 8);
    // with [b+0x17] bit 0 the code reads the terrain class (0x7cf36) but every branch of
    // its test ends in "+0x32 & 1"; otherwise the animation counter 0xfe92e
    const add = m.u8(b + 0x17) & 1 ? this.ub(0x32) & 1 : (g.b(0xfe92e) >> 1) & 1;
    edi = this.rec(edi, x, y, (((d39 & 7) * 2 + add) + 0x15d6) & 0xffff, false);
    const cl = m.u8(b + 0x15);
    const t = S(0x13bd90) + d39 * 2;
    const tx = (sx8((m.u8(t) + 6) & 0xff) + g.w(0xf3e31) + m.u16(S(0x13bda0) + cl * 4)) & 0xffff;
    const ty = (sx8((m.u8(t + 1) - 3) & 0xff) + g.w(0xf3e33) + m.u16(S(0x13bda2) + cl * 4)) & 0xffff;
    edi = this.rec(edi, tx, ty, ((this.ub(0x98) & 1 ? 1 : 0) + cl * 2 + 0x1607) & 0xffff, true);
    this.compEnd(edi);
  }

  comp24(edi) { // 0x7d033
    const g = this.g;
    const m = this.m;
    edi = this.compPrologue(edi, 6);
    const b = m.u32(this.ebp + 8);
    const gun = () => {
      let ax = this.ub(0x96);
      if (ax & 0x80) ax = 0;
      return ((ax & 0x3f) + 0x16c2) & 0xffff;
    };
    const back = (this.ub(0x39) & 7) >= 3 && (this.ub(0x39) & 7) <= 5;
    if (back) {
      const c = m.u8(b + 0x15);
      const t = S(0x13bd70) + c * 2;
      const u = S(0x13bd60) + c * 2;
      const x = (sx8(m.u8(t)) + g.w(0xf3e2d) + sx8(m.u8(u))) & 0xffff;
      const y = (sx8(m.u8(t + 1)) + g.w(0xf3e2f) + sx8(m.u8(u + 1))) & 0xffff;
      edi = this.rec(edi, x, y, gun(), false);
    }
    const dl = this.ub(0x39) & 7;
    const x = g.w(0xf3e2d);
    const y = g.w(0xf3e2f);
    g.setw(0xf3e31, x);
    g.setw(0xf3e33, y);
    edi = this.rec(edi, x, y, (((dl * 3 + this.ub(0x32)) & 0xff) + 0x16a2) & 0xffff, false);
    const cl = m.u8(b + 0x15);
    const t = S(0x13bd60) + cl * 2;
    const tx = (sx8((m.u8(t) + 6) & 0xff) + g.w(0xf3e2d)) & 0xffff;
    const ty = (sx8((m.u8(t + 1) - 3) & 0xff) + g.w(0xf3e2f)) & 0xffff;
    if (back) {
      edi = this.rec(edi, tx, ty, (cl + 0x16ba) & 0xffff, true);
    } else {
      edi = this.rec(edi, tx, ty, (cl + 0x16ba) & 0xffff, false);
      const t2 = S(0x13bd70) + cl * 2;
      edi = this.rec(edi, (sx8(m.u8(t2)) + tx) & 0xffff, (sx8(m.u8(t2 + 1)) + ty) & 0xffff, gun(), true);
    }
    this.compEnd(edi);
  }

  comp18(edi) { // 0x7d42f
    const g = this.g;
    const m = this.m;
    edi = this.compPrologue(edi, 8);
    const dl = this.ub(0x39);
    const e = S(0x13bd10) + (dl & 7) * 4;
    const x = (g.w(0xf3e2d) + m.u16(e)) & 0xffff;
    const y = (g.w(0xf3e2f) + m.u16(e + 2)) & 0xffff;
    edi = this.rec(edi, x, y, (((dl * 3 + this.ub(0x32)) & 0xff) + 0x735) & 0xffff, false);
    const cl = m.u8(m.u32(this.ebp + 8) + 0x15);
    const t = S(0x138b84) + cl * 8;
    const u = S(0x138bc4) + dl * 8;
    const tx = (m.u32(t) + 6 + g.w(0xf3e2d) + m.u32(u) - 9) & 0xffff;
    const ty = (m.u32(t + 4) - 3 + g.w(0xf3e2f) + m.u32(u + 4) + 5) & 0xffff;
    edi = this.rec(edi, tx, ty, (cl + 0x74d) & 0xffff, true);
    this.compEnd(edi);
  }
}

// FUN_0005f36d: map cell (plane 0) of a map position
function mapCell(x, y) {
  return S(0xf6910) + ((x & 0xffff) >> 4) + (y & 0xfff0) * 8;
}

// FUN_00028e6e (alive buildings) / FUN_00028f3f (destroyed ones): building whose footprint
// contains (x, y): [0xf4154] = its record, CF. Both store x/y at 0xf3e93/0xf3e95.
export function buildingAt(g, x, y, destroyed) {
  const m = g.m;
  g.setw(0xf3e93, x);
  g.setw(0xf3e95, y);
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    const t = m.u8(a + 4);
    if (t === 0xff) continue;
    if (destroyed ? m.u16(a + 0x1c) !== 0 : m.u16(a + 0x1c) === 0) continue;
    const si = m.u16(a);
    if (sx16(si) > sx16(g.w(0xf3e93))) continue;
    const di = m.u16(a + 2);
    if (sx16(di) > sx16(g.w(0xf3e95))) continue;
    if (!destroyed && g.b(0x13ad0c) === 0 && t === 2) continue;
    const te = S(0xd6120) + ((0x4a * t) & 0xffff);
    const ax = ((m.u8(te + 0x30) << 4) + si) & 0xffff;
    let bl = m.u8(te + 0x31);
    if (m.u8(te + 4) === 0) bl = (bl - 2) & 0xff;
    const bx = ((bl << 4) + di) & 0xffff;
    if (sx16(ax) < sx16(g.w(0xf3e93))) continue;
    if (sx16(bx) < sx16(g.w(0xf3e95))) continue;
    g.setd(0xf4154, a);
    return { ax: (si + m.u8(te + 0x32)) & 0xffff, bx: (di + m.u8(te + 0x33)) & 0xffff }; // AX/BX on CF
  }
  return null;
}

// FUN_0006f2ec: rand (its CALL returns to 0x6f2f1), then FUN_0006f2f1 maps it to [bx, cx]
export function randRange(g, bx, cx) {
  const r = rand(g, 0x6f2f1) & 0xffff;
  if (bx >= cx) [bx, cx] = [cx, bx];
  const range = (cx - bx + 1) & 0xffff;
  if (range === 0) { g.unsupported(0x6f313, 'DIV by zero'); return 0; }
  const q = (Math.floor(0xffff / range) + 1) & 0xffff;
  if (q === 0) { g.unsupported(0x6f322, 'DIV by zero'); return 0; }
  return (Math.floor(r / q) + bx) & 0xffff;
}

// FUN_00085c8b: start an effect in the first free slot (FUN_000870c0: 100 x 0x40 bytes at
// 0x182f54, free = first word 0xffff). ax/bx position (negative bx: mirrored), cx kind
// (table 0x13cc15, 16 bytes per kind), edi0 optional frame list, esi0 attached object,
// dl/dh parameters; 0xf3e93/0xf3e95/0xf3e97 are inputs.
export function startEffect(g, ax, bx, cx, edi0, esi0, dl, dh) {
  const m = g.m;
  if (g.w(0xf3f17) === 0) return;
  let edi = -1;
  for (let i = 0; i < 0x64; i++) {
    if (m.u16(S(0x182f54) + i * 0x40) === 0xffff) { edi = S(0x182f54) + i * 0x40; break; }
  }
  if (edi < 0) return;
  g.setb(0x1c5185, 0);
  if (bx & 0x8000) { bx = (-bx) & 0xffff; g.setb(0x1c5185, 1); }
  if (ax & 0x8000) ax = (-ax) & 0xffff;
  m.w16(edi, ax);
  m.w16(edi + 4, ax);
  m.w16(edi + 8, ax);
  m.w16(edi + 2, bx);
  m.w16(edi + 0xa, bx);
  m.w16(edi + 0x27, g.w(0xf3e95));
  m.w8(edi + 0x2d, g.w(0xf3e93) & 0xff);
  m.w8(edi + 0x3b, g.w(0xf3e93) & 0xff);
  m.w8(edi + 0x34, g.b(0xf3e97));
  m.w8(edi + 0x3a, 0);
  m.w16(edi + 0x10, 0);
  m.w8(edi + 0x2f, 1);
  m.w8(edi + 0x35, 0);
  m.w8(edi + 0x36, 0);
  m.w8(edi + 0x37, 0);
  g.setw(0xf3e97, cx);
  const k = S(0x13cc15) + (cx & 0xff) * 16;
  m.w16(edi + 0x1e, m.u16(k + 4));
  m.w16(edi + 0x18, m.u16(k + 6));
  m.w16(edi + 0x1a, m.u16(k + 8));
  if (m.u16(k + 0xa) !== 0) m.w8(edi + 0x37, 1);
  m.w8(edi + 0x3d, m.u16(k + 0xc) & 0xff);
  m.w16(edi + 6, m.u16(k + 0xe));
  const kax = m.u16(k);
  const kbx = m.u16(k + 2);
  m.w8(edi + 0x20, kbx >> 8);
  m.w8(edi + 0x21, kbx & 0xff);
  m.w16(edi + 0x1c, kax);
  let v = ((((m.u8(edi + 0x2d) & 0xe0) >> 5) * m.u8(edi + 0x21)) + m.u16(edi + 0x1c)) & 0xffff;
  m.w16(edi + 0x16, v);
  v = (v + m.u8(edi + 0x21)) & 0xffff;
  m.w16(edi + 0x23, v);
  if (g.b(0x1c5185) !== 0) m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x10);
  m.w8(edi + 0x25, 0);
  m.w8(edi + 0x38, dh);
  if (!(dh & 0x80)) {
    m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x20);
    m.w32(edi + 0x12, esi0 >>> 0);
    m.w8(edi + 0x25, 0);
  }
  m.w8(edi + 0x2e, 0);
  m.w8(edi + 0x39, 0x10);
  m.w8(edi + 0x2f, dl);
  m.w8(edi + 0x31, dl);
  m.w8(edi + 0x30, (cx >> 8) & 0xff);
  m.w8(edi + 0x32, 0);
  m.w8(edi + 0x33, 0);
  if (edi0 !== 0xffffffff) {
    m.w8(edi + 0x35, m.u8(edi + 0x35) | 0x44);
    const w = m.u16(edi0);
    if (w !== 0x7e && w !== 0x7d && w !== 0x7c) m.w8(edi + 0x33, w >> 8);
  }
}
