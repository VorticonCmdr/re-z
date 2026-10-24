// Unit state 3 (table 0x1391f4 entry, FUN_00060835): a soldier hitting an enemy next to it
// (hand to hand). Static addresses in comments. [static] [oracle: tests/unit/poke.test.js melee-*]
import { S } from '../memory.js';
import { rand } from '../core.js';
import { cover } from '../cover.js';
import { findEnemyUnit } from './targeting.js';
import { stopUnit } from './orders.js';
import { unitDies } from './damage.js';

const s8 = (v) => (v << 24) >> 24;
const UNITS = S(0x162e54);

// 0x608ce: the hit is over when no enemy is within 2 (signed DL) in front: the unit stands (FUN_000775fd);
// else the frame +0x32 and the counter +0x3c start again
function after(g, ebp) {
  const m = g.m;
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dh !== 0xff && s8(r.dl) <= 2) {
    m.w16(ebp + 0x32, 0);
    m.w8(ebp + 0x3c, 0);
    return;
  }
  stopUnit(g, ebp);
}

// FUN_00060835: +0x3c counts down (3 passes per frame after frame 2: 1, then 3); at frame 3 the nearest enemy
// within 2 takes the blow: a standing one (state 1) turns to face the attacker (+0x40 = facing + 4, +0x41 =
// rand & 2 - 1), its hit points +0x3a lose the attacker's +0 byte >> 3 (below 0: it dies, FUN_00060a52 with the
// attacker as EBP), crossing a 16 boundary its +0 and +7 bytes lose 5 (at least 1)
export function stateMelee(g, ebp) {
  const m = g.m;
  const c = (m.u8(ebp + 0x3c) - 1) & 0xff;
  m.w8(ebp + 0x3c, c);
  if (!(c & 0x80)) return; // JNS 0x608cd
  m.w8(ebp + 0x3c, 1);
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  if (f === 2) m.w8(ebp + 0x3c, (m.u8(ebp + 0x3c) + 2) & 0xff);
  if (f !== 3) return;
  const r = findEnemyUnit(g, ebp, 0);
  if (r.dh === 0xff || s8(r.dl) > 2) { after(g, ebp); return; }
  cover('melee');
  const edi = UNITS + ((0xb8 * r.dh) & 0xffff);
  if (m.u8(edi + 0x35) === 1) {
    const al = (m.u8(ebp + 0x39) + 4) & 7;
    if (al !== m.u8(edi + 0x40)) {
      m.w8(edi + 0x40, al);
      m.w8(edi + 0x41, ((rand(g, 0x6088f) & 2) - 1) & 0xff);
    }
  }
  const bl = m.u8(ebp) >> 3;
  const bh = m.u8(edi + 0x3a);
  const left = (bh - bl) & 0xff;
  m.w8(edi + 0x3a, left);
  if (left & 0x80) { // JNS not taken: FUN_00060a52 with EDI = the victim, EBP = the attacker
    if (m.u32(edi + 8) !== 0xffffffff) { g.unsupported(0x608a4, 'melee kill of a unit with a stat record (FUN_000611fc runs FUN_00057224 on the attacker)'); return; }
    cover('meleeKill');
    unitDies(g, edi, ebp);
    after(g, ebp);
    return;
  }
  if ((left & 0xf0) !== (bh & 0xf0)) {
    let v = (m.u8(edi) - 5) & 0xff;
    if (v & 0x80) v = 1;
    m.w8(edi, v);
    v = (m.u8(edi + 7) - 5) & 0xff;
    if (v & 0x80) v = 1;
    m.w8(edi + 7, v);
  }
  after(g, ebp);
}
