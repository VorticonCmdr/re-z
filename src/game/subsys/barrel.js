// Explosive barrels (object types 0x15e / 0x15f) destroyed (FUN_00083cda, called by the object
// destruction of blast.js) and the pieces they throw (particle kind FUN_0006b824: init 0x6b833
// with the common start FUN_0006aa34, landing callback 0x6b87f). Static addresses [static;
// oracle: tests/unit/economy.test.js "barrel"].
import { S } from '../memory.js';
import { rand } from '../core.js';
import { CODE_CALLBACKS, mapCell } from './fxcommon.js';
import { spawnParticles, spawnSparks, spawnDebris } from './particles.js';
import { explosion } from './blast.js';
import { playSample, nearView } from './sound.js';

const w16 = (v) => v & 0xffff;
const s16 = (v) => (v << 16) >> 16;

// FUN_00083cda (ESI = the object record [0xf4134], EBP the caller's record): a barrel's cell becomes
// class 0x16 (rubble), it explodes (strength 0x7f at (x - 0x10, y - 0x10), [0x13c966] = [0x13c967] = 1)
// and throws 10 (0x15e) or 20 (0x15f) pieces
export function barrelExplosion(g, ebp) {
  const m = g.m;
  const esi = g.d(0xf4134);
  const type = m.u32(esi + 4);
  let count;
  if (m.u16(type) === 0x15e) count = 0xa;
  else if (m.u16(type) === 0x15f) count = 0x14;
  else return;
  const x = m.u16(esi), y = m.u16(esi + 2);
  const cell = mapCell(x, y) + 0x4000;
  m.w8(cell, (m.u8(cell) & 0x80) | 0x16);
  const ax = w16(x - 0x10), bx = w16(y - 0x10);
  g.setb(0x13c966, 1);
  g.setb(0x13c967, 1);
  explosion(g, ax, bx, 0x7f, ebp); // FUN_00082e0c
  g.setb(0x13c967, 0);
  g.setb(0x13c966, 0);
  g.setw(0xf3d47, w16(ax - 0xa0));
  g.setw(0xf3d49, w16(bx - 0x5c));
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0x3c);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0x538);
  g.setb(0xff342, 0);
  g.setd(0xf409c, S(0x6b833)); // FUN_0006b824
  spawnParticles(g, count);
}

// 0x6b833 (after FUN_0006aa34): a piece flies up and sideways, lands (0x6b87f) after +0x12 = 0x190
// steps at the latest
CODE_CALLBACKS.set(0x6b833, (g, { ebp }) => {
  const m = g.m;
  // FUN_0006aa34
  m.w8(ebp + 0x19, 0);
  const r1 = rand(g, 0x6aa41);
  m.w8(ebp + 0xa, ((r1 & 0x1f) - 0x10) & 0xff);
  m.w8(ebp + 0xb, (((r1 >> 8) & 0x1f) - 0x10) & 0xff);
  const r2 = rand(g, 0x6aa56);
  m.w8(ebp + 0xc, -((r2 & 3) + 2) & 0xff);
  m.w8(ebp + 0xd, 3);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x12, 0xc8);
  // 0x6b838
  m.w8(ebp + 0xc, (m.u8(ebp + 0xc) - 3) & 0xff);
  m.w32(ebp + 0x14, S(0x6b87f));
  m.w16(ebp + 0x12, 0x190);
  m.w16(ebp + 0x20, ((rand(g, 0x6b84e) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
  m.w8(ebp + 0xd, 4);
  m.w8(ebp + 0xe, 4);
  m.w8(ebp + 0xa, ((rand(g, 0x6b86b) & 6) - 3) & 0xff);
  m.w8(ebp + 0xb, ((rand(g, 0x6b877) & 7) - 3) & 0xff);
});

// 0x6b87f: the piece landed: the explosion sample once per pass when the particle loop's AX, BX are near
// the view (FUN_00082d00; only AX of a landing is modelled: outside the view's x range the answer is
// certain), a blast of 0x28 at its position (FUN_00082e0c with [0x13c967] = 1); on water the particle is
// freed, else it turns into a smoke puff (sprite 0x1d9) with sparks and debris around it
CODE_CALLBACKS.set(0x6b87f, (g, { ebp, ax, bx }) => {
  const m = g.m;
  if (ax === null || ax === undefined) { g.unsupported(0x6b87f, 'barrel piece expiring by its life: AX/BX of the particle loop unknown'); return; }
  if (nearView(g, ax, bx) && g.b(0x107dc8) === 0) { // 0x6b886: FUN_00082d00 CLC; the sample 0x1e once per pass
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x1e));
    g.setb(0x107dc8, 1);
  }
  const pos = () => [w16(m.u16(ebp + 6) + g.w(0x1398c0)), w16(m.u16(ebp + 8) + g.w(0x1398c2))];
  let [px, py] = pos();
  const esi = mapCell(px, py) + 0x4000;
  if ((esi | 0) <= (S(0xfa910) | 0) || (esi | 0) > (S(0xfe910) | 0)) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, 0xfc18);
    return;
  }
  const c = m.u8(esi) & 0x7f;
  g.setb(0x13c967, 1);
  if (c === 9 || c === 0x2a || c === 0x26 || c === 0x28 || c === 0x27) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, 0xfc18);
    [px, py] = pos();
    explosion(g, px, py, 0x28, ebp);
    g.setb(0x13c967, 0);
    return;
  }
  explosion(g, px, py, 0x28, ebp);
  g.setb(0x13c967, 0);
  m.w16(ebp + 0x1c, 0x1d9);
  m.w16(ebp + 0x12, 0x15);
  m.w8(ebp + 0x19, 0);
  m.w8(ebp + 0x1a, 7);
  m.w8(ebp + 0x10, 2);
  m.w8(ebp + 0x11, 2);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x20, 0);
  m.w8(ebp + 0xc, 0xfb);
  m.w16(ebp + 4, 0xffff);
  [px, py] = pos();
  g.setw(0xf3d47, w16(px - 0x98));
  g.setw(0xf3d49, w16(py - 0x54));
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0x22d);
  g.setb(0xff342, 5);
  spawnSparks(g, (rand(g, 0x6b9fc) & 3) + 5); // FUN_0006aa11
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, 8); // FUN_0006a7f5
});
