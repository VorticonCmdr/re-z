// Unit helpers shared by spawning and the per-pass simulation.
import { S } from './memory.js';
import { flagCell, pickupCell } from './subsys/flags.js';

const CODE = 0x20f000; // live - static for obj1
// table 0x13b624 (classes 0x64..0x70): the translated handlers
export const TERRAIN_HANDLERS = new Map([[0x78390, flagCell], [0x780d9, pickupCell]]);

const UNIT_END = 0x16dad4; // static address of the spare record after the 240 units

// signed 8-bit IDIV of AX (sign-extended AL, CBW) by `div`: returns [quotient, remainder]
function idiv8(al, div) {
  const ax = (al << 24) >> 24;
  const q = Math.trunc(ax / div);
  if (q < -128 || q > 127) throw new Error('IDIV overflow (#DE in the original)');
  return [q & 0xff, (ax - q * div) & 0xff];
}

// FUN_0007868f: update the unit's map cell pointer and terrain-dependent animation state.
export function updateMapPosition(g, ebp) {
  calcMapPosAndSpeed(g, ebp);
  const m = g.m;
  const cell = m.u32(ebp + 0x10);
  let al = m.u8((m.u32(ebp + 0x18) + (m.u8(cell) & 0x7f)) >>> 0);
  if (al & 0x80) al = 0;
  m.w8(ebp + 0x61, al);
}

// FUN_00077c48 calc_map_pos_and_speed (paths used so far; others stop in strict mode)
export function calcMapPosAndSpeed(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x2c) === 0x2710) return;
  m.w32(S(0x67193), S(0x77c59)); // debug "current routine" marker (in the code object)
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 4);
  const x = (m.u16(ebp + 0x2c) + 8) >>> 4;
  const yrow = (m.u16(ebp + 0x2e) + 8) & 0xfff0;
  const cell = S(0xfa910) + x + yrow * 8; // map plane 1 (0xf68f0 + 0x20 + 0x4000)
  m.w32(ebp + 0x10, cell);
  let eax = m.u8(cell) & 0x7f;
  if (eax === 0x17 && m.u8(ebp + 0x5c) !== 0) m.w8(g.d(0xf3f84) + 8, 0xff);
  if (m.u8(ebp + 0x30) === 0x24) {
    g.unsupported(0x77cc6, 'map position update for unit kind 0x24');
    return;
  }
  // 0x77de7
  if (ebp === S(UNIT_END)) return;
  if (m.u8(ebp + 0x79) === 1) {
    // FUN_00077eea: a robot covering a flag cell (any of its 2x2 cells) runs the flag handler
    const c = [0, 1, 0x80, 0x81].some((o) => (m.u8(cell + o) & 0x7f) === 0x23);
    if (c) flagCell(g, ebp);
  }
  let al = g.b(0x1057ea + eax);
  if (al !== 0x6d) m.w16(ebp + 0x8c, 0);
  if (al >= 0x64 && al <= 0x7f) { // JGE on the signed byte: terrain handler table 0x13b624
    m.w32(S(0x67193), S(0x77ebf));
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xfb);
    const fn = g.d(0x13b624 + (al - 0x64) * 4) - CODE;
    const h = TERRAIN_HANDLERS.get(fn);
    if (!h) {
      g.unsupported(0x77ede, `terrain handler 0x${fn.toString(16)} (table 0x13b624, class 0x${al.toString(16)})`);
      return;
    }
    h(g, ebp);
    al = 0; // the handler returns AL = 0 (SUB AL,AL) and continues at 0x77e19
  }
  m.w32(S(0x67193), S(0x77e21));
  let bl;
  if (m.u8(ebp + 0x79) === 1) {
    bl = m.u8(m.u32(ebp + 8) + 7);
    if ((m.u8(ebp + 0x31) & 0x10) || (m.u8(ebp + 0x6f) & 0x20)) al = 0xa;
  } else {
    bl = m.u8(ebp + 6);
    let dl = 0;
    if (m.u8(ebp + 0x5c) !== 0) dl = (m.u8(g.d(0xf3f84) + 9) & 8) ? 1 : 0;
    const dh = (m.u8(ebp + 0x6f) & 0x20) ? 1 : 0;
    if (dl | dh) al = 0xa;
  }
  const [q1] = idiv8(al, 10);
  const [q2] = idiv8(bl, 10);
  al = (q2 + q1) & 0xff;
  if (m.u8(ebp + 0x5c) !== 0 && m.u8(g.d(0xf3f84) + 0x3d) !== 0) al = (al + 3) & 0xff;
  al = (al + m.u8(ebp + 0x89)) & 0xff;
  if (al & 0x80) al = 0;
  if (al >= 0xd) al = 0xc;
  setSpeedTable(g, ebp, al);
  m.w8(ebp + 0x60, stepAnimFrame(g, ebp));
}

// FUN_0007a4c6 (with EBX != 0, the only form reached from FUN_00077c48)
function setSpeedTable(g, ebp, al) {
  const m = g.m;
  if (al > 0xc) throw new Error('ZED.EXE 0x7a4d3: deliberate divide by zero (speed index > 12)');
  if (m.u8(ebp + 0x88) === al) return;
  m.w8(ebp + 0x88, al);
  const p = g.d(0x107e5c + al * 4);
  m.w32(ebp + 0x20, p);
  m.w32(ebp + 0xa6, p);
  m.w32(ebp + 0xb2, p);
}

// FUN_0007a510: advance the unit's animation list; returns AL (low byte of the entry)
function stepAnimFrame(g, ebp) {
  const m = g.m;
  const eax = m.u32(ebp + 0x20);
  if (eax === m.u32(ebp + 0xa6)) {
    const next = m.u32(eax + 4);
    const v = m.u32(eax);
    if (next !== 0) {
      m.w32(ebp + 0x20, next);
      m.w32(ebp + 0xa6, next);
      m.w32(ebp + 0xb2, next);
      return v & 0xff;
    }
  }
  g.unsupported(0x7a539, 'animation script interpreter FUN_00064597');
  return 0;
}

