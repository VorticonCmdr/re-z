// start_random (0x85e1a): occasional ambient critters near random spots of the level
// (spot list 0x10d65f, [0x11565f] entries of (x, y) bytes in 16-pixel cells), by tileset.
// Every spawn goes through FUN_00085c8b (spawnCritter); follow-up spawns are critter
// callbacks (code pointers stored in the record and run by do_animals).
import { S } from '../memory.js';
import { rand } from '../core.js';
import { register } from '../pass.js';
import { CODE_CALLBACKS, randRange, randEax, mapCell, s8 } from './fxcommon.js';
import { spawnCritter, spawnStationary } from './critters.js';

const NONE = 0xffffffff;

// one FUN_00085c8b call; the 0xf3e93/0xf3e95/0xf3e97 parameters are set by the caller
function sp(g, ax, bx, cx, dl, dh, esi, edi) {
  spawnCritter(g, { ax: ax & 0xffff, bx: bx & 0xffff, cx: cx & 0xffff, dl, dh, esi: esi >>> 0, edi: edi >>> 0 });
}
const par = (g, a93, a95) => {
  g.setw(0xf3e93, a93);
  g.setw(0xf3e95, a95);
};

// FUN_000859c7: CF = a critter within distance^2 0x400 of (AX, BX); stores CX in 0x11567a
function critterNear(g, ax, bx, cx) {
  g.setw(0x11567a, cx);
  const m = g.m;
  let edi = S(0x182f54);
  for (let i = 0; i < 0x64; i++, edi += 0x40) {
    if (m.u16(edi) === 0xffff) continue;
    const dx = ((ax - m.u16(edi)) << 16) >> 16;
    const dy = ((bx - m.u16(edi + 2)) << 16) >> 16;
    if (((dx * dx + dy * dy) >>> 0) <= 0x400) return true;
  }
  return false;
}

const WATERISH = (t) => t === 9 || t === 0x27 || t === 0x2a;
const tile = (m, p) => m.u8(p) & 0x7f;

// FUN_00086e89: CF clear when the cell and its four neighbours are all water-ish (plane1 at
// p = mapCell + 0x4000)
function allWater(m, cell) {
  const p = cell + 0x4000;
  for (const o of [0, 1, -1, -0x80, 0x80]) if (!WATERISH(tile(m, p + o))) return false;
  return true;
}

// FUN_00086f85: extra shore test (0x1156a5 set); CF clear = accept
function shoreTest(m, p, cx) {
  // chain: 9/0x27 accepts at once, 0x2a goes on to the next cell, anything else rejects
  const chain = (order) => {
    for (const o of order) {
      const t = tile(m, p + o);
      if (t === 9 || t === 0x27) return true;
      if (t !== 0x2a) return false;
    }
    return true;
  };
  if (cx === 0) return chain([0x80]);
  if (cx === 2) return chain([-0x80, 0x80]);
  return chain([1, -1, -0x80, 0x80]);
}

// FUN_00087015 / FUN_00086ef9: CF clear when the cell is water-ish and the neighbours in the
// direction chain CX allow it
function waterSpot(g, ax, bx, cx) {
  const m = g.m;
  const p = mapCell(ax, bx) + 0x4000;
  if (!WATERISH(tile(m, p))) return false;
  cx &= 0xffff;
  const chain = (order) => {
    for (const o of order) {
      const t = tile(m, p + o);
      if (t === 9 || t === 0x27) return true;
      if (t !== 0x2a) return false;
    }
    return true;
  };
  let ok;
  if (cx === 0) ok = chain([-0x80, 0x80]);
  else if (cx === 2) ok = chain([0x80]);
  else if (cx === 3) ok = chain([-1, -0x80, 0x80]);
  else ok = chain([1, -1, -0x80, 0x80]);
  if (!ok) return false;
  if (g.b(0x1156a5) !== 0 && !shoreTest(m, p, cx)) return false;
  return true;
}

// start_random 0x85e1a
export function startRandom(g) {
  if (g.w(0x11565f) === 0) return;
  if (g.w(0xf3f19) === 0) return;
  const set = g.b(0xd2402 + 0xf0 * g.b(0xf3d63));
  g.setb(0xf40c0, set);
  if (((randRange(g, 1, 0x64) << 16) >> 16) > 0xa) return;
  let ax;
  do {
    ax = randRange(g, 0, (g.w(0x11565f) * 2) & 0xffff) & 0xffff;
  } while (g.sw(0x11565f) <= ((ax << 16) >> 16));
  const bx = g.b(0x10d660 + ax * 2) << 4;
  ax = g.b(0x10d65f + ax * 2) << 4;
  if (critterNear(g, ax, bx, 0x20)) return;
  const kind = g.b(0xf40c0);
  if (kind === 4) {
    const ecx = (randEax(g, 0x85f0f) & 7) >>> 1;
    if (rand(g, 0x85f1b) & 2) {
      if (critterNear(g, ax, bx, 0x40)) return;
      fishPair(g, ax, bx, ecx); // 0x86574
    } else ducks(g, ax, bx, ecx); // 0x866fb
  } else if (kind === 3) waterSplash(g, ax, bx); // 0x85f91
  else if (kind === 1) {
    const ecx = (randEax(g, 0x85f6c) & 7) >>> 1;
    if (rand(g, 0x85f78) & 8) frogPair(g, ax, bx, ecx, 0x1a, 0x15, 0x86523); // 0x8648a
    else ducks1(g, ax, bx, ecx, A1); // 0x86179
  } else if (kind === 0) {
    const cx = rand(g, 0x85ede) & 3;
    if (cx > 2) palmHop(g, ax, bx, 1, 0); // 0x86d1e
    else palmHop(g, ax, bx, cx === 1 ? 0x28 : 0x26, cx === 1 ? 0xc0 : 0x40, true); // 0x86d88
  } else {
    const ecx = (randEax(g, 0x85f44) & 7) >>> 1;
    if (rand(g, 0x85f50) & 8) frogPair(g, ax, bx, ecx, 0x1f, 0x1b, 0x86ccd); // 0x86c34
    else ducks1(g, ax, bx, ecx, A2); // 0x86923
  }
}

// FUN_00085f91: splash effect on water (tileset 3)
function waterSplash(g, ax, bx) {
  if (!allWater(g.m, mapCell(ax, bx))) return;
  g.setw(0xf3e93, 0xa6a);
  g.setw(0xf3e95, 1);
  g.setw(0xf3e97, 7);
  g.setw(0xf3e99, 0);
  spawnStationary(g, { ax, bx, cl: 0, ch: 0, dl: 2, dh: 0 });
}

// FUN_00086d1e (1, 0) / FUN_00086d88: tileset-0 spawn with its shadow 0x2e pixels up
function palmHop(g, ax, bx, cx, dir, setDir) {
  if (!allWater(g.m, mapCell(ax, bx))) return;
  if (setDir) g.setw(0xf3e93, dir);
  else g.setw(0xf3e93, 0);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0);
  sp(g, ax, bx, cx, 2, 0x7f, S(0x86e1e), 0);
  if (setDir) {
    g.setw(0xf3e93, 0);
    g.setw(0xf3e95, 0);
  }
  g.setb(0xf3e97, 0x30);
  sp(g, ax + 2, bx - 0x2e, 0, 2, 0xff, S(0x86e1e), NONE);
}
CODE_CALLBACKS.set(0x86e1e, (g, { ax, bx }) => {
  g.setw(0xf3e93, 0);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0);
  sp(g, ax + 1, bx, 7, 2, 0xff, S(0x86e1e), NONE);
  g.setw(0xf3e93, 0);
  g.setw(0xf3e95, 0);
  g.setb(0xf3e97, 0x30);
  sp(g, ax + 1, bx - 0x30, 0, 2, 0xff, S(0x86e1e), NONE);
});

// ---- tileset 1 / other: FUN_00086179 and FUN_00086923 with their callback chains.
// Parameters per variant: body sprite, first-hop sprite, hop sprite, follow chain.
const A1 = { base: 0x1a, first: 0x24, hop: 0x23, frog: 0x15, frogCb: 0x86523, cb: [0x861f8, 0x86247, 0x862dc, 0x86371] };
const A2 = { base: 0x1f, first: 0x2c, hop: 0x2b, frog: 0x1b, frogCb: 0x86ccd, cb: [0x869a2, 0x869f1, 0x86a86, 0x86b1b] };

// FUN_00086179 as called from elsewhere (ECX = the direction chain)
export function ducksTileset1(g, ax, bx, ecx) { ducks1(g, ax, bx, ecx, A1); }

function ducks1(g, ax, bx, ecx, A) {
  if (!waterSpot(g, ax, bx, ecx)) return;
  ax &= 0xfff0;
  bx &= 0xfff0;
  par(g, 0, 0);
  g.setb(0xf3e97, 2);
  sp(g, ax, bx - 2, A.base, 2, 0xff, NONE, NONE);
  par(g, 0, 0);
  g.setb(0xf3e97, 0);
  sp(g, ax, bx, A.first, 2, 0x7f, S(A.cb[0]), NONE);
}

for (const A of [A1, A2]) {
  // 0x861f8 / 0x869a2: random direction, first hop
  CODE_CALLBACKS.set(A.cb[0], (g, { ax, bx }) => {
    g.setw(0xf3e93, (rand(g, A.cb[0] + 7) & 7) << 5);
    g.setw(0xf3e95, 0);
    g.setb(0xf3e97, 0);
    sp(g, ax, bx, A.hop, 0x14, 0x7f, S(A.cb[1]), NONE);
  });
  // 0x86247/0x862dc, 0x869f1/0x86a86: turn by +-0x20, next hop, splash ring
  for (let k = 1; k <= 2; k++) {
    CODE_CALLBACKS.set(A.cb[k], (g, { ax, bx, cx }) => {
      const r = rand(g, A.cb[k] + 7) & 1;
      g.setw(0xf3e93, (r ? cx + 0x20 : cx - 0x20) & 0xff);
      g.setw(0xf3e95, 0);
      g.setb(0xf3e97, 0);
      sp(g, ax, bx, A.hop, 0x14, 0x7f, S(A.cb[k + 1]), NONE);
      par(g, 0, 0);
      g.setb(0xf3e97, 0x10);
      sp(g, ax, bx - 0x10, A.base, 2, 0xff, NONE, NONE);
    });
  }
  // 0x86371 / 0x86b1b: last hop: splash ring, landing, frog pair
  CODE_CALLBACKS.set(A.cb[3], (g, { ax, bx, cx }) => {
    par(g, 0, 0);
    g.setb(0xf3e97, 0x10);
    sp(g, ax, bx - 0x10, A.base, 2, 0xff, NONE, NONE);
    g.setw(0xf3e95, 0);
    g.setw(0xf3e93, 0);
    g.setb(0xf3e97, 0);
    sp(g, ax, bx, A.first, 2, 0xff, NONE, NONE);
    const c = (cx >> 6) & 3;
    ax &= 0xfff0;
    bx &= 0xfff0;
    const t = S(0x13cf69) + c * 2;
    g.setw(0x13cadc, s8(g.m.u8(t)) & 0xffff);
    g.setw(0x13cade, s8(g.m.u8(t + 1)) & 0xffff);
    g.setw(0xf3e95, 0x32);
    g.setw(0xf3e93, 0);
    g.setb(0xf3e97, 0x10);
    sp(g, ax, bx - 0x10, A.base, 2, 0xff, NONE, NONE);
    g.setw(0xf3e95, 0x32);
    g.setw(0xf3e93, 0);
    g.setb(0xf3e97, 0);
    sp(g, ax + g.w(0x13cadc), bx + g.w(0x13cade), c + A.frog, 2, 4, S(A.frogCb), NONE);
  });
  // 0x86523 / 0x86ccd: frame callback (DL = +0x18 of the critter): splash ring
  CODE_CALLBACKS.set(A.frogCb, (g, { ax, bx, dl }) => {
    par(g, 0, 0);
    const t = S(0x13cf71) + (dl & 3) * 2;
    ax = (ax - s8(g.m.u8(t))) & 0xffff;
    bx = (bx - s8(g.m.u8(t + 1)) - 0x10) & 0xffff;
    g.setb(0xf3e97, 0x10);
    sp(g, ax, bx, A.base, 2, 0xff, NONE, NONE);
  });
}

// FUN_0008648a / FUN_00086c34: splash ring and a frog
function frogPair(g, ax, bx, ecx, base, frog, cb) {
  if (!waterSpot(g, ax, bx, ecx)) return;
  ax &= 0xfff0;
  bx &= 0xfff0;
  const t = S(0x13cf69) + (ecx & 3) * 2;
  par(g, 0, 0);
  g.setb(0xf3e97, 0x10);
  sp(g, ax - s8(g.m.u8(t)), bx - s8(g.m.u8(t + 1)) - 0x10, base, 2, 0xff, NONE, NONE);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e93, 0);
  g.setb(0xf3e97, 0);
  sp(g, ax, bx, ecx + frog, 2, 4, S(cb), NONE);
}

// ---- tileset 4

// FUN_00086574: a pair of fish jumping towards each other
function fishPair(g, ax, bx, ecx) {
  ecx &= 3;
  ax = (ax + g.m.u16(S(0x13cf89) + ecx * 4)) & 0xffff;
  bx = (bx + g.m.u16(S(0x13cf8b) + ecx * 4)) & 0xffff;
  g.setb(0x1156a5, 1);
  const ok = waterSpot(g, ax, bx, ecx);
  g.setb(0x1156a5, 0);
  if (!ok) return;
  g.setw(0xf3e93, ecx << 6);
  g.setw(0xf3e95, 0);
  g.setb(0xf3e97, 0);
  sp(g, ax, bx, 0x31, 2, 0x7f, S(0x8661a), NONE);
  g.setw(0xf3e93, ecx << 6);
  ax = (ax + g.m.u16(S(0x13cf79) + ecx * 4)) & 0xffff;
  bx = (bx + g.m.u16(S(0x13cf7b) + ecx * 4)) & 0xffff;
  g.setw(0xf3e95, 0);
  g.setb(0xf3e97, 0);
  sp(g, ax, bx, 0x31, 2, 0x7f, S(0x86669), NONE);
}
for (const [cb, sprite] of [[0x8661a, 0x042d], [0x86669, 0x042f]]) {
  CODE_CALLBACKS.set(cb, (g, { ax, bx, cx }) => {
    const e = (cx >> 4) & 0xe;
    ax = (ax - g.m.u16(S(0x13cf89) + e)) & 0xffff;
    bx = (bx - g.m.u16(S(0x13cf8b) + e)) & 0xffff;
    g.setw(0xf3e93, cx);
    g.setw(0xf3e95, 0);
    g.setb(0xf3e97, 0);
    sp(g, ax, bx, sprite, 2, 0x7f, S(0x866b8), 0);
  });
}
CODE_CALLBACKS.set(0x866b8, (g, { ax, bx, cx }) => {
  g.setw(0xf3e93, 0);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e93, cx & 0x40);
  g.setw(0xf3e97, 0);
  sp(g, ax, bx, 0x30, 2, 0xff, NONE, NONE);
});

// FUN_000866fb: a duck on the water and its hops (0x8677a, 0x867c4, 0x86858, 0x868e8)
function ducks(g, ax, bx, ecx) {
  if (!waterSpot(g, ax, bx, ecx)) return;
  ax &= 0xfff0;
  bx &= 0xfff0;
  par(g, 0, 0);
  g.setb(0xf3e97, 2);
  sp(g, ax, bx - 2, 0x32, 2, 0xff, NONE, NONE);
  par(g, 0, 0);
  g.setb(0xf3e97, 0);
  sp(g, ax, bx, 0x2e, 2, 0x7f, S(0x8677a), NONE);
}
CODE_CALLBACKS.set(0x8677a, (g, { ax, bx }) => {
  g.setw(0xf3e93, ((randEax(g, 0x86781) & 7) << 5) & 0xffff);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0);
  sp(g, ax, bx, 0x2e, 0x14, 0x7f, S(0x867c4), NONE);
});
for (const [cb, next] of [[0x867c4, 0x86858], [0x86858, 0x868e8]]) {
  CODE_CALLBACKS.set(cb, (g, { ax, bx, cx }) => {
    const r = rand(g, cb + 7) & 1;
    g.setw(0xf3e93, (r ? cx + 0x20 : cx - 0x20) & 0xff);
    g.setw(0xf3e95, 0);
    g.setw(0xf3e97, 0);
    sp(g, ax, bx, 0x2e, 0x14, 0x7f, S(next), NONE);
    par(g, 0, 0);
    g.setb(0xf3e97, 0x10);
    sp(g, ax, bx - 0x10, 0x32, 2, 0xff, NONE, NONE);
  });
}
CODE_CALLBACKS.set(0x868e8, (g, { ax, bx }) => {
  par(g, 0, 0);
  g.setb(0xf3e97, 0x10);
  sp(g, ax, bx - 0x10, 0x33, 2, 0xff, NONE, NONE);
});

register(0x85e1a, startRandom);
