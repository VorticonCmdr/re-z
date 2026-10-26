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

// the name of an object type (record +2, up to 22 characters and the NUL) replaced by bytes
const typeName = (rec, bytes) => [stat(rec) + 2, [...bytes, 0].map((b) => b.toString(16).padStart(2, '0')).join('')];
// the characters FUN_0005c439 draws as sprites of their own (font 0x1252), 43 of them in two names of 22 characters
const SPECIALS_A = [0x84, 0x94, 0x81, 0x85, 0x83, 0x87, 0x82, 0x8a, 0x88, 0x8b, 0x8c, 0x93, 0x96, 0xa3, 0x91, 0xa0, 0xa1, 0xa2, 0x95, 0x97, 0x92, 0x80];
const SPECIALS_B = [0x8e, 0x99, 0x9a, 0xf8, 0xe1, 0xae, 0xaf, 0xa8, 0xad, 0xa5, 0xa4, 0x02, 0x23, 0x24, 0x5f, 0x26, 0x7e, 0x5e, 0x5c, 0x7c, 0x9c];

export const DISPLAY_POKES = {
  // the labels of three named objects (level 2: the Gatling object 16, the Jeep object 11 and a Grenades object 18; a type's name field holds 15 characters before the flags at +0x12) made of the
  // 43 special characters, the three objects moved into the view (at (40, 50), (110, 90) and (180, 130) of it): the pointer hovers each in turn
  object_names_special: (s) => {
    const g = s.g, m = g.m;
    const rec = (i) => m.u32(S(0x1b188c) + i * 0x28 + 4);
    const all = [...SPECIALS_A, ...SPECIALS_B];
    const vx = g.w(0xf3f60), vy = g.w(0xf3f64);
    const at = (i, x, y) => [stat(S(0x1b188c) + i * 0x28), le16(vx + x) + le16(vy + y)];
    return [typeName(rec(16), all.slice(0, 15)), typeName(rec(11), all.slice(15, 30)), typeName(rec(18), all.slice(30)), at(16, 40, 50), at(11, 110, 90), at(18, 180, 130)];
  },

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
