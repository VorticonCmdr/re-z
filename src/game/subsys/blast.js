// Explosions started by effects: the burning-debris expiry 0x6b2fa, the blast FUN_00085003
// (explosion, critters and units around it) and the explosion FUN_00082e0c (sound, damage to
// objects/buildings/forts/trees, smoke, ground craters). Static addresses in comments; only
// the paths level 1's first combat reaches are translated, the others stop with
// g.unsupported.
import { damageUnit, unitDies, unitKilled, vehicleDestroyed } from './damage.js';
import { spawnBlood } from './particles.js';
import { S } from '../memory.js';
import { rand } from '../core.js';
import { CODE_CALLBACKS, mapCell } from './fxcommon.js';
import { spawnDebris, spawnSmoke, spawnSparks, spawnSplash, spawnRocks, spawnFallingParts, spawnTreeParts } from './particles.js';
import { buildArea } from '../territory.js';
import { crittersInBlast, unitsInBox } from './fx.js';
import { playSample, nearView } from './sound.js';
import { buildingAt } from './unitsprites.js';
import { speechRequest } from './speech.js';
import { fortTaken } from './fort.js';
import { buildingDestroyed } from './destroy.js';
import { barrelExplosion } from './barrel.js';
import { cover } from '../cover.js';
import { bridgeDamage } from './bridge.js';
import { orderAtOwnPlace } from './walk.js';
import { objectNear } from './probe.js';
import { puffAt } from './draw.js';
import { spawnParticles } from './particles.js';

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
  blastUnits(g);
}

// FUN_00084f8f: a blast of strength DL at (AX, BX) by an object's frame wrap (draw_objects): the
// explosion with [0x13c940], [0x13c967], [0x13c969], [0x13c96b] set, then critters within 0x18 and
// the units in (AX..AX + 0x18, BX..BX + 0x18) of the other teams ([0x13c96a]) are hit
export function blastObject(g, ax, bx, dl, ebp) {
  g.setb(0x13c940, 1);
  g.setb(0x13c967, 1);
  g.setb(0x13c969, 1);
  g.setb(0x13c96b, 1);
  explosion(g, ax, bx, dl, ebp);
  g.setb(0x13c969, 0);
  g.setb(0x13c96b, 0);
  g.setb(0x13c967, 0);
  g.setb(0x13c940, 0);
  g.setb(0x13c968, dl);
  const x = w16(ax), y = w16(bx);
  g.setb(0x13c96a, 1);
  g.setb(0x13c96b, 1);
  crittersInBlast(g, x, y);
  unitsInBox(g, x, y, w16(x + 0x18), w16(y + 0x18));
  blastUnits(g);
}

// 0x85041: the units of the list 0x1b0f95 that are armed (+0x31 bit 2; with [0x13c96a] not of the
// team [0x134f58]) are hit by the blast
function blastUnits(g) {
  const m = g.m;
  {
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
    if (damageUnit(g, unit, dh)) {
      vehicleDestroyed(g, unit, true); // 0x850e9: FUN_00085115
      unitDies(g, unit); // FUN_000604cc
      g.setb(0x1396ab, 0);
    }
    return;
  }
  parts();
  spawnBlood(g, 2); // FUN_0006a869
  if (!damageUnit(g, unit, dh)) return;
  if (g.b(0x13c96a) === 0) { cover('soldierKilledByBlast'); unitKilled(g, unit); return; } // FUN_0008479d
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
  const tree = treeAt(g, w16(ax + 0x10), w16(bx + 0x18));
  if (tree !== null) treeHit(g, tree); // 0x82f16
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
  ground(g, cell, dl, ebp);
  if (g.b(0x13c940) !== 0) return;
  if (g.b(0x13c966) === 0 && g.b(0x13c942) !== 0 && (m.u8(ebp + 0x21) & 0x40)) {
    // The POPAD at 0x83227 has no PUSHAD of its own left: it pops the stack words above the explosion's return address, so FUN_00083508 gets EAX = [7], EBX = [4], EBP = [2] (docs/re/NOTES.md
    // "Crashes of the original": the oracle's stack at a real beam impact). The caller of the beam impact (projectiles.js) records them in g.beamPopped
    const p = g.beamPopped;
    if (!p) return g.crash({ undefined: { why: 'An explosion of a +0x21 bit 6 record outside the beam impact: its POPAD at 0x83227 pops the caller\'s stack words, which the port does not model.' }, where: 'explosion at 0x83227' });
    return beamImpact(g, p.ax, p.bx, p.ebp);
  }
  explosionRecord(g, ax, bx, dl, ebp);
}

// 0x83227..0x83329: the explosion of a beam (+0x21 bit 6, a type 0x26 unit's shot; [0x13c942] != 0, [0x13c966] = 0): no crater or explosion record. FUN_00083508 first
// (a splash record (flag 1) at the point ends it; else a record with flag 2 and a spray particle; none free ends it), then a building at the point is repaired
// by the strength [0xf3e99] (up to +0x1a, FUN_00082cb4 puts out its fire records), else an object of the seven near types at the point is destroyed (record freed,
// FUN_0007e1e0 a puff) [static; oracle: poke beam-*]
function beamImpact(g, ax, bx, ebp) {
  const m = g.m;
  ax &= 0xffff; // FUN_00083508's AX / BX (the callers' words; the sub-routines use the words)
  bx &= 0xffff;
  const ended = fn83508(g, ax, bx, ebp);
  if (g.beamProbe) g.beamProbe(ended); // tests: stop here (the oracle's `--stop 8322d#1`)
  if (ended) return;
  const hit = buildingAt(g, ax, bx, false); // FUN_00028e6e (writes [0xf3e93] / [0xf3e95] and, on a hit, [0xf4154])
  if (hit) {
    cover('beamBuilding');
    const b = g.d(0xf4154);
    const max = m.u16(b + 0x1a);
    if (s16(max) > s16(m.u16(b + 0x1c))) { // JLE 0x8329e
      m.w16(b + 0x1c, m.u16(b + 0x1c) + g.b(0xf3e99));
      if (s16(m.u16(b + 0x1c)) > s16(max)) m.w16(b + 0x1c, max);
      repairEffects(g, m.u32(b + 0x16), w16(max - m.u16(b + 0x1c)));
    }
    return;
  }
  if (objectNear(g, ax, bx) === null) return; // FUN_000754c6 (CF = no hit)
  cover('beamObject');
  const esi = g.d(0xf4134);
  const ox = m.u16(esi), oy = m.u16(esi + 2);
  m.w16(esi, 0xffff);
  puffAt(g, ox, oy); // FUN_0007e1e0
}

// FUN_00083508 (AX, BX the point, EBP the beam's record): CF = ended (a splash record at the point, or no free explosion record)
function fn83508(g, ax, bx, ebp) {
  const m = g.m;
  // FUN_000835a6: [0xf4134] = AX, [0xf40c0] = BX; a splash record (flag 1) whose box (x .. x + 0x10, y .. y + 0x10) holds the point
  g.setd(0xf4134, ax);
  g.setd(0xf40c0, bx);
  for (let n = 0, e = S(0x16f3c4); n < 0x32; n++, e += 0xa) {
    if (m.u16(e) === 0xffff || !(m.u8(e + 8) & 1)) continue;
    const x = m.u16(e), y = m.u16(e + 2);
    if (ax >= x && ax <= x + 0x10 && bx >= y && bx <= y + 0x10) return true;
  }
  // FUN_000827ec: the first free explosion record
  let edi = null;
  for (let n = 0, e = S(0x16f3c4); n < 0x32; n++, e += 0xa) if (m.u16(e) === 0xffff) { edi = e; break; }
  if (edi === null) return true;
  cover('beamRecord');
  m.w8(edi + 8, 2);
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w8(edi + 4, 0);
  m.w8(edi + 5, 0);
  // EBP is the caller's BX word in a real beam impact: a pointer into the real-mode vector table (the environment's low memory)
  const rd8 = (a) => {
    if (a >= 0x1000) return m.u8(a);
    const lm = g.env.lowMemory;
    try { return lm.u8(a); } catch (e) { return g.unsupported(0x8353a, `FUN_00083508 reads linear 0x${a.toString(16)} (real-mode memory not modelled)`); }
  };
  if (ebp === 0xffffffff) { m.w8(edi + 6, 0xff); m.w8(edi + 7, 0xff); } else { m.w8(edi + 6, rd8(ebp + 0x1e) & 3); m.w8(edi + 7, rd8(ebp + 0x20)); }
  g.setw(0xf3d47, w16(ax - 0xa0 + 8));
  g.setw(0xf3d49, w16(bx - 0x5c + 8));
  g.setw(0xf3ebf, 0x799);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  g.setb(0xff342, 7);
  // FUN_0006bbc5: the spray, one particle (init 0x6bbe8; [0xff33a] is cleared around it)
  const saved = g.b(0xff33a);
  g.setb(0xff33a, 0);
  g.setd(0xf409c, S(0x6bbe8));
  spawnParticles(g, 1);
  g.setb(0xff33a, saved);
  return false;
}

// FUN_00082cb4 (EDI = the building's fire records, 0x12 bytes each, 50; AX = the missing hit points): a burning record (+0xe bit 1, not bit 2) whose limit
// |+0xa| (not -2) is at least AX stops burning (bit 1 cleared); the first free record ends the list
function repairEffects(g, edi, ax) {
  const m = g.m;
  g.setw(0x13c952, ax);
  for (let n = 0x32; n > 0; n--, edi += 0x12) {
    if (m.u16(edi) === 0xffff) return;
    if ((m.u8(edi + 0xe) & 4) || !(m.u8(edi + 0xe) & 2)) continue;
    let bx = m.u16(edi + 0xa);
    if (bx === 0xfffe) continue;
    if (bx & 0x8000) bx = w16(-bx);
    if (ax > bx) continue; // JA
    m.w8(edi + 0xe, m.u8(edi + 0xe) & 0xfd);
  }
}

// 0x6bbe8: the init of the spray particle FUN_0006bbc5 spawns (FUN_0006beaf has stored the common start): +0x19 = rand & 3; the speed bytes +0xa / +0xb = (rand & 0xf)
// + half of it - 10 (each byte), +0xc = - max(rand & 3, 1), +0xd = 1, +0xe = 3, expiry 0x6bb68, life 0x1f4, +0x20 = (rand & 0x3f) - 0x20, +0x1e = 0
CODE_CALLBACKS.set(0x6bbe8, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, 0x6bbed) & 3);
  const v = rand(g, 0x6bbf7);
  let al = v & 0xf, ah = (v >> 8) & 0xf;
  al = (al + (al >> 1)) & 0xff;
  ah = (ah + (ah >> 1)) & 0xff;
  m.w8(ebp + 0xa, (al - 0xa) & 0xff);
  m.w8(ebp + 0xb, (ah - 0xa) & 0xff);
  let r = rand(g, 0x6bc16) & 3;
  if (r === 0) r = 1;
  m.w8(ebp + 0xc, -r & 0xff);
  m.w8(ebp + 0xd, 1);
  m.w8(ebp + 0xe, 3);
  m.w32(ebp + 0x14, S(0x6bb68));
  m.w16(ebp + 0x12, 0x1f4);
  m.w16(ebp + 0x20, ((rand(g, 0x6bc3d) & 0x3f) - 0x20) & 0xffff);
  m.w16(ebp + 0x1e, 0);
});

// 0x6bb68: the spray particle expires: smoke (FUN_0006bf68, sprite 0xb / flag 0x80) at its position, the record is freed (0xfc18)
CODE_CALLBACKS.set(0x6bb68, (g, { ebp }) => {
  const m = g.m;
  g.setw(0xf3d47, w16(m.u16(ebp + 6) + g.w(0x1398c0) - 0xa0));
  g.setw(0xf3d49, w16(m.u16(ebp + 8) + g.w(0x1398c2) - 0x5c));
  g.setb(0xff32c, 0xb);
  g.setb(0xff32f, 0x80);
  g.setb(0xff32d, 0x80);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0);
  spawnSmoke(g); // FUN_0006bf68
  m.w16(ebp, 0xfc18);
});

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
function ground(g, cell, dl, ebp) {
  const m = g.m;
  const cls = (e) => {
    g.setd(0x13c954, e);
    return m.u8(e) & 0x7f;
  };
  for (const e of [cell, cell - 1, cell + 1, cell - 0x80, cell + 0x80]) {
    const c = cls(e);
    if (c === 0x17) {
      // 0x83192: the bridge takes the damage; when it is destroyed by a unit's shot (not [0x13c967]) the shooter's attack is over
      if (bridgeDamage(g, e, dl, ebp) && g.b(0x13c967) === 0) {
        const u = S(0x162e54) + ((0xb8 * m.u8(ebp + 0x20)) & 0xffff);
        m.w8(u + 0x31, m.u8(u + 0x31) & 0xef);
        m.w8(u + 0x62, m.u8(u + 0x62) & 0xf7);
        m.w8(u + 0x67, m.u8(u + 0x67) & 0x7f);
        orderAtOwnPlace(g, u, S(0x1857a4) + ((0x48 * m.u8(u + 0x5d)) & 0xffff)); // FUN_00057379
      }
      return;
    }
    if (g.b(0x13c969) === 0 && (c === 0x12 || (c > 0 && c <= 6))) {
      treeRockDamage(g, e, dl); // 0x831ed: FUN_00044288 (DL = the strength, DH = 0)
      return;
    }
  }
  for (const e of [cell, cell + 1, cell - 1, cell - 0x80, cell + 0x80]) {
    const c = cls(e);
    if (c === 0) {
      if (g.b(0x13c964) === 0 && g.b(0x13c969) === 0) crater(g, e);
      return;
    }
    if (c === 7) { roadCrater(g, e); return; } // 0x831f4
  }
}

// FUN_00083d97: a road cell EDI (plane 1) of crater class 2 (table 0x107625) that does not
// show a road crater yet (FUN_00083ed0: tiles 0x10784a, only tested with plane-1 bit 7) gets
// one of the 4 road crater tiles 0x10784a + (rand & 3) * 2 (class stays 7) and sparks
// (FUN_0004443a); then FUN_00083f23 with DL = 7 (bit 7 clear) or 2 (left by FUN_00083ed0)
function roadCrater(g, esi) {
  const m = g.m;
  g.setb(0xf3e93, 7);
  const cls = () => m.u8(S(0x107625) + (((m.u8(esi) & 0x80 ? 0xf0 : 0) + m.u8(esi - 0x4000)) & 0xffff));
  let dl = 7;
  if (m.u8(esi) & 0x80) {
    dl = cls();
    if (dl === 2) {
      const ax = m.u8(esi - 0x4000) | ((m.u8(esi) & 0x80) << 8);
      for (let i = 0; i < 8; i++) if (m.u16(S(0x10784a) + i * 2) === ax) return; // STC
    }
  }
  const al = cls();
  if (al !== 2) return; // also 0xff
  const t = m.u16(S(0x10784a) + (rand(g, 0x83dd5) & 3) * 2);
  m.w8(esi - 0x4000, t & 0xff);
  m.w8(esi, (m.u8(esi) & 0x7f) | (t >> 8));
  m.w8(esi, (m.u8(esi) & 0x80) | g.b(0xf3e93));
  craterSparks(g, esi); // FUN_0004443a
  joinCraters(g, esi, dl); // FUN_00083f23
}

// FUN_00044288 (EDI = the plane-1 cell): [0x1330c4] = 1; a tree column (class 0x12 here or in
// the cell below) is followed down to its last 0x12 cell and back up to the first cell above
// that is not 0x12, counting the cells in [0x1330c4]; the 0x1388 tree/rock records at
// [0xf40a0] (8 bytes: plane-0 cell address, +4 record, +5 health) are searched for that
// cell's plane-0 address; a found one loses DL health; below 0 it falls (0x442f8, not
// translated)
function treeRockDamage(g, edi, dl) {
  const m = g.m;
  g.setb(0x1330c4, 1);
  const cls = (a) => m.u8(a) & 0x7f;
  if (cls(edi) === 0x12 || cls(edi + 0x80) === 0x12) {
    do edi += 0x80; while (cls(edi) === 0x12);
    edi -= 0x80;
    let al = 0x12;
    while (al === 0x12) {
      edi -= 0x80;
      al = cls(edi);
      g.setb(0x1330c4, g.b(0x1330c4) + 1);
    }
  }
  const eax = (edi - 0x4000) >>> 0;
  let p = g.d(0xf40a0);
  for (let n = 0x1388; n > 0; n--, p = (p + 8) >>> 0) {
    if (m.u32(p) !== eax) continue;
    const h = (m.u8(p + 5) - (dl & 0xff)) & 0xff;
    m.w8(p + 5, h);
    if (h & 0x80) rockDestroyed(g, p, eax, edi);
    return;
  }
}

// 0x442f8: the record is freed; the cell's bit is cleared in the bitmap of its area (record
// 0x17aa58 + 0x8a * +4, FUN_00044cfe); +4 + 1 rubble cells down from the plane-0 cell
// (FUN_000446fa) and, when the cell to the right is a wall not inside another area
// (FUN_00044371 CLC), the same right of it; the area is rebuilt (FUN_000447b2 with [0xff34a] =
// 0) and rock chunks / sparks fly from the plane-1 cell (FUN_00044505)
function rockDestroyed(g, p, eax, edi1) {
  const m = g.m;
  m.w32(p, 0xffffffff);
  const i = (eax - S(0xf6910)) >>> 0;
  const bx = ((i & 0xff80) >>> 3) & 0xffff;
  const ax = ((i & 0x7f) << 4) & 0xffff;
  const ebp = S(0x17aa58) + ((0x8a * m.u8(p + 4)) & 0xffff);
  const bit = (((((ax - m.u16(ebp)) & 0xffff) >>> 4) + (((bx - m.u16(ebp + 2)) << 1) & 0xffff)) & 0xffff);
  const q = ebp + 0xa + (bit >>> 3);
  m.w8(q, m.u8(q) & ~(0x80 >>> (bit & 7)) & 0xff); // FUN_00044cfe
  const cl = (m.u8(ebp + 4) + 1) & 0xff;
  rubble(g, eax, cl);
  if (!insideOtherArea(g, eax)) rubble(g, eax + 1, cl);
  g.setb(0xff34a, 0);
  buildArea(g, ebp); // FUN_000447b2
  rockSparks(g, edi1); // FUN_00044505
}

// FUN_000446fa: ECX cells down from the plane-0 cell EDI get a rubble tile (word table
// 0x1333fa, rand & 7; plane-1 class 0x16 | the tile's bit 7)
function rubble(g, edi, ecx) {
  const m = g.m;
  if ((ecx & 0xffffffff) === 0) g.loopWrap(0x44723, 'LOOP with ECX = 0 in FUN_000446fa');
  for (let n = ecx; n > 0; n--, edi += 0x80) {
    const w = m.u16(S(0x1333fa) + (rand(g, 0x446ff) & 7) * 2);
    m.w8(edi, w & 0xff);
    m.w8(edi + 0x4000, 0x16 | ((w >> 8) & 0x80));
  }
}

// FUN_00044371: CF unless the plane-1 cell right of the plane-0 cell EDI is a wall (table
// 0x105764) whose pixel position (FUN_00018d26, - (8, 6)) lies in no other area's bitmap
// (the 20 records at 0x17aa58 except [0x1ebf68], within 0x200 px); true = CF
function insideOtherArea(g, edi) {
  const m = g.m;
  const p1 = edi + 0x4001;
  if (g.b(0x105764 + (m.u8(p1) & 0x7f)) === 0) return true;
  const i = (p1 - S(0xfa910)) >>> 0;
  const x = ((((i & 0x7f) << 4) + 8 - 8) & 0xffff);
  const y = ((((i >>> 7) << 4) + 6 - 6) & 0xffff);
  g.setw(0x1ebf64, x);
  g.setw(0x1ebf66, y);
  for (let n = 0, esi = S(0x17aa58); n < 0x14; n++, esi += 0x8a) {
    if (esi === g.d(0x1ebf68)) continue;
    const ax = (x - m.u16(esi)) & 0xffff;
    if ((ax & 0x8000) || ax >= 0x200) continue;
    const by = (y - m.u16(esi + 2)) & 0xffff;
    if ((by & 0x8000) || by >= 0x200) continue;
    const b = ((ax >>> 4) + ((by >>> 4) << 5)) & 0xffff;
    if (m.u8(esi + 0xa + (b >>> 3)) & (0x80 >>> (b & 7))) return true;
  }
  return false;
}

// FUN_00044505: from the plane-1 cell EDI (position x * 16, y * 16 in 0x1330b0/0x1330b4): 1/1/2/2
// rock chunks (FUN_0006adb4, sprite [0x133092] or, rand negative, [0x133094], one roll) at - 8,
// then at + 4 2/4/8/16 sparks of [0x13308e]/[0x133090] and at + 2 2/4/8/16 of
// [0x13308a]/[0x13308c] (FUN_0006aa11; a roll each), every one placed by FUN_0004469c
function rockSparks(g, edi) {
  const i = (edi - S(0xfa910)) >>> 0;
  g.setd(0x1330b0, (i & 0x7f) << 4);
  g.setd(0x1330b4, (i & 0xffffff80) >>> 3);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, rand(g, 0x44541) & 0x8000 ? g.w(0x133094) : g.w(0x133092));
  g.setb(0xff342, 0xb);
  g.setd(0x1330b8, 0x6adb4 + 0x20f000);
  const d = g.b(0xff36d);
  g.setd(0x1330b0, (g.d(0x1330b0) - 8) >>> 0);
  g.setd(0x1330b4, (g.d(0x1330b4) - 8) >>> 0);
  for (let n = d >= 2 ? 2 : 1; n > 0; n--) sparkAt(g);
  g.setb(0xff32d, 4);
  g.setb(0xff342, 7);
  g.setd(0x1330b8, 0x6aa11 + 0x20f000);
  g.setd(0x1330b0, (g.d(0x1330b0) + 4) >>> 0);
  g.setd(0x1330b4, (g.d(0x1330b4) + 4) >>> 0);
  const k = d === 0 ? 2 : d === 1 ? 4 : d === 2 ? 8 : 0x10;
  for (let n = k; n > 0; n--) {
    g.setw(0xf3ebf, rand(g, 0x44612) & 0x8000 ? g.w(0x133090) : g.w(0x13308e));
    sparkAt(g);
  }
  g.setd(0x1330b0, (g.d(0x1330b0) + 2) >>> 0);
  g.setd(0x1330b4, (g.d(0x1330b4) + 2) >>> 0);
  for (let n = k; n > 0; n--) {
    g.setw(0xf3ebf, rand(g, 0x44679) & 0x8000 ? g.w(0x13308c) : g.w(0x13308a));
    sparkAt(g);
  }
}

// FUN_0004469c: one particle of [0x1330b8] at (rand & 0xf + [0x1330b0] - 0xa0, rand / (0xffff
// / ([0x1330c4] * 16)) + [0x1330b4] - 0x5c)
function sparkAt(g) {
  const bx = (g.b(0x1330c4) << 4) & 0xffff;
  if (bx === 0) return g.divideError(0x446ae, 'FUN_0004469c: DIV BX');
  const ebx = Math.floor(0xffff / bx);
  const q = Math.floor((rand(g, 0x446b8) & 0xffff) / ebx);
  const x = ((rand(g, 0x446c9) & 0xf) + g.d(0x1330b0) - 0xa0) | 0;
  const y = (q + g.d(0x1330b4) - 0x5c) | 0;
  g.setw(0xf3d47, x & 0xffff);
  g.setw(0xf3d49, y & 0xffff);
  const t = (g.d(0x1330b8) - 0x20f000) >>> 0;
  if (t === 0x6adb4) spawnRocks(g, 1);
  else if (t === 0x6aa11) spawnSparks(g, 1);
  else g.unsupported(0x446f2, `particle spawner 0x${t.toString(16)}`);
}

// FUN_000838df: objects (FUN_000291d1) at the four corners (x+4/x+0x14, y+0x10/y+0x20); a hit
// damages the object (not translated); [0xf4134] = the record or the table end
export function objectDamage(g, ax, bx, dl, ebp) {
  if (g.b(0x13c966) !== 0) return;
  for (const [dx, dy] of [[4, 0x10], [0x14, 0x10], [4, 0x20], [0x14, 0x20]]) {
    const r = objectProbe(g, ax + dx, bx + dy);
    g.setd(0xf4134, r.esi);
    if (r.hit) { objectHit(g, ax & 0xffff, bx & 0xffff, dl, ebp); return; }
  }
}

// 0x8394f: an object in the explosion throws debris (FUN_0006a7f5: 8 / 16 / 32 / 64 by
// detail at (x - 0x9a, y - 0x50)); unless [0x134f12] its +0xf loses DL; at 0 or below it is
// destroyed (0x839f8, not translated)
function objectHit(g, ax, bx, dl, ebp) {
  g.setw(0xf3d47, ax - 0x9a);
  g.setw(0xf3d49, bx - 0x50);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 4);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0xfa);
  const d = g.b(0xff36d);
  spawnDebris(g, d === 0 ? 8 : d === 1 ? 0x10 : d === 2 ? 0x20 : 0x40);
  if (g.b(0x134f12) === 0) {
    const esi = g.d(0xf4134);
    const v = (g.m.u8(esi + 0xf) - (dl & 0xff)) & 0xff;
    g.m.w8(esi + 0xf, v);
    if (v !== 0 && !(v & 0x80)) return;
  }
  objectDestroyed(g, ax, bx, ebp);
}

// 0x839f8: the object is destroyed: sparks (FUN_0006aa11, sprite 0x22d, colour EBP +0x62 & 3,
// 8 / 16 / 32 / 64 by detail); barrels (type words 0x15e / 0x15f, FUN_00083cda) explode;
// [0x13c94c]/[0x13c94e] = its position; type +0x12 bit 2: its cell (+0x10 for bit 1) becomes
// class 0x16 (bit 3: a falling part FUN_0006af81, not translated); else the types 0x1e 0x19
// 0x18 0x1b 0x20 0x22 0x24 0x26 6 (by (type - 0xd5974) / 0x19) give their 2x2 cells the
// classes kept in +0x14..+0x17 back (0x1c -> 0x16) unless [0x13b65a]; type 0x1f kills its
// users (FUN_00083c05, not translated); the record is freed and FUN_00083c57 turns class-0x1c
// cells around the position into 0x16 ([0x13c948] counts them)
function objectDestroyed(g, ax, bx, ebp) {
  const m = g.m;
  g.setw(0xf3d47, ax - 0x9a);
  g.setw(0xf3d49, bx - 0x50);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, m.u8(ebp + 0x62) & 3);
  g.setw(0xf3ebf, 0x22d);
  g.setb(0xff342, 5);
  const d = g.b(0xff36d);
  spawnSparks(g, d === 0 ? 8 : d === 1 ? 0x10 : d === 2 ? 0x20 : 0x40);
  barrelExplosion(g, ebp); // 0x83a6f: FUN_00083cda (a barrel; [0xf4134] is read again after it)
  const esi = g.d(0xf4134);
  const type = m.u32(esi + 4);
  const tw = m.u16(type);
  g.setw(0x13c94c, m.u16(esi));
  g.setw(0x13c94e, m.u16(esi + 2));
  const div = (type - S(0xd5974)) >>> 0;
  const q = Math.floor((div & 0xffff) / 0x19);
  if (div > 0xffff || q > 0xff) return g.divideError(0x83b87, 'object type index (DIV BL 0x19)');
  if (m.u8(type + 0x12) & 4) {
    const cl = m.u8(type + 0x12);
    g.setw(0xf3e97, tw);
    g.setw(0x13c950, m.u16(esi + 0x20));
    let y = m.u16(esi + 2);
    if (cl & 2) y = (y + 0x10) & 0xffff;
    const c = mapCell(m.u16(esi), y) + 0x4000;
    m.w8(c, (m.u8(c) & 0x80) | 0x16);
    if (cl & 8) {
      // 0x83af5: a falling part of the object's own sprite ([0xf3e97]) from its position
      g.setw(0xf3e93, m.u16(esi));
      g.setw(0xf3e95, (y - 8) & 0xffff);
      g.setb(0xff32f, 0);
      g.setb(0xff32d, 0xc);
      g.setb(0xff32e, 0);
      g.setw(0xf3ebf, g.w(0xf3e97));
      g.setb(0xff342, 0);
      g.setw(0xf3d47, (m.u16(esi) - 0xa0) & 0xffff);
      g.setw(0xf3d49, (m.u16(esi + 2) - 0x5c) & 0xffff);
      spawnFallingParts(g, 1); // FUN_0006af81
      if (g.b(0x134ef0) === 1 && g.w(0xf3e97) === 0x1748) { g.unsupported(0x83b79, 'FUN_00049f69 (FUN_0006b1d3) for object sprite 0x1748'); return; }
    }
  } else if ([0x1e, 0x19, 0x18, 0x1b, 0x20, 0x22, 0x24, 0x26, 6].includes(q)) {
    if (g.b(0x13b65a) === 0) {
      let c = mapCell(m.u16(esi), m.u16(esi + 2)) + 0x4000;
      const put = (k) => {
        let al = m.u8(esi + 0x14 + k) & 0x7f;
        if (al === 0x1c) al = 0x16;
        m.w8(c, (m.u8(c) & 0x80) | al);
        c++;
      };
      put(0); put(1);
      c += 0x7e;
      put(2); put(3);
    }
  } else if (q === 0x1f) {
    // FUN_00083c05: the units manning it (state 0x3e or +0x87 bit 5, +0xaf = the object's index) die
    const idx = Math.floor(((esi - S(0x1b188c)) & 0xffff) / 0x28);
    if (idx > 0xff) return g.divideError(0x83c19, 'object index (DIV BL 0x28)');
    for (let n = 0, u = S(0x162e54); n < 0xf0; n++, u += 0xb8) {
      if (m.u8(u + 0x35) !== 0x3e && !(m.u8(u + 0x87) & 0x20)) continue;
      if (m.u8(u + 0xaf) !== (idx & 0xff)) continue;
      m.w8(u + 0x30, 0xff);
      unitDies(g, u); // FUN_000604cc
    }
  }
  m.w16(esi, 0xffff);
  // FUN_00083c57
  let c = mapCell(g.w(0x13c94c), g.w(0x13c94e)) + 0x4000;
  for (const step of [0, 1, 0x7f, 1]) {
    c += step;
    if ((m.u8(c) & 0x7f) === 0x1c) {
      g.setd(0x13c948, g.d(0x13c948) + 1);
      m.w8(c, (m.u8(c) & 0x80) | 0x16);
    }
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

// FUN_0003f7cb: a live building at (x + 0x10, y + 0x10) (unless [0x13c96b]) loses DL hit
// points; [0x13ad0c] = 1 during the search (FUN_00028e6e). 0x3f7fb: [0xf413c] = EBP; a
// building without its damage sprite yet (+0x4f = 0xff) takes it from table 0x10cde6 by
// tenths of its health ([0xf4138] = health * 100 / max); at 0 health the attacker's team
// record gets the "building destroyed" speech (FUN_000462a4, not with [0x13c967]) and
// FUN_0003ea87 runs (destroy.js)
export function buildingDamage(g, ax, bx, dl, ebp) {
  const m = g.m;
  const saved = g.d(0x13ad0c);
  if (g.b(0x13c96b) === 0) {
    ax = w16(ax + 0x10);
    bx = w16(bx + 0x10);
  }
  g.setb(0x13ad0c, 1);
  const r = buildingAt(g, ax, bx, false);
  if (r) {
    g.setd(0xf413c, ebp);
    const b = g.d(0xf4154);
    if (m.u16(b + 0x1c) !== 0) {
      if (m.u8(b + 0x4f) === 0xff) {
        const max = m.u16(b + 0x1a);
        if (max === 0) return g.divideError(0x3f827, 'FUN_0003f7cb: building with max health 0');
        const pct = Math.floor((m.u16(b + 0x1c) * 0x64) / max) >>> 0;
        g.setd(0xf4138, pct);
        const q = Math.floor((pct & 0xffff) / 10);
        if (pct > 0xffff || q > 0xff) return g.divideError(0x3f830, 'FUN_0003f7cb: health percentage (DIV BL 10)');
        m.w8(b + 0x4f, m.u8(S(0x10cde6) + ((10 - q) & 0xff)));
      }
      let h = m.u16(b + 0x1c) - (dl & 0xff);
      if (h <= 0) h = 0;
      m.w16(b + 0x1c, h);
      if (h === 0) {
        if (g.b(0x13c967) === 0) buildingDestroyedSpeech(g, S(0x162e54) + ((m.u8(ebp + 0x20) * 0xb8) & 0xffff));
        buildingDestroyed(g, b); // FUN_0003ea87
      }
    }
  }
  g.setd(0x13ad0c, saved);
}

// FUN_000462a4: speech 0x727 (EAX = 4) when the unit EBP belongs to the player (single
// player, or a network game with [0x10cc02] = 0)
function buildingDestroyedSpeech(g, ebp) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  if ((g.m.u8(ebp + 0x31) & 3) !== g.b(0xfe91d)) return;
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, 0x727);
}

// FUN_0008363d: an explosion near a fort: the radar tower box of team 0 ([0xf3d1b] - 0x10 ..
// + 0xc0) and the fort of the other team than EBP's +0x1e (0xa0-pixel squares at
// [0xf3d1b]/[0xf3d1d] - 0x10 or [0xf3d1f]/[0xf3d21]); hits are not translated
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
    if (d <= 0x40) {
      // FUN_00028b47 hit: [0x115729]/[0x11572b] = the tree position; FUN_00028aa3:
      // [0xf4154] = the tree, [0xf40c0] = its object (0x1b188c + 0x28 * +5); the critters on
      // the tree's cell leave it (FUN_00028af4)
      g.setw(0x115729, m.u16(ebp));
      g.setw(0x11572b, m.u16(ebp + 2));
      g.setd(0xf4154, ebp);
      g.setd(0xf40c0, S(0x1b188c) + ((0x28 * m.u8(ebp + 5)) & 0xffff));
      crittersOffTree(g, g.w(0x115729), g.w(0x11572b));
      return ebp;
    }
  }
  return null;
}

// FUN_00028af4: critters (0x182f54, 100 x 0x40) whose +8/+0xa equal the cell of (ax, bx)
// (& 0xfff0): +0x10 = -1, +0x35 &= 0x7e, freed when +0x27 != 0
function crittersOffTree(g, ax, bx) {
  const m = g.m;
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  ax &= 0xfff0;
  bx &= 0xfff0;
  for (let esi = S(0x182f54), n = 0x64; n > 0; n--, esi += 0x40) {
    if (m.u16(esi) === 0xffff) continue;
    if (m.u16(esi + 8) !== ax || m.u16(esi + 0xa) !== bx) continue;
    m.w16(esi + 0x10, 0xffff);
    m.w8(esi + 0x35, m.u8(esi + 0x35) & 0x7e);
    if (m.u16(esi + 0x27) !== 0) m.w16(esi, 0xffff);
  }
}

// 0x82f16: a tree in the explosion: its object is freed, its cell's class cleared (bit 7
// kept), the tree freed, and three falling parts (FUN_00082d4d: sprites [0x11572d + planet *
// 2] + 0, 1, 2 through FUN_0006afc4) with particles forced on ([0xff33a] = 0 meanwhile)
function treeHit(g, ebp) {
  const m = g.m;
  m.w16(g.d(0xf40c0), 0xffff);
  const ax = g.w(0x115729), bx = g.w(0x11572b);
  if (m.u16(ebp) !== 0xffff) {
    const c = mapCell(m.u16(ebp), m.u16(ebp + 2)) + 0x4000;
    m.w8(c, m.u8(c) & 0x80);
  }
  m.w16(ebp, 0xffff);
  const saved = g.b(0xff33a);
  g.setb(0xff33a, 0);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, 0);
  const planet = m.u8(S(0xd2402) + ((0xf0 * g.b(0xf3d63)) & 0xffff));
  g.setw(0xf3ebf, g.w(0x11572d + planet * 2));
  g.setb(0xff342, 0);
  for (let i = 0; i < 3; i++) {
    if (i) g.setw(0xf3ebf, g.w(0xf3ebf) + 1);
    g.setw(0xf3d47, (ax - 0xa0) & 0xffff);
    g.setw(0xf3d49, (bx - 0x5c) & 0xffff);
    spawnTreeParts(g, 1); // FUN_0006afc4
  }
  g.setb(0xff33a, saved);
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
