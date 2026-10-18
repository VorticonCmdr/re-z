// Main-loop effect subsystems: animation counters, animated map cells, colour cycling, fort
// destruction flicker (static addresses in comments). Draw-time code is ported only for its
// state effects; sound goes through ./sound.js (g.env.audio).
import { S } from '../memory.js';
import { rand, randAlt } from '../core.js';
import { register } from '../pass.js';
import { playSample, panToScreenX, nearView } from './sound.js';

// FUN_0006f215 as seen by callers that use all of EAX: the high word is that of [0x11d530]
// (the last 32-bit load inside the routine before MOV AX,[0xf3cdf]).
export function randEax(g, ret) {
  const hi = g.d(0x11d530) & 0xffff0000;
  return (hi | rand(g, ret)) >>> 0;
}
export function randAltEax(g) {
  const hi = g.d(0x11d530) & 0xffff0000;
  return (hi | randAlt(g)) >>> 0;
}

// FUN_0006f2f1: map AX into [BX, CX] (16-bit DIVs). Returns EAX: high word of the input EAX.
export function rangeMap(g, eax, bx, cx) {
  bx &= 0xffff;
  cx &= 0xffff;
  if (!(bx < cx)) [bx, cx] = [cx, bx];
  cx = (cx - bx + 1) & 0xffff;
  if (cx === 0) g.unsupported(0x6f313, 'divide error in FUN_0006f2f1 (full 16-bit range)');
  const q1 = Math.floor(0xffff / cx); // DX:AX = 0:0xffff, quotient fits AX
  const c2 = (q1 + 1) & 0xffff;
  if (c2 === 0) g.unsupported(0x6f322, 'divide error in FUN_0006f2f1 (range 1)');
  const ax = eax & 0xffff;
  const q = Math.floor(ax / c2);
  return ((eax & 0xffff0000) | ((q + bx) & 0xffff)) >>> 0;
}

// FUN_0006f2ec: CALL 0x6f215 falling through into FUN_0006f2f1 (the RNG ring logs 0x6f2f1)
export function randRange(g, bx, cx) {
  return rangeMap(g, randEax(g, 0x6f2f1), bx, cx);
}

// FUN_0006f329: FUN_0006f178 then FUN_0006f2f1, result & 0xffff
export function randAltRange(g, bx, cx) {
  return rangeMap(g, randAltEax(g), bx, cx) & 0xffff;
}

// FUN_0001a900 animation: global animation phase counters, once per pass before any drawing
export function animation(g) {
  g.setb(0xfe92e, (g.b(0xfe92e) + 1) & 7);
  g.setd(0x1c5420, (g.d(0x1c5420) + 1) & 0xf);
  g.setd(0x1c5424, (g.d(0x1c5424) + 1) & 0x1f);
  g.setb(0xfe91b, ~g.b(0xfe91b));
  if (g.b(0xfe91b) !== 0) g.setw(0xf3d07, (g.w(0xf3d07) + 1) & 3);
  const c = (g.b(0xfe988) - 1) & 0xff;
  g.setb(0xfe988, c & 0x80 ? 0x16 : c);
  const k = (g.b(0xfe92d) + 1) & 0xff;
  g.setb(0xfe92d, k === 6 ? 0 : k);
}

// FUN_0001a96b background_animation: animated map cells. Table 0x15eed4, 16-byte entries:
// +0 live pointer to the animation (+1 delay or 0xff = random, +2.. 16 frame words, -1 end),
// +4 frame countdown, +5 delay countdown, +6 frame index, +7 frame reload, +8 cell index
// (row*128 + col), +0xa/+0xb 0x20 = also set the right / lower neighbour cells,
// +0xc start delay. Only entries whose row is within the view (+-2 rows) are advanced.
export function backgroundAnimation(g) {
  g.setb(0x10d47d, 0);
  let ecx = g.d(0xf3f4c);
  let ebp = S(0x15eed4);
  const y = g.w(0xf3f64);
  let eax = y - 0x20;
  if (eax < 0) eax = 0;
  eax = (eax & 0xfff0) << 3;
  let bx = (y + g.w(0xf4108)) & 0xffff;
  bx = (bx + 0x20) >>> 0; // EBX upper word is zero here
  if (((bx << 16) >> 16) > g.sw(0xf3d19)) bx = (bx & 0xffff0000) | g.w(0xf3d19);
  const ebx = (bx & 0xfff0) << 3;
  const ax16 = (eax << 16) >> 16;
  const bx16 = (ebx << 16) >> 16;
  const m = g.m;
  for (;;) {
    if (m.u32(ebp) === 0) return;
    const cell = m.s16(ebp + 8);
    if (!(ax16 > cell) && !(bx16 < cell)) {
      if (m.u8(ebp + 0xc) !== 0) m.w8(ebp + 0xc, m.u8(ebp + 0xc) - 1);
      else animateCell(g, ebp);
    }
    ebp += 0x10;
    ecx = (ecx - 1) >>> 0;
    if (ecx === 0) return;
  }
}

// FUN_0001a9e8: advance one animated-cell entry (EBP)
function animateCell(g, ebp) {
  const m = g.m;
  let ax;
  if (m.u8(ebp + 5) !== 0) {
    if (g.b(0xfe91b) !== 0) return;
    const d = (m.u8(ebp + 5) - 1) & 0xff;
    m.w8(ebp + 5, d);
    if (d !== 0) return;
    m.w8(ebp + 4, m.u8(ebp + 7));
    ax = m.u16(m.u32(ebp) + 2);
  } else {
    const c = (m.u8(ebp + 4) - 1) & 0xff;
    m.w8(ebp + 4, c);
    if (!(c & 0x80)) return;
    m.w8(ebp + 4, m.u8(ebp + 7));
    const f = (m.u8(ebp + 6) + 1) & 0xff;
    m.w8(ebp + 6, f);
    let restart = f >= 0x10;
    for (;;) {
      if (!restart) {
        const bl = (m.u8(ebp + 6) * 2 + 2) & 0xff;
        ax = m.u16((m.u32(ebp) + bl) >>> 0);
        if (ax !== 0xffff) break;
        if (m.u8(ebp + 6) === 0) return;
      }
      restart = false;
      // 0x1aa4b: end of the frame list: reload the delay (0xff = random)
      let dl = m.u8(m.u32(ebp) + 1);
      if (dl === 0xff) dl = randAlt(g) & 0xff;
      m.w8(ebp + 5, dl);
      m.w8(ebp + 6, 0);
      if (dl !== 0) return;
    }
  }
  // 0x1aa70: write the frame tile into map plane0/plane1
  const al = ax & 0xff;
  const ah = ax >> 8;
  const edi = m.u16(ebp + 8);
  const setCell = (base1, base2, v) => {
    m.w8(S(base1) + edi, v & 0xff);
    const p = S(base2) + edi;
    m.w8(p, (m.u8(p) & 0x7f) | ah);
  };
  setCell(0xf6910, 0xfa910, al);
  // FUN_0005f35c: cell index -> pixel x, y
  const px = (edi & 0x7f) << 4;
  const py = (edi & 0xffffff80) >>> 3;
  if (nearView(g, px, py)) {
    const set = g.b(0xd2402 + 0xf0 * g.b(0xf3d63));
    if (set !== 3) {
      g.setd(0xf4138, set);
      if ((m.u8(S(0xfa910) + edi) & 0x7f) === 9 && m.u8(ebp + 6) === 0) {
        if (g.d(0xf4138) === 4) randomWaterSound(g);
        else {
          g.setb(0x134471, 0xff);
          if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x76));
          panToScreenX(g, g.b(0x134471));
        }
      }
    }
  }
  // 0x1ab17: neighbour cells
  const right = m.u8(ebp + 0xa) === 0x20;
  if (m.u8(ebp + 0xb) === 0x20) {
    if (right) {
      setCell(0xf6911, 0xfa911, al + 1);
      setCell(0xf6990, 0xfa990, al + 0x14);
      setCell(0xf6991, 0xfa991, al + 0x15);
    } else {
      setCell(0xf6990, 0xfa990, al + 0x14);
    }
  } else if (right) {
    setCell(0xf6911, 0xfa911, al + 1);
  }
}

// FUN_0001ab97: random ambient sample (tileset 4)
function randomWaterSound(g) {
  const r = randAlt(g) & 3;
  const id = r === 0 ? 0x76 : r === 1 ? 0x75 : r === 2 ? 0x69 : -1;
  if (id < 0) return;
  const al = playSample(g, id) & 0xff;
  if (al === 0xff) return;
  g.setb(0x11d731, al);
  g.setb(0x11d631, 1);
}

// FUN_0001a887 change_cycled_colours: while [0x11d634] >= 0, load 21 colours (0xa5..0xb9)
// of the cycle step [0x11d634] from 0x1dfc96 into the DAC and the fade state 0x1fb7dc.
export function changeCycledColours(g) {
  const step = g.sb(0x11d634);
  if (step < 0) return;
  let esi = S(0x1dfc96) + ((0x15 * (step & 0xff)) & 0xffff) * 3;
  let edi = S(0x1fbf98);
  const m = g.m;
  for (let i = 0; i < 0x15; i++) {
    const r = m.u8(esi), gg = m.u8(esi + 1), b = m.u8(esi + 2);
    dac(g, 0xa5 + i, r, gg, b);
    m.w16(edi, r << 7);
    m.w16(edi + 2, gg << 7);
    m.w16(edi + 4, b << 7);
    edi += 0xc;
    esi += 3;
  }
}

// FUN_0008270b: one VGA DAC entry (ports 0x3c8/0x3c9) -> environment output
function dac(g, index, r, gg, b) {
  const v = g.env.video;
  if (v && typeof v.setDac === 'function') v.setDac(index, r, gg, b);
}

// FUN_0001a8f1 destroy_forts: while 0xfe932 is set, ping-pong the cycle step 0x11d634
// between 0 and 0x14 by the signed delta 0x11d635 (FUN_0001a37a).
export function destroyForts(g) {
  if (g.b(0xfe932) === 0) return;
  const s = (g.b(0x11d634) + g.b(0x11d635)) & 0xff;
  g.setb(0x11d634, s);
  if (s & 0x80) {
    g.setb(0x11d635, -g.b(0x11d635));
    g.setb(0x11d634, 0);
    return;
  }
  if (s >= 0x14) g.setb(0x11d635, -g.b(0x11d635));
}

register(0x1a900, animation);
register(0x1a96b, backgroundAnimation);
register(0x1a887, changeCycledColours);
register(0x1a8f1, destroyForts);
register(0x1a1d0, () => {}); // play_delayed_effects: a bare RET
