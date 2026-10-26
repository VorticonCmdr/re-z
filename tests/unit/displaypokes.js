// Poke scenarios of the drawing tests (tests/unit/displaygates.test.js): a rare drawing state is forced by changing bytes of the port's state at the scenario start; the oracle starts
// from the same changed memory (tools/dev/scenario_start.mjs with POKE=name). Each function gets the session (the state after the scenario's passes) and returns [[static address, hex bytes], ...].
import { S } from '../../src/game/memory.js';
import { CRASH_ENV } from './pokescen.js';

const le16 = (v) => [v & 0xff, (v >> 8) & 0xff].map((b) => b.toString(16).padStart(2, '0')).join('');
const le32 = (v) => le16(v & 0xffff) + le16((v >>> 16) & 0xffff);
const stat = (live) => live - 0x1fe000; // live address of a data-object record -> static address (the pokes take static ones)

// the first factory (building type 4) with its box in the view: the pointer to it
function factoryInView(s) {
  const g = s.g, m = g.m;
  const vx = g.w(0xf3f60), vy = g.w(0xf3f64);
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    if (m.u16(a) === 0xffff || m.u8(a + 4) !== 4) continue;
    const x = m.u16(a) - vx, y = m.u16(a + 2) - vy;
    if (x > 0 && y > 0 && x < g.w(0xf4104) - 0x40 && y < g.w(0xf4108) - 0x70) return a;
  }
  throw new Error('no factory in view');
}

// every building of the player's team damaged to a percentage of its hit points
function damaged(s, pct) {
  const g = s.g, m = g.m;
  const pokes = [];
  for (let i = 0; i < 0x23; i++) {
    const a = S(0x17c0d8) + i * 0x50;
    if (m.u16(a) === 0xffff || m.u8(m.u32(a + 0x1e) + 8) !== 0) continue;
    pokes.push([stat(a) + 0x1c, le16(Math.floor((m.u16(a + 0x1a) * pct) / 100))]);
  }
  if (!pokes.length) throw new Error('no building of the player');
  return pokes;
}

export const DISPLAY_POKES = {
  // the player's buildings at 60 % of their hit points: a panel (F3 / the click on one) shows the bar of the damage (FUN_00026bae, the box fill 0x7faa0 -> [0xf4318])
  building_damaged: (s) => damaged(s, 60),
  building_damaged_low: (s) => damaged(s, 7),
  // the same with the factory moved two pixels to the right: the panel box and its damage bar start inside a byte column (the left partial column of the planar box fill)
  building_damaged_shifted: (s) => {
    const m = s.g.m;
    const pokes = damaged(s, 40);
    for (let i = 0; i < 0x23; i++) {
      const a = S(0x17c0d8) + i * 0x50;
      if (m.u16(a) !== 0xffff && m.u8(m.u32(a + 0x1e) + 8) === 0 && m.u8(a + 4) === 4) pokes.push([stat(a), le16(m.u16(a) + 2)]);
    }
    return pokes;
  },

  // the factory in view has no hit points: the destroyed branch of FUN_0004106f (0x41343) draws no effects, no production
  factory_destroyed: (s) => [[stat(factoryInView(s)) + 0x1c, '0000']],

  // more burning objects in view than the sprite list holds (400 entries of 8 bytes; a burning object adds 6): every free object record becomes one at a grid of points of the view, of a
  // type record whose base sprite is 0x1673 (FUN_00049e25's flame, smoke chain record and sparks). The list fills up (0x49bba sets [0x1c4c6c]) and the producers after it skip (0x49bb1).
  sprite_list_full: (s) => {
    const g = s.g, m = g.m;
    const vx = g.w(0xf3f60), vy = g.w(0xf3f64);
    const typeRec = S(0xd5974) + 43 * 0x19; // a type record (level 2: base 0x1756, ten objects): its base sprite becomes a burning one
    const pokes = [[stat(typeRec), le16(0x1673)]];
    let k = 0;
    for (let i = 0; i < 200; i++) {
      const a = S(0x1b188c) + i * 0x28;
      if (!(m.u16(a) & 0x8000)) continue;
      const x = vx + 16 + (k % 20) * 24, y = vy + 24 + Math.floor(k / 20) * 20;
      k++;
      pokes.push([stat(a), le16(x) + le16(y) + le32(typeRec)]);
      pokes.push([stat(a) + 0xd, '20']); // burning
      pokes.push([stat(a) + 0x12, '00']);
      pokes.push([stat(a) + 0x1f, '00']);
      pokes.push([stat(a) + 0x21, '00']);
      pokes.push([stat(a) + 0x22, '00']);
      pokes.push([stat(a) + 0x23, '0000']);
      pokes.push([stat(a) + 0x25, '00']);
    }
    return pokes;
  },

  // the same in the VGA mode, where the swap wait's code check finds the list's end word overwritten and the original dies (typed crash): + the words the crash handlers need that the
  // port's boot does not write (pokescen.js CRASH_ENV)
  sprite_list_full_crash: (s) => [...DISPLAY_POKES.sprite_list_full(s), ...CRASH_ENV],
};
