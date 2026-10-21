// Explosions started by effects: the burning-debris expiry 0x6b2fa, the blast FUN_00085003
// (explosion, critters and units around it) and the explosion FUN_00082e0c (sound, damage to
// objects/buildings/forts/trees, smoke, ground craters). Static addresses in comments; only
// the paths level 1's first combat reaches are translated, the others stop with
// g.unsupported.
import { damageUnit, unitDies, unitKilled } from './damage.js';
import { spawnBlood } from './particles.js';
import { S } from '../memory.js';
import { rand } from '../core.js';
import { CODE_CALLBACKS, mapCell } from './fxcommon.js';
import { spawnDebris, spawnSmoke, spawnSparks, spawnSplash } from './particles.js';
import { crittersInBlast, unitsInBox } from './fx.js';
import { playSample, nearView } from './sound.js';
import { buildingAt } from './unitsprites.js';
import { fortTaken } from './fort.js';
import { objectHit } from './objblast.js';
import { rockHit } from './rockblast.js';

const s16 = (v) => (v << 16) >> 16;
const w16 = (v) => v & 0xffff;
const PLANE1 = 0xfa910;

// 0x6b2fa: expiry of a burning-debris particle (FUN_0006b2b7): a blast of 10 at its position;
// on water (plane-1 classes 9 0x2a 0x26 0x28 0x27) a splash explosion, else 4..7 debris
// particles; the particle is freed. Outside the map: only freed (+0x14 = 0x6c05a).
CODE_CALLBACKS.set(0x6b2fa, (g, { ebp }) => {
  const m = g.m;
  const pos = () => [w16(m.u16(ebp + 6) + g.w(0x1398c0)), w16(m.u16(ebp + 8) + g.w(0x1398c2))];
  let [ax, bx] = pos();
  g.setb(0x13c967, 1);
  blast(g, ax, bx, 0xa, ebp);
  g.setb(0x13c967, 0);
  [ax, bx] = pos();
  const esi = mapCell(ax, bx) + 0x4000;
  if ((esi | 0) <= (S(PLANE1) | 0) || (esi | 0) > (S(0xfe910) | 0)) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, 0xfc18);
    return;
  }
  const c = m.u8(esi) & 0x7f;
  if (c === 9 || c === 0x2a || c === 0x26 || c === 0x28 || c === 0x27) {
    m.w32(ebp + 0x14, S(0x6c05a));
    m.w16(ebp, 0xfc18);
    g.setb(0x13c967, 1);
    explosion(g, ax, bx, 0, ebp);
    g.setb(0x13c967, 0);
    return;
  }
  g.setw(0xf3d47, ax - 0x9a);
  g.setw(0xf3d49, bx - 0x50);
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, (rand(g, 0x6b405) & 3) + 4);
  m.w16(ebp, 0xfc18);
});

// FUN_00085003: blast of strength DL at (AX, BX): the explosion (with [0x13c940] = 1), then
// the critters around (AX - 0xa, BX - 5) die (FUN_00087143) and the units in the box
// (AX - 0xa .. + 0x40, BX - 5 .. + 0x2e) (FUN_0006381d) are damaged (not translated)
export function blast(g, ax, bx, dl, ebp) {
  const m = g.m;
  g.setb(0x13c968, dl);
  g.setb(0x13c940, 1);
  explosion(g, ax, bx, dl, ebp);
  g.setb(0x13c940, 0);
  const x = w16(ax - 0xa), y = w16(bx - 5);
  crittersInBlast(g, x, y);
  unitsInBox(g, x, y, w16(x + 0x40), w16(y + 0x2e));
  for (let p = S(0x1b0f95); ; p++) {
    const u = m.u8(p);
    if (u === 0xff) break;
    const unit = S(0x162e54) + ((u * 0xb8) & 0xffff);
    const a = m.u8(unit + 0x31);
    if (!(a & 4)) continue;
    if (g.b(0x13c96a) !== 0 && (a & 3) === g.b(0x134f58)) continue;
    blastHitsUnit(g, unit, g.b(0x13c968));
  }
  g.setb(0x13c96a, 0);
  g.setb(0x13c96b, 0);
}

// 0x8507c: a unit in the blast takes DH damage (FUN_00085344): vehicles (0x85086) throw 2
// debris particles (not with [0x13c964]), soldiers (0x852b8, not in state 0x12) 2 blood
// particles (FUN_0006a869); a destroyed vehicle (FUN_00085115) and a soldier killed outside
// [0x13c96a] (FUN_0008479d) are not translated
function blastHitsUnit(g, unit, dh) {
  const m = g.m;
  const vehicle = m.u8(unit + 0x79) === 1;
  if (!vehicle && m.u8(unit + 0x35) === 0x12) return;
  const parts = () => {
    g.setw(0xf3d47, m.u16(unit + 0x2c) - 0x92);
    g.setw(0xf3d49, m.u16(unit + 0x2e) - 0x52);
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 4);
    g.setb(0xff32e, 0);
    g.setw(0xf3ebf, 0xfa);
  };
  if (vehicle) {
    if (g.b(0x13c964) === 0) {
      parts();
      spawnDebris(g, 2); // FUN_0006a7f5
    }
    if (damageUnit(g, unit, dh)) g.unsupported(0x850e9, 'vehicle destroyed by a blast (FUN_00085115)');
    return;
  }
  parts();
  spawnBlood(g, 2); // FUN_0006a869
  if (!damageUnit(g, unit, dh)) return;
  if (g.b(0x13c96a) === 0) { unitKilled(g, unit); return; } // FUN_0008479d
  g.setb(0x1396ab, 1);
  unitDies(g, unit); // FUN_000604cc
  g.setb(0x1396ab, 0);
}

// FUN_00082e0c: explosion of strength DL at (AX, BX); EBP is the caller's record (read as a
// unit/effect at +0x1e/+0x20 by the damage paths)
export function explosion(g, ax, bx, dl, ebp) {
  const m = g.m;
  ax = w16(ax);
  bx = w16(bx);
  if ((ax + 0x20) & 0x8000) return; // CMP AX,-0x20; JS
  if ((bx + 0x20) & 0x8000) return;
  if (g.sw(0xf3d17) <= s16(ax)) return;
  if (g.sw(0xf3d19) <= s16(bx)) return;
  g.setb(0xf3e99, dl);
  g.setw(0xf3e97, 0);
  if (g.b(0x13c964) === 0 && nearView(g, ax, bx) && g.b(0x107dc8) === 0 && g.b(0x13c96c) === 0 && g.b(0x13446b) !== 0) {
    const id = g.b(0x13c970 + g.b(0x13c96d));
    g.setb(0x13c96d, (g.b(0x13c96d) + 1) & 7);
    playSample(g, id); // the pan computed from 0x13c96e is never applied
    g.setb(0x107dc8, 1);
  }
  dl &= 0xff;
  objectDamage(g, ax, bx, dl, ebp); // FUN_000838df
  buildingDamage(g, ax, bx, dl, ebp); // FUN_0003f7cb
  fortDamage(g, ax, bx, ebp); // FUN_0008363d
  // 0x82eea: trees ([0x11d6f0] = [0x11d769] = 1 around FUN_00028aa3)
  const s6f0 = g.b(0x11d6f0), s769 = g.b(0x11d769);
  g.setb(0x11d6f0, 1);
  g.setb(0x11d769, 1);
  if (treeAt(g, w16(ax + 0x10), w16(bx + 0x18))) g.unsupported(0x82f16, 'explosion at a tree (FUN_00028af4, 0x82d4d)');
  g.setb(0x11d769, s769);
  g.setb(0x11d6f0, s6f0);
  // 0x82f74: smoke and the ground under the explosion
  g.setw(0xf3d47, ax - 0x90);
  g.setw(0xf3d49, bx - 0x4c);
  const cell = S(PLANE1) + (w16(ax + 0xc) >>> 4) + (w16(bx + 0x20) & 0xfff0) * 8;
  g.setd(0x13c954, cell);
  if (g.b(0xf3e99) !== 0 && g.b(0x13c964) === 0) {
    g.setb(0xff32c, m.u8(cell) & 0x7f);
    g.setb(0xff32f, 0x80);
    g.setb(0xff32e, 0);
    g.setw(0xf3ebf, 0);
    g.setb(0xff32d, 0x81);
    spawnSmoke(g); // FUN_0006bf68
  }
  ground(g, cell, dl);
  if (g.b(0x13c940) !== 0) return;
  if (g.b(0x13c966) === 0 && g.b(0x13c942) !== 0 && (m.u8(ebp + 0x21) & 0x40)) {
    g.unsupported(0x83227, 'explosion of a unit\'s shell at a building (0x83508..)');
    return;
  }
  explosionRecord(g, ax, bx, dl, ebp);
}

// 0x832a4: an explosion record (FUN_000827ec: first free of 50 at 0x16f3c4) at (AX, BX) of
// size DL; spared team / attacker from EBP +0x1e & 3 / +0x20 (0xff with [0x13c967]); on
// water (class of the last probed cell [0x13c954]: 0x1d 0x2a 9 0x27 0x26 0x28) flag 1 and
// splash drops, else flags 0 (4 and frame 0xb for [0xf3e97] = 0x2a)
function explosionRecord(g, ax, bx, dl, ebp) {
  const m = g.m;
  const c = m.u8(g.d(0x13c954)) & 0x7f;
  const water = [0x1d, 0x2a, 9, 0x27, 0x26, 0x28].includes(c);
  let edi = S(0x16f3c4);
  let n = 0x32;
  for (; n > 0; n--, edi += 0xa) if (m.u16(edi) === 0xffff) break;
  if (n === 0) return;
  const owner = () => {
    if (g.b(0x13c967) !== 0) {
      m.w8(edi + 6, 0xff);
      m.w8(edi + 7, 0xff);
      return true;
    }
    m.w8(edi + 6, m.u8(ebp + 0x1e) & 3);
    m.w8(edi + 7, m.u8(ebp + 0x20));
    return false;
  };
  if (!water) {
    m.w8(edi + 8, 0);
    m.w8(edi + 4, 0);
    if (g.w(0xf3e97) === 0x2a) {
      m.w8(edi + 8, 4);
      m.w8(edi + 4, 0xb);
    }
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w8(edi + 5, dl);
    if (owner() && g.b(0x13c96b) !== 0) m.w8(edi + 6, g.b(0x134f58));
    return;
  }
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w8(edi + 4, 0);
  m.w8(edi + 5, dl);
  owner();
  m.w8(edi + 8, 1);
  // 0x83366: splash drops (2/4/6/8 by detail [0xff36d]) of sprites [0x133072], [0x133080]
  // and, when the level's LEVELS.DAT byte 0xd2402 is 0, sprite 0xdd1
  const d = g.b(0xff36d);
  const cx = d === 0 ? 2 : d === 1 ? 4 : d === 2 ? 6 : 8;
  g.setw(0xf3d47, ax - 0x94);
  g.setw(0xf3d49, bx - 0x44);
  for (const spr of [0x133072, 0x133080]) {
    g.setw(0xf3ebf, g.w(spr));
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setb(0xff342, 7);
    spawnSplash(g, cx);
  }
  if (m.u8(S(0xd2402) + ((0xf0 * g.b(0xf3d63)) & 0xffff)) === 0) {
    g.setw(0xf3ebf, 0xdd1);
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setb(0xff342, 0xa);
    spawnSplash(g, cx, true);
  }
}

// 0x83014..0x83190: the cell and its four neighbours: a bridge (class 0x17) or, unless
// [0x13c969], a tree/rock class (0x12, 1..6) is hit first; then the cell and its neighbours
// for grass (class 0: crater FUN_00083deb) or road (class 7: FUN_00083d97)
function ground(g, cell, dl) {
  const m = g.m;
  const cls = (e) => {
    g.setd(0x13c954, e);
    return m.u8(e) & 0x7f;
  };
  for (const e of [cell, cell - 1, cell + 1, cell - 0x80, cell + 0x80]) {
    const c = cls(e);
    if (c === 0x17) { g.unsupported(0x83192, 'explosion on a bridge (FUN_0002aa42)'); return; }
    if (g.b(0x13c969) === 0 && (c === 0x12 || (c > 0 && c <= 6))) {
      rockHit(g, e, dl & 0xff); // FUN_00044288 (src/game/subsys/rockblast.js)
      return;
    }
  }
  for (const e of [cell, cell + 1, cell - 1, cell - 0x80, cell + 0x80]) {
    const c = cls(e);
    if (c === 0) {
      if (g.b(0x13c964) === 0 && g.b(0x13c969) === 0) crater(g, e);
      return;
    }
    if (c === 7) { roadCrater(g, e); return; } // FUN_00083d97
  }
}

// FUN_000838df: objects (FUN_000291d1) at the four corners (x+4/x+0x14, y+0x10/y+0x20); a hit
// damages the object (objblast.js objectHit); [0xf4134] = the record or the table end
function objectDamage(g, ax, bx, dl, ebp) {
  if (g.b(0x13c966) !== 0) return;
  for (const [dx, dy] of [[4, 0x10], [0x14, 0x10], [4, 0x20], [0x14, 0x20]]) {
    const r = objectProbe(g, ax + dx, bx + dy);
    g.setd(0xf4134, r.esi);
    if (r.hit) { objectHit(g, w16(ax), w16(bx), dl & 0xff, ebp); return; } // 0x8394f (src/game/subsys/objblast.js)
  }
}

// FUN_000291d1 as seen by FUN_000838df: ESI = the object record whose box contains (ax, bx),
// or the end of the 200 records; clears [0x11d769]
function objectProbe(g, ax, bx) {
  const m = g.m;
  ax &= 0xffff;
  bx &= 0xffff;
  let esi = S(0x1b188c);
  let hit = false;
  for (let n = 0xc8; n > 0; n--, esi += 0x28) {
    if (m.u16(esi) === 0xffff) continue;
    if (g.b(0x11d6f0) === 0 && (m.u8(esi + 0xd) & 0x50) === 0) continue;
    if (s16(ax) < m.s16(esi) || s16(bx) < m.s16(esi + 2)) continue;
    const edi = m.u32(esi + 4);
    let edx;
    if (g.b(0x11d769) === 0) edx = (((m.u8(edi + 0x12) + 1) & 3) << 3) & 0xff;
    else edx = m.u8(edi + 0x14);
    if (s16(w16(ax - edx)) > m.s16(esi)) continue;
    if (s16(w16(bx - edx)) > m.s16(esi + 2)) continue;
    hit = true;
    break;
  }
  g.setb(0x11d769, 0);
  return { hit, esi };
}

// FUN_0003f7cb: a live building at (x + 0x10, y + 0x10) (unless [0x13c96b]) loses DL hit points
// (+0x1c, clamped at 0; +0x4f = the damage class 0x10cde6[10 - 10 * hp / max] set on the first hit
// by FUN_0003f7fb's quotient); a building at 0 is destroyed (FUN_0003ea87: gated); with
// [0x13c967] = 0 its owner is told (FUN_000462a4, speech 0x727). [0x13ad0c] = 1 during the search
function buildingDamage(g, ax, bx, dl, ebp) {
  const m = g.m;
  const saved = g.d(0x13ad0c);
  if (g.b(0x13c96b) === 0) {
    ax = w16(ax + 0x10);
    bx = w16(bx + 0x10);
  }
  g.setb(0x13ad0c, 1);
  const r = buildingAt(g, ax, bx, false);
  g.setd(0x13ad0c, saved); // restored by the epilogue (nothing reads it in between)
  if (!r) return;
  g.setd(0xf413c, ebp);
  const b = g.d(0xf4154);
  if (m.u16(b + 0x1c) === 0) return;
  if (m.u8(b + 0x4f) === 0xff) {
    const max = m.u16(b + 0x1a);
    if (max === 0) { g.unsupported(0x3f827, 'building max hit points 0 (DIV by zero)'); return; }
    const q = Math.floor((m.u16(b + 0x1c) * 100) / max);
    g.setd(0xf4138, q);
    m.w8(b + 0x4f, g.b(0x10cde6 + ((0xa - (Math.floor(q / 10) & 0xff)) & 0xff)));
  }
  const hp = Math.max(0, m.u16(b + 0x1c) - (dl & 0xff));
  m.w16(b + 0x1c, hp);
  if (hp !== 0) return;
  if (g.b(0x13c967) === 0) g.unsupported(0x3f87c, 'building destroyed by a unit\'s shot: owner told (FUN_000462a4)');
  g.unsupported(0x3f885, 'building destroyed (FUN_0003ea87)');
}

// FUN_0008363d: an explosion near a fort. In the box of fort 2 ([0xf3d1b] - 0x10 .. + 0xc0) the
// fort building (FUN_00083606: the building at the corner + 0x20) gets +0x15 of its record [+0x1e]
// = EBP's byte +0x20; then the fort of the other team than EBP's +0x1e & 3 (0xa0-pixel squares at
// [0xf3d1b]/[0xf3d1d] - 0x10 for fort 2, [0xf3d1f]/[0xf3d21] for fort 1) loses [0xf3e99] (the
// strength) from its hit points [0xf3d2b] / [0xf3d2f]; below zero the fort is taken by team 4
// (FUN_00012935 / FUN_00012832 with EAX = 4: src/game/subsys/fort.js fortTaken).
function fortDamage(g, ax, bx, ebp) {
  const m = g.m;
  g.setw(0x13c958, ax);
  g.setw(0x13c95a, bx);
  const x = w16(ax + 0xc), y = w16(bx + 0x18);
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x83721, 'explosion near a fort (multiplayer)'); return; }
  const esi = w16(x + 0x10), edi = w16(y + 0x18);
  const ex = w16(g.w(0xf3d1b) - 0x10), ey = w16(g.w(0xf3d1d) - 0x10);
  if (esi >= ex && esi <= ex + 0xc0 && edi >= ey && edi <= ey + 0xc0) { // FUN_00028ffd
    g.setb(0x13ad0c, 1);
    const hit = buildingAt(g, w16(g.w(0xf3d1b) + 0x20), w16(g.w(0xf3d1d) + 0x20), false); // FUN_00083606
    g.setb(0x13ad0c, 0);
    if (hit) m.w8(m.u32(g.d(0xf4154) + 0x1e) + 0x15, m.u8(ebp + 0x20));
  }
  const own = m.u8(ebp + 0x1e) & 3;
  const [cx, dx, hp, fort] = own !== 1 ? [g.w(0xf3d1b), w16(g.w(0xf3d1d) - 0x10), 0xf3d2b, 2] : [g.w(0xf3d1f), g.w(0xf3d21), 0xf3d2f, 1];
  if (!inSquare(x, y, cx, dx)) return;
  const v = w16(g.w(hp) - g.b(0xf3e99));
  g.setw(hp, v);
  if (v & 0x8000) fortTaken(g, fort, 4); // 0x83838 / 0x83844
}

// FUN_000838b1: (AX, BX) in the square (CX, DX) .. + 0xa0 (signed 16-bit compares)
function inSquare(ax, bx, cx, dx) {
  if (s16(cx) > s16(ax) || s16(dx) > s16(bx)) return false;
  cx = w16(cx + 0xa0);
  dx = w16(dx + 0xa0);
  return !(s16(cx) < s16(ax) || s16(dx) < s16(bx));
}

// FUN_00028aa3 / FUN_00028b47: a tree (50 records of 10 bytes at 0x184854) within distance^2
// 0x40 of (ax, bx) (16-bit IMUL squares, 32-bit sum, unsigned compare); stores ax/bx at
// 0xf3e93/0xf3e95
function treeAt(g, ax, bx) {
  const m = g.m;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  let ebp = S(0x184854);
  for (let n = 0x32; n > 0; n--, ebp += 0xa) {
    if (m.u16(ebp) === 0xffff) continue;
    const a = s16(w16(ax - m.u16(ebp)));
    const b = s16(w16(bx - m.u16(ebp + 2)));
    const d = ((a * a) + (b * b)) >>> 0;
    if (d <= 0x40) return true;
  }
  return false;
}

// FUN_00084124 (rows = 3) / FUN_00083e87 (rows = 4): is the cell (plane-0 byte, plane-1 bit
// 7) one of the crater tiles (word table 0x10782a, 4 words per row)?
function craterTile(g, edi, rows) {
  const m = g.m;
  const ax = m.u8(edi - 0x4000) | ((m.u8(edi) & 0x80) << 8);
  for (let i = 0; i < rows * 4; i++) if (m.u16(S(0x10782a) + i * 2) === ax) return true;
  return false;
}

// FUN_0004443a: sparks over the cell ESI (plane 1): position (x * 16 - 0xa0, y * 16 - 0x5c)
// in 0x1330b0/0x1330b4 (dwords), 2/4/8/16 sparks by detail [0xff36d], each with the sprite
// [0x13308a] or (rand negative) [0x13308c]
function craterSparks(g, esi) {
  const off = (esi - S(PLANE1)) | 0;
  const x = (((off & 0x7f) << 4) - 0xa0) | 0;
  const y = (((off & ~0x7f) >>> 3) - 0x5c) | 0;
  g.setd(0x1330b0, x >>> 0);
  g.setd(0x1330b4, y >>> 0);
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff342, 7);
  const d = g.b(0xff36d);
  const n = d === 0 ? 2 : d === 1 ? 4 : d === 2 ? 8 : 0x10;
  for (let i = 0; i < n; i++) {
    g.setw(0xf3ebf, rand(g, 0x444c1) & 0x8000 ? g.w(0x13308c) : g.w(0x13308a));
    g.setw(0xf3d47, x);
    g.setw(0xf3d49, y);
    spawnSparks(g, 1);
  }
}

// FUN_00083deb: a crater on the grass cell EDI (plane 1): the crater class of the tile (table
// 0x107625 by plane-0 tile, +0xf0 with bit 7) chooses one of 8 crater tiles (0..2; rand & 7);
// FUN_00083f23 then joins four neighbouring crater tiles
function crater(g, edi) {
  const m = g.m;
  g.setb(0x13c97a, m.u8(edi) & 0x80);
  g.setb(0xf3e93, 0x16);
  const idx = () => ((m.u8(edi) & 0x80 ? 0xf0 : 0) + m.u8(edi - 0x4000)) & 0xffff;
  const dl = m.u8(S(0x107625) + idx()); // FUN_00083e87 leaves DL = the crater class
  if (!craterTile(g, edi, 4) && (edi | 0) > (S(PLANE1) | 0) && (edi | 0) <= (S(0xfe910) | 0)) {
    const al = m.u8(S(0x107625) + idx());
    if (al !== 0xff && al <= 2) {
      // 0x83e40: one of the 8 tiles of the class, then the cell class 0x16 ([0xf3e93])
      const t = m.u16(S(0x10782a) + (al << 4) + (rand(g, 0x83e4c) & 7) * 2);
      m.w8(edi - 0x4000, t & 0xff);
      m.w8(edi, (m.u8(edi) & 0x7f) | (t >> 8));
      m.w8(edi, (m.u8(edi) & 0x80) | g.b(0xf3e93));
      craterSparks(g, edi); // FUN_0004443a
    }
  }
  joinCraters(g, edi, dl); // FUN_00083f23
}

// FUN_00083d97: a crater on the road cell EDI (plane 1): unless it already holds one of the 8
// road crater tiles 0x10784a (FUN_00083ed0, only for cells with bit 7 and crater class 2), a cell
// of crater class 2 gets one of the first four (rand & 3), the cell class 7 ([0xf3e93]), sparks
// (FUN_0004443a), then FUN_00083f23 with DL = the class FUN_00083ed0 read (7 when bit 7 is clear)
function roadCrater(g, edi) {
  const m = g.m;
  let dl = 7;
  g.setb(0xf3e93, 7);
  const esi = edi;
  const idx = () => ((m.u8(esi) & 0x80 ? 0xf0 : 0) + m.u8(esi - 0x4000)) & 0xffff;
  if (m.u8(esi) & 0x80) {
    dl = m.u8(S(0x107625) + idx());
    if (dl === 2) {
      const ax = m.u8(esi - 0x4000) | ((m.u8(esi) & 0x80) << 8);
      for (let i = 0; i < 8; i++) if (m.u16(S(0x10784a) + i * 2) === ax) return;
    }
  }
  const al = m.u8(S(0x107625) + idx());
  if (al !== 2) return;
  const t = m.u16(S(0x10784a) + (rand(g, 0x83dd5) & 3) * 2);
  m.w8(esi - 0x4000, t & 0xff);
  m.w8(esi, (m.u8(esi) & 0x7f) | (t >> 8));
  m.w8(esi, (m.u8(esi) & 0x80) | g.b(0xf3e93));
  craterSparks(g, esi); // FUN_0004443a
  joinCraters(g, esi, dl); // FUN_00083f23
}

// FUN_00083f23: a crater tile at EDI ([0xf3e99] = DL) with crater tiles at the three other
// cells of one of its 2x2 squares (tested in the order right/up, down/right, down/left,
// left/up) becomes a big crater: FUN_0008404c on the square's top-left cell
function joinCraters(g, e, dl) {
  if (!craterTile(g, e, 3)) return;
  g.setb(0xf3e99, dl);
  const ok = (a) => craterTile(g, a, 3) && g.b(0xf3e99) === dl;
  const squares = [[[e + 1, e + 1 - 0x80, e - 0x80], e - 0x80], [[e + 0x80, e + 0x81, e + 1], e],
    [[e + 0x80, e + 0x7f, e - 1], e - 1], [[e - 1, e - 0x80, e - 0x81], e - 0x81]];
  for (const [cells, tl] of squares) {
    if (cells.every(ok)) { bigCrater(g, tl); return; }
  }
}

// FUN_0008404c: big crater (class [0xf3e99] != 2): 4 tiles from 0x10785a + class * 16 +
// (rand & 1) * 8 into the 2x2 cells at EDI (plane-1 class bits | 0x16), each followed by
// sparks over EDI itself (FUN_0004443a with ESI = EDI)
function bigCrater(g, edi) {
  const m = g.m;
  const dl = g.b(0xf3e99);
  if (dl === 2) return;
  let esi = S(0x10785a) + (dl << 4) + (rand(g, 0x84067) & 1) * 8;
  for (const o of [0, 1, 0x80, 0x81]) {
    const t = m.u16(esi);
    esi += 2;
    m.w8(edi + o - 0x4000, t & 0xff);
    m.w8(edi + o, (m.u8(edi + o) & 0x7f) | ((t >> 8) | 0x16));
    craterSparks(g, edi);
  }
}
