// The repair facility's bay cell (terrain class 0x66, handler FUN_00078287 of the table 0x13b624,
// called by calc_map_pos_and_speed) and the vehicle entering it (FUN_00078531); the repair itself
// (the building's counter +0x22, the step every 0x11 passes, the send-off) is
// src/game/subsys/draw.js building403fe. Static addresses.
import { S } from '../memory.js';
import { buildingAt } from './unitsprites.js';
import { setOrderCursor, issueCommand } from './orders.js';
import { compMessage } from './speech.js';
import { dropChains } from './movement.js';
import { orderDone } from './walk.js';

const w16 = (v) => v & 0xffff;

// FUN_00057379 (EBP = the unit, EAX = its group record): the group takes an order 1 at the unit's
// place + 8 (+0x5a = 1, group +0x3a = 1, the words +0x50 / +0x52 and the group's +0x2c / +0x2e),
// [0xf3f84] = the group, then FUN_0007b3b5
export function orderHere(g, ebp, grp) {
  const m = g.m;
  m.w8(ebp + 0x5a, 1);
  m.w8(grp + 0x3a, 1);
  const bx = w16(m.u16(ebp + 0x2c) + 8);
  m.w16(ebp + 0x50, bx);
  m.w16(grp + 0x2c, bx);
  const by = w16(m.u16(ebp + 0x2e) + 8);
  m.w16(ebp + 0x52, by);
  m.w16(grp + 0x2e, by);
  g.setd(0xf3f84, grp);
  orderDone(g, ebp); // FUN_0007b3b5 (PUSHAD)
}

// FUN_00078659: the building whose bay cell (its map cell + 0x4000 + [0xf40c0]) is the unit's cell
// +0x10, scanning all 0x23 records (free ones too: their words are read as they stand)
function bayBuilding(g, ebp) {
  const m = g.m;
  for (let i = 0, b = S(0x17c0d8); i < 0x23; i++, b += 0x50) {
    const cell = S(0xf6910) + (m.u16(b) >>> 4) + (m.u16(b + 2) & 0xfff0) * 8;
    if (((cell + 0x4000 + g.d(0xf40c0)) >>> 0) === m.u32(ebp + 0x10)) return b;
  }
  return null;
}

// FUN_00078531: the unit (EBP) stands on a repair bay cell: a unit of another team is sent away
// (command 1 to (x + 4, y + 0x38), marker 0xabb); an own one goes in: the computer voice 6, +0x67 bit
// 6, the building's +8 = its unit offset, +5 = its colour, +0x3b = 0, the counter +0x22 =
// ((missing hit points / 0x14, at least 1) + 1) * 0x370 / [0xf3d81] (FUN_000416f5), the selection
// is dropped (FUN_00077f20: gated) and +2 = +3 [static]
function enterBay(g, ebp) {
  const m = g.m;
  g.setd(0xf40c0, 0x81);
  const b = bayBuilding(g, ebp);
  if (b === null) return;
  const team = m.u8(m.u32(b + 0x1e) + 8) & 7;
  const mine = m.u8(ebp + 0x31) & 3;
  if (team !== mine) {
    m.w8(ebp + 0x5a, 0);
    orderHere(g, ebp, (S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff)) >>> 0);
    dropChains(g, ebp); // FUN_0007a326
    g.setb(0x134e88, 1);
    g.setb(0xff210, 1);
    g.setd(0xf4048, ebp);
    g.setw(0xf3e0f, w16(m.u16(ebp + 0x2c) + 4));
    g.setw(0xf3e11, w16(m.u16(ebp + 0x2e) + 0x38));
    g.setw(0xf3e13, 0);
    m.w8(ebp + 0xb1, m.u8(ebp + 0xb1) & 0xfe);
    setOrderCursor(g, ebp, 0xabb);
    issueCommand(g);
    g.setb(0x134e88, 0);
    m.w8(ebp + 0x98, m.u8(ebp + 0x98) | 0x10);
    return;
  }
  if (g.b(0xfe91e) === 0 || mine === g.b(0xfe91d)) compMessage(g, 6); // FUN_00046398
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 0x40);
  m.w16(b + 8, w16(ebp - S(0x162e54)));
  m.w8(b + 5, m.u8(ebp + 0x62) & 3);
  m.w8(b + 0x3b, 0);
  const rec = m.u32(ebp + 8);
  m.w8(rec + 7, m.u8(rec + 0xc));
  const missing = w16(m.u16(rec + 0xa) - m.u16(rec + 8));
  g.setw(0xf3e93, missing);
  let q = Math.floor(missing / 0x14);
  if (q < 1) q = 1;
  // FUN_000416f5 (EBP = the building)
  const div = g.d(0xf3d81);
  if (div === 0) { g.unsupported(0x41705, 'DIV by zero (production time divisor [0xf3d81])'); return; }
  m.w32(b + 0x22, Math.floor(Math.imul(q + 1, 0x370) / div) >>> 0);
  m.w16(b + 0xa, 0);
  // FUN_00077f20: the selected unit is dropped from the selection (FUN_00067945)
  if (g.w(0xf3ce1) !== 0 && ((S(0x162e54) + (((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) % 0x10000) >>> 0) === ebp) {
    g.unsupported(0x77f47, 'the selected vehicle enters a repair bay (FUN_00067945)');
    return;
  }
  m.w8(ebp + 2, m.u8(ebp + 3));
}

// FUN_00078287 (class 0x66, registered in levelunits.js): a damaged robot vehicle (+0x79 = 1, hit points +8 of its stat record
// below the maximum +0xa; not the spare unit) on a facility's cell (FUN_00028cce: an alive building of
// type 0 at its point) that is not repairing (+0x22 = 0) enters the bay
export function repairBayHandler(g, ebp) {
  const m = g.m;
  if (ebp === S(0x16dad4)) return;
  const rec = m.u32(ebp + 8);
  if (m.u16(rec + 8) === m.u16(rec + 0xa)) return;
  if (m.u8(ebp + 0x79) !== 1) return;
  const r = buildingAt(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e), false); // FUN_00028e6e
  if (r === null || m.u8(g.d(0xf4154) + 4) !== 0) return;
  if (m.u32(g.d(0xf4154) + 0x22) !== 0) return;
  enterBay(g, ebp);
}
