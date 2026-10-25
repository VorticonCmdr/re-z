// An explosion on a bridge (class 0x17 cell, blast.js ground() at 0x83192): FUN_0002aa42 damages the bridge's box record (0xff3d4, 12
// of 0x1a bytes: +0 / +2 position, +4 / +6 size, +8 / +0xa hit points / maximum, +0xc orientation, +0xe, +0xf flags: bit 1 destroyed,
// bit 5 half damaged, +0x14.. the four terrain classes the bridge replaced, +0x15 the region it cut, +0x138.. that region's box), with
// the debris along it (FUN_0002abfd / FUN_0002ab8e, FUN_0002b1b2), the units and objects on a destroyed bridge killed (FUN_000638dc,
// FUN_0004943b), the cells under it turned to water (FUN_0002ad2a) and the route region it joined cut (FUN_0002b0d5).
// Static addresses in comments [static; oracle: level 9].
import { S } from '../memory.js';
import { cover } from '../cover.js';
import { nearView, playSample } from './sound.js';
import { speechRequest } from './speech.js';
import { spawnParticles } from './particles.js';
import { unitKilled } from './damage.js';
import { regionAt } from './route.js';

const s16 = (v) => (v << 16) >> 16;
const s32 = (v) => v | 0;
const UNITS = S(0x162e54);
const cellOf = (x, y) => S(0xf6910) + ((x & 0xffff) >>> 4) + (y & 0xfff0) * 8; // FUN_0005f36d

// FUN_0002ac6c: the box record (flag +0xf bit 1 clear) holding the point, or null
function boxRecord(g, ax, bx) {
  const m = g.m;
  for (let n = 0, esi = S(0xff3d4); n < 0xc; n++, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u8(esi + 0xf) & 2) continue;
    if (s16(ax) < s16(m.u16(esi))) continue;
    if (s16(ax) > s16((m.u16(esi) + m.u16(esi + 4)) & 0xffff)) continue;
    if (s16(bx) < s16(m.u16(esi + 2))) continue;
    if (s16(bx) > s16((m.u16(esi + 2) + m.u16(esi + 6)) & 0xffff)) continue;
    return esi;
  }
  return null;
}

// FUN_0002b1b2 (AX / BX = the point): one big rock particle (FUN_0006aea7: [0xff33a] cleared around the spawn, init 0x6aeca)
function debris(g, ax, bx) {
  g.setw(0xf3d47, (ax - 0xa0) & 0xffff);
  g.setw(0xf3d49, (bx - 0x5c) & 0xffff);
  g.setw(0xf3ebf, g.w(0x133096));
  g.setb(0xff342, 0xb);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  const saved = g.b(0xff33a);
  g.setb(0xff33a, 0);
  g.setd(0xf409c, S(0x6aeca));
  spawnParticles(g, 1);
  g.setb(0xff33a, saved);
  g.setd(0x132ff1, g.d(0x132ff1) + 0xa);
}

// FUN_0002abfd (orientation +0xc = 0: columns of 4 debris along x) / FUN_0002ab8e (rows along y); `half` = [0xf3e97] (CX at the call:
// 0 = destroyed, 1 = damaged: only the two middle ones of the four)
function paint(g, rec, ax, bx, half, columns) {
  const m = g.m;
  g.setw(0xf3e97, half);
  g.setd(0x11f0c4, 0x64a);
  g.setb(0xff342, 0xc);
  let n = (m.u16(rec + (columns ? 4 : 6)) >>> 4) - 2;
  g.setb(0xff32e, 0);
  if (columns) { ax = (ax + 0x10) & 0xffff; bx = (bx - 0x10) & 0xffff; }
  if (n <= 0) throw new Error('ZED.EXE 0x2ac2e: ECX count wraps');
  for (; n > 0; n--) {
    if (columns) {
      let y = bx;
      if (half === 0) debris(g, ax, y);
      y = (y + 0x10) & 0xffff;
      debris(g, ax, y);
      y = (y + 0x10) & 0xffff;
      debris(g, ax, y);
      y = (y + 0x10) & 0xffff;
      if (half === 0) debris(g, ax, y);
      ax = (ax + 0x10) & 0xffff;
    } else {
      let x = ax;
      if (half === 0) debris(g, x, bx);
      x = (x + 0x10) & 0xffff;
      debris(g, x, bx);
      x = (x + 0x10) & 0xffff;
      debris(g, x, bx);
      x = (x + 0x10) & 0xffff;
      if (half === 0) debris(g, x, bx);
      bx = (bx + 0x10) & 0xffff;
    }
  }
}

// FUN_00082794 (AX / BX): the explosion sample (the rotating list 0x13c970) when the point is near the view
function boomSample(g, ax, bx) {
  if (!nearView(g, ax, bx) || g.b(0x13446b) === 0) return;
  const id = g.b(0x13c970 + g.b(0x13c96d));
  g.setb(0x13c96d, (g.b(0x13c96d) + 1) & 7);
  playSample(g, id); // FUN_00022780 (the pan computed from [0x13c96e] is not used)
}

// FUN_000638dc (the box x0..x1, y0..y1): every active unit (not a gun with [0x1cd38b]) inside is killed by FUN_0008479d
function killUnits(g, x0, y0, x1, y1) {
  const m = g.m;
  g.setd(0xf4138, x0);
  g.setd(0xf413c, y0);
  g.setd(0xf4140, x1);
  g.setd(0xf4144, y1);
  for (let i = 0, u = UNITS; i < 0xf0; i++, u += 0xb8) {
    if (!(m.u8(u + 0x31) & 4)) continue;
    if (g.b(0x1cd38b) !== 0 && m.u8(u + 0x79) === 2) continue;
    const x = m.u16(u + 0x2c), y = m.u16(u + 0x2e);
    if (x < s32(g.d(0xf4138)) || x > s32(g.d(0xf4140))) continue;
    if (y < s32(g.d(0xf413c)) || y > s32(g.d(0xf4144))) continue;
    cover('bridge:unit');
    unitKilled(g, u); // FUN_0008479d (the box globals are pushed and popped around it)
    g.setd(0xf4138, x0);
    g.setd(0xf413c, y0);
    g.setd(0xf4140, x1);
    g.setd(0xf4144, y1);
  }
}

// FUN_0004943b (the box; ESI = the bridge record): the objects of the types 8, 0x19, 0x1a, 0x1d..0x24 (0x1b188c records) inside are
// removed and the four plane-1 cells under them get the classes saved in the bridge record +0x14.. (class 0x1c becomes 0x16)
function removeObjects(g, rec, x0, y0, x1, y1) {
  const m = g.m;
  g.setd(0xf4138, x0);
  g.setd(0xf413c, y0);
  g.setd(0xf4140, x1);
  g.setd(0xf4144, y1);
  for (let n = 0, edi = S(0x1b188c); n < 0xc8; n++, edi += 0x28) {
    if (s16(m.u16(edi)) < 0) continue;
    const q = Math.floor(((m.u32(edi + 4) - S(0xd5974)) & 0xffff) / 0x19);
    if (q > 0xff) return g.divideError(0x49472, 'object type index (DIV BL 0x19)');
    if (!(q === 8 || q === 0x19 || q === 0x1a || (q >= 0x1d && q <= 0x24))) continue;
    if (m.u16(edi) < s32(g.d(0xf4138)) || m.u16(edi) > s32(g.d(0xf4140))) continue;
    if (m.u16(edi + 2) < s32(g.d(0xf413c)) || m.u16(edi + 2) > s32(g.d(0xf4144))) continue;
    cover('bridge:object');
    const put = (esi, edx) => {
      let al = m.u8(edx) & 0x7f;
      if (al === 0x1c) al = 0x16;
      m.w8(esi, (m.u8(esi) & 0x80) | al);
    };
    let esi = cellOf(m.u16(edi), m.u16(edi + 2)) + 0x4000;
    let edx = rec + 0x14;
    put(esi, edx); esi++;
    edx++;
    put(esi, edx); esi++;
    edx++;
    esi += 0x7e;
    put(esi, edx); esi++;
    edx++;
    put(esi, edx);
    m.w16(edi, 0xffff);
  }
}

// FUN_0002ad2a (ESI = the bridge record): the plane-1 cells under it become class 0x32 at its ends and 0x2f between (FUN_0002acfd /
// FUN_0002ad06; bit 7 kept), two rows (orientation 0) or two columns
function cellsUnder(g, rec) {
  const m = g.m;
  let pushed = 0; // ECX as the routine pushes and pops it (CL = the cell count - 1): what is left in CL for the caller
  const end = (e) => m.w8(e, (m.u8(e) & 0x80) | 0x32);
  const mid = (e) => m.w8(e, (m.u8(e) & 0x80) | 0x2f);
  let ebx = cellOf(m.u16(rec), m.u16(rec + 2)) + 0x4000;
  if (m.u16(rec + 0xc) === 0) {
    ebx += 0x80;
    let cl = (m.u16(rec + 4) >>> 4) & 0xff;
    end(ebx);
    ebx += 0x80;
    end(ebx);
    ebx -= 0x80;
    ebx++;
    cl = (cl - 1) & 0xff;
    pushed = cl;
    for (;;) {
      if (cl === 1) { end(ebx); ebx += 0x80; end(ebx); ebx -= 0x80; } else { mid(ebx); ebx += 0x80; mid(ebx); ebx -= 0x80; }
      ebx++;
      cl = (cl - 1) & 0xff;
      if (cl === 0) break;
    }
  } else {
    ebx++;
    let cl = (m.u16(rec + 6) >>> 4) & 0xff;
    end(ebx);
    ebx++;
    end(ebx);
    ebx += 0x7f;
    cl = (cl - 1) & 0xff;
    pushed = cl;
    for (;;) {
      if (cl === 1) { end(ebx); ebx++; end(ebx); } else { mid(ebx); ebx++; mid(ebx); }
      ebx += 0x7f;
      cl = (cl - 1) & 0xff;
      if (cl === 0) break;
    }
  }
  return pushed;
}

// FUN_0002b0d5 (ESI = the bridge record, AX / BX its position): the route region (FUN_0004b969) holding the bridge loses the bridge
// classes 7 / 0x33 / 0x17 in its cells (the loop compares absolute x / y with the region's size words: the original's quirk), its box words
// go into the bridge record +0x138.., the record +0x15 = the region, the region's box is zeroed (no way over the bridge any more), and
// the router graph is rebuilt ([0x1f21bc])
function cutRegion(g, rec, ax, bx) {
  const m = g.m;
  const dl = regionAt(g, ax, bx);
  if (dl !== null) {
    const region = ((0x88 * dl) & 0xffff) + g.d(0xf40a8);
    let x = (m.u16(region) - 0x10) >>> 0, y = (m.u16(region + 2) - 0x10) >>> 0;
    x &= 0xffff;
    y &= 0xffff;
    const x0 = x;
    let esi = cellOf(x, y) + 0x4000;
    const ecx = m.u16(region + 4);
    let ebx = y;
    do {
      let e = esi, eax = x0;
      do {
        const dlv = m.u8(e);
        const c = dlv & 0x7f;
        if (c === 7 || c === 0x33 || c === 0x17) m.w8(e, dlv & 0x80);
        e++;
        eax += 0x10;
      } while (eax <= ecx);
      esi += 0x80;
      ebx = (ebx + 0x10) & 0xffff;
    } while (ebx <= m.u16(region + 6));
    for (let o = 0; o < 8; o += 2) m.w16(rec + 0x138 + o, m.u16(region + o));
    m.w32(rec + 0x15, region);
    for (let o = 0; o < 8; o += 2) m.w16(region + o, 0);
    g.setb(0x1f21bc, 1);
  }
  if (m.u32(rec + 0x15) === 0xfffffffc) throw new Error('ZED.EXE 0x2b1ad: DIV AX by zero (trap)');
}

// FUN_00046224 (EBP = the unit that fired): the player's unit announces the bridge (speech 0x726)
function bridgeSpeech(g, unit) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  if ((m.u8(unit + 0x31) & 3) !== g.b(0xfe91d)) return;
  g.setd(0xf4174, unit);
  speechRequest(g, 4, 0x726);
}

// FUN_0002aa42 (EDI = the class-0x17 cell hit, DL = the strength, EBP = the caller's record: +0x20 the shooter's unit). Returns CF = the
// bridge was destroyed by this hit
export function bridgeDamage(g, edi, dl, ebp) {
  const m = g.m;
  g.setd(0x115676, ebp);
  const off = (edi - S(0xfa910)) & 0xffff;
  const row = Math.floor(off / 0x80);
  if (row > 0xff) return g.divideError(0x2aa56, 'bridge cell row (DIV BL 0x80)');
  const px = ((off % 0x80) << 4) & 0xffff, py = (row << 4) & 0xffff;
  const rec = boxRecord(g, px, py);
  if (rec === null) return false;
  if (s16(m.u16(rec + 8)) <= 0) return false;
  let ax = m.u16(rec), bx = m.u16(rec + 2);
  const hp = (m.u16(rec + 8) - (dl & 0xff)) & 0xffff;
  m.w16(rec + 8, hp);
  const columns = m.u16(rec + 0xc) === 0;
  if (s16(hp) > 0) { // 0x2ab51: still standing; half damaged once
    if (s16(hp) > s16(m.u16(rec + 0xa) >>> 1)) return false;
    if (m.u8(rec + 0xf) & 0x20) return false;
    m.w8(rec + 0xf, m.u8(rec + 0xf) | 0x20);
    cover('bridge:half');
    ax = m.u16(rec);
    bx = m.u16(rec + 2);
    paint(g, rec, ax, bx, 1, columns);
    return false;
  }
  cover('bridge:destroyed');
  if (g.b(0x13c967) === 0) bridgeSpeech(g, UNITS + ((0xb8 * m.u8(g.d(0x115676) + 0x20)) & 0xffff));
  m.w16(rec + 8, 0xffff);
  m.w8(rec + 0xf, m.u8(rec + 0xf) | 2);
  paint(g, rec, ax, bx, 0, columns);
  ax = m.u16(rec);
  bx = m.u16(rec + 2);
  boomSample(g, ax, bx); // FUN_00082794
  let cx = m.u16(rec + 4) + ax, dx = m.u16(rec + 6) + bx;
  let x0 = ax, y0 = bx;
  if (m.u16(rec + 0xc) !== 0) { x0 -= 8; cx += 8; dx -= 8; } else { y0 -= 8; dx += 8; x0 += 8; cx -= 8; }
  g.setb(0x1cd38b, 1);
  killUnits(g, x0, y0, cx, dx); // FUN_000638dc
  g.setb(0x1cd38b, 0);
  removeObjects(g, rec, x0, y0, cx, dx); // FUN_0004943b
  const cl = cellsUnder(g, rec); // FUN_0002ad2a (it does not save ECX: CL = the cell count - 1)
  m.w8(rec + 0xe, cl);
  cutRegion(g, rec, ax, bx); // FUN_0002b0d5
  return true;
}
