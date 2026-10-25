// Units taking damage and dying: a bullet hitting a soldier (0x5a3f4.. in FUN_0005a35a), the
// damage routine FUN_00085344, the group alarm FUN_00074250, the death of a unit
// FUN_000604cc / FUN_00060a52 (wreck or corpse FUN_00060c5b / FUN_000611fc, group exit).
// Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { CODE_CALLBACKS } from './fxcommon.js';
import { spawnParticles, spawnDebris, spawnSparks, spawnBurningPieces } from './particles.js';
import { playSample, panToScreenX, nearView } from './sound.js';
import { dropChains, leaveSlot, releaseSpot } from './movement.js';
import { leaveGroup } from './board.js';
import { objectDamage } from './blast.js';
import { cover } from '../cover.js';

const UNITS = S(0x162e54);
const GROUPS = S(0x1857a4);
const s8 = (v) => (v << 24) >> 24;

const groupOf = (g, ebp) => GROUPS + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff);

// 0x5a3f4: the bullet `ebp` hit unit `eax` (FUN_0005a35a found it within 8 / 0x10 pixels).
// Soldiers (+0x79 = 0) take the bullet's damage +0xa; armour (vehicles, guns: 0x5a44d) is not
// translated. Returns CF (always set: the bullet is spent).
export function bulletHitsUnit(g, ebp, eax) {
  const m = g.m;
  g.setb(0x138d9e, 1);
  g.setd(0xf4134, eax);
  const k = m.u8(eax + 0x79);
  const t = m.u8(eax + 0x30);
  // 0x5a402: guns (CL = 1), vehicles of types 0x22 / 0x1b and those whose stat record +0x19
  // is 3 (CL = 0) first roll against the shooter's accuracy (0x5a44d)
  let roll = -1;
  if (k === 2) roll = 1;
  else if (t !== 0x20 && t !== 0x24 && t !== 0x26 && k === 1) {
    if (t === 0x22 || t === 0x1b || m.u8(m.u32(eax + 8) + 0x19) === 3) roll = 0;
  }
  if (roll >= 0) {
    // 0x5a44d: rand & 0x7f against the shooter's accuracy +0x2 (halved for types 0x1b / 0x18,
    // which are only rolled from behind: the target facing + 4 = the shooter's), >> CL
    const shooter = UNITS + ((0xb8 * m.u8(ebp + 0xd)) & 0xffff);
    const al = rand(g, 0x5a464) & 0x7f;
    let ah = m.u8(shooter + 2);
    let rolled = true;
    if (t === 0x1b || t === 0x18) {
      ah >>= 1;
      if (((m.u8(eax + 0x39) + 4) & 7) !== m.u8(shooter + 0x39)) rolled = false;
    }
    if (rolled) {
      ah >>= roll;
      if (s8(al) < s8(ah)) {
        // the bullet's damage goes to the hit points directly (FUN_000853bf)
        if (damageDirect(g, eax, m.u8(ebp + 0xa))) {
          // 0x5a4a3: FUN_0008479d with [0x138d9c] = 1 (no vehicle pieces)
          g.setb(0x138d9c, 1);
          unitKilled(g, eax);
          g.setb(0x138d9c, 0);
        }
        return true;
      }
    }
  }
  // 0x5a4b9
  let dh = m.u8(ebp + 0xa);
  if (k !== 0 && k !== 3 && k !== 0xf && k !== 0x10) {
    // armour: the damage minus [0xf3f49]; none left: 1 when rand bit 9 is set, else 0
    dh = (dh - g.b(0xf3f49)) & 0xff;
    if (!(s8(dh) > 0)) dh = (rand(g, 0x5a4e2) & 0x200) ? 1 : 0;
  }
  const unit = eax;
  // 0x5a4ed: the hit sound (sample 0xa) near the view
  if (nearView(g, m.u16(unit + 0x2c), m.u16(unit + 0x2e))) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0xa));
    panToScreenX(g, g.b(0x134471));
  }
  // 0x5a529: blood particles (FUN_0006c149) at the unit, 1/1/2/2 by detail (vehicles 1/2/3/4)
  g.setw(0xf3d47, m.u16(unit + 0x2c) - 0x92);
  g.setw(0xf3d49, m.u16(unit + 0x2e) - 0x52);
  g.setb(0xff32f, 0x80);
  g.setb(0xff32d, 4);
  g.setb(0xff32e, 0);
  g.setw(0xf3ebf, 0xfa);
  const d = g.b(0xff36d);
  let cx;
  if (m.u8(g.d(0xf4134) + 0x79) === 1) cx = d === 0 ? 1 : d === 1 ? 2 : d === 2 ? 3 : 4;
  else cx = d === 0 || d === 1 ? 1 : 2;
  g.setd(0xf409c, S(0x6c158));
  spawnParticles(g, cx);
  // 0x5a5e3
  if (!damageUnit(g, unit, dh)) return true;
  if (k !== 0 && k !== 3 && k !== 0xf && k !== 0x10) vehicleDestroyed(g, unit); // FUN_000845fe
  unitDies(g, unit);
  return true;
}

// 0x6c158 (init of FUN_0006c149): blood drop
CODE_CALLBACKS.set(0x6c158, (g, { ebp }) => {
  const m = g.m;
  m.w8(ebp + 0x19, rand(g, 0x6c15d) & 3);
  const r1 = rand(g, 0x6c167);
  const bl = r1 & 0xf, bh = (r1 >> 8) & 0xf;
  const r2 = rand(g, 0x6c174) & 0x707;
  m.w8(ebp + 0xa, ((r2 & 0xff) + bl - 0xc) & 0xff);
  m.w8(ebp + 0xb, ((r2 >> 8) + bh - 0xc) & 0xff);
  m.w8(ebp + 0xc, -((rand(g, 0x6c18c) & 1) + 3) & 0xff);
  m.w32(ebp + 0x14, S(0x6c05a));
  m.w16(ebp + 0x12, 0x40);
  m.w8(ebp + 0xd, 2);
  m.w8(ebp + 0xe, 1);
});

// FUN_00085344: unit `ebp` takes DH damage. +0x62 bit 2 (hit), +0x94 = 7 (hit display);
// units with +0x98 & 0x14 are immune. Soldiers (stat record +8 = -1) lose hit points +0x3a;
// the group is alarmed (FUN_00074250). Returns the sign of the subtraction: true = dead
// (the byte went below 0).
export function damageUnit(g, ebp, dh) {
  const m = g.m;
  m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 4);
  m.w8(ebp + 0x94, 7);
  let dead = false;
  if (!(m.u8(ebp + 0x98) & 0x14)) {
    m.w8(ebp + 0x87, m.u8(ebp + 0x87) & 0xfd);
    if (g.b(0x13c96b) !== 0) {
      // 0x8536d: a blast of an object (blastObject, [0x13c96b]) marks the unit (+0x87 bit 1); a type 0x26 unit takes no damage: its hit
      // flag is cleared and +0x8e = 2 (0x85384 -> 0x853b6, not dead)
      m.w8(ebp + 0x87, m.u8(ebp + 0x87) | 2);
      cover('damageBlastFlag');
      if (m.u8(ebp + 0x30) === 0x26) {
        m.w8(ebp + 0x62, m.u8(ebp + 0x62) & 0xfb);
        m.w16(ebp + 0x8e, 2);
        groupAlarm(g, ebp);
        return false;
      }
    }
    const edi = m.u32(ebp + 8);
    if (edi !== 0xffffffff) {
      // 0x85391: the stat record's health word +8 (thresholds FUN_000853f5); below 0 the hit
      // points +0x3a go to 0 before the subtraction
      statThresholds(g, ebp, edi, dh);
      const w = (m.u16(edi + 8) - dh) & 0xffff;
      m.w16(edi + 8, w);
      if (!(w & 0x8000)) { groupAlarm(g, ebp); return false; }
      m.w8(ebp + 0x3a, 0);
    }
    const v = (m.u8(ebp + 0x3a) - dh) & 0xff;
    m.w8(ebp + 0x3a, v);
    dead = (v & 0x80) !== 0;
  }
  groupAlarm(g, ebp);
  return dead;
}

// FUN_000853bf: DH damage straight to the hit points +0x3a (+0x62 bit 2, +0x94 = 3; immune
// with +0x98 & 0x14), the group alarm; returns true when the byte went below 0
function damageDirect(g, ebp, dh) {
  const m = g.m;
  let dead = false;
  if (!(m.u8(ebp + 0x98) & 0x14)) {
    m.w8(ebp + 0x62, m.u8(ebp + 0x62) | 4);
    m.w8(ebp + 0x94, 3);
    const v = (m.u8(ebp + 0x3a) - dh) & 0xff;
    m.w8(ebp + 0x3a, v);
    dead = (v & 0x80) !== 0;
  }
  groupAlarm(g, ebp);
  return dead;
}

// FUN_000853f5 (AX = the damage, EDI = the stat record): crossing half / a quarter / three
// quarters of the maximum +0xa (from above, unsigned) scales the record's +7 and +0x20 and the
// unit's +0x2 and +0x6 by 80 / 85 / 90 % (MUL / DIV by 100 in bytes; types 0x22 / 0x16 keep
// +0x20)
function statThresholds(g, ebp, edi, ax) {
  const m = g.m;
  if ((ax & 0xffff) === 0) return;
  const half = m.u16(edi + 0xa) >>> 1;
  const quarter = half >>> 1;
  const three = (half + quarter) & 0xffff;
  const now = m.u16(edi + 8);
  const after = (now - ax) & 0xffff;
  let pct = 0;
  if (after <= quarter) { if (now > quarter) pct = 0x50; }
  else if (after <= half) { if (now > half) pct = 0x55; }
  else if (after <= three) { if (now > three) pct = 0x5a; }
  if (pct === 0) return;
  const scale = (a) => {
    const p = m.u8(a) * pct;
    const q = Math.floor(p / 0x64);
    if (q > 0xff) return g.divideError(0x8546c, 'FUN_000853f5: DIV CL 0x64');
    m.w8(a, q);
  };
  scale(edi + 7);
  const ch = m.u8(edi + 0x20);
  scale(edi + 0x20);
  const t = m.u8(ebp + 0x30);
  if (t === 0x22 || t === 0x16) m.w8(edi + 0x20, ch);
  scale(ebp + 2);
  scale(ebp + 6);
}

// FUN_00074250: a member's group gets the alarm counter +0x10 = 0x4b
export function groupAlarm(g, esi) {
  if (g.m.u8(esi + 0x5c) === 0) return;
  g.m.w8(groupOf(g, esi) + 0x10, 0x4b);
}

// FUN_0008479d (EBP = the unit): a destroyed vehicle (+0x79 = 1, not with [0x138d9c]) by type
// is not translated; others (FUN_00084827): the death without remains ([0x13c941], [0xff334]),
// then a body part (debris particle with sprite 0x76f, frames 7, colour slot +0x62 & 3; its
// landing 0x6a8dd) at the unit, [0xf4154] = the unit
export function unitKilled(g, ebp) {
  const m = g.m;
  const vehicle = m.u8(ebp + 0x79) === 1 && g.b(0x138d9c) === 0;
  killed84827(g, ebp);
  if (!vehicle) return;
  // 0x847b5: the piece just thrown ([0xf4154]) flies higher (+0xc = -12); particles on; the
  // type's burning pieces (0x22 FUN_0008490b, 0x1e 0x84a26, 6 0x84b1b, 0x18 0x84d30, 0x19
  // 0x84c3b, 0x20 0x84dfa, 0x24 0x84ec4; 0x26 FUN_00084f8e is a RET)
  m.w8(g.d(0xf4154) + 0xc, 0xf4);
  g.setb(0xff33a, 0);
  const P = {
    0x22: [[0x1641, 3, 4], [0x1637, 0, 1]],
    0x1e: [[0x166b, 7, 1], [0x1673, 0, 1], [0x215, 7, 1]],
    6: [[0x616, 7, 1], [0x200, 0, 1], [0x209, 7, 1], [0x215, 7, 1]],
    0x19: [[0x14d9, 7, 1], [0x14c5, 0, 1], [0x215, 7, 1]],
    0x18: [[0x74d, 7, 1], [0x735, 0, 1]],
    0x20: [[0x162f, 7, 1], [0x1638, 0, 1]],
    0x24: [[0x16ba, 7, 1], [0x1640, 0, 1]],
  }[m.u8(ebp + 0x30)];
  if (P === undefined) {
    if (m.u8(ebp + 0x30) !== 0x26) killed84827(g, ebp); // 0x847f5: JMP 0x84827 again
    return;
  }
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  if (nearView(g, ax, bx) && g.b(0x107dc8) === 0) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 6));
    panToScreenX(g, g.b(0x134471));
    g.setb(0x107dc8, 1);
  }
  g.setw(0xf3d47, ax - 0x98);
  g.setw(0xf3d49, bx - 0x54);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, m.u8(ebp + 0x62) & 3);
  for (const [spr, lim, n] of P) {
    g.setw(0xf3ebf, spr);
    g.setb(0xff342, lim);
    g.setb(0xff32f, 1);
    spawnBurningPieces(g, n); // FUN_0006aa75
  }
}

// FUN_00084827: the death without remains ([0x13c941], [0xff334]), then a body part (debris
// particle with sprite 0x76f, frames 7, colour slot +0x62 & 3; its landing 0x6a8dd) at the
// unit; [0xf4154] = the EBP after the spawn (the part, or the unit when none was free)
function killed84827(g, ebp) {
  const m = g.m;
  g.setb(0x13c941, 1);
  g.setb(0xff334, 1);
  unitDies(g, ebp); // FUN_000604cc
  g.setb(0xff334, 0);
  g.setb(0x13c941, 0);
  g.setw(0xf3d47, m.u16(ebp + 0x2c) - 0x98);
  g.setw(0xf3d49, m.u16(ebp + 0x2e) - 0x54);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, m.u8(ebp + 0x62) & 3);
  g.setw(0xf3ebf, 0x76f);
  g.setb(0xff342, 7);
  const part = spawnDebris(g, 1); // FUN_0006a7f5 (EBP = the new particle)
  g.setd(0xf4154, part === null ? ebp : part);
}

// FUN_000845fe (EBP = a destroyed vehicle): the explosion sound (sample 6 near the view,
// once per pass [0x107dc8], not with [0x1c543e]), sparks (2 / 4 / 8 / 16 by detail,
// FUN_0006aa11) and, by type, burning pieces (FUN_0006aa75; none for type 0x22)
// blast = FUN_00085115 (a vehicle destroyed by an explosion): the same effects, the type kept in the word 0xf3e93 instead of
// the byte 0x13c965 and no [0x1c543e] test for the sample
export function vehicleDestroyed(g, ebp, blast = false) {
  const m = g.m;
  cover(blast ? 'vehicleBlast' : 'vehicleDestroyed');
  const ax = m.u16(ebp + 0x2c), bx = m.u16(ebp + 0x2e);
  if (blast) g.setw(0xf3e93, m.u8(ebp + 0x30));
  if (nearView(g, ax, bx) && g.b(0x107dc8) === 0 && (blast || g.b(0x1c543e) === 0)) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 6));
    panToScreenX(g, g.b(0x134471));
    g.setb(0x107dc8, 1);
  }
  g.setw(0xf3d47, ax - 0x98);
  g.setw(0xf3d49, bx - 0x54);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  if (!blast) g.setb(0x13c965, m.u8(ebp + 0x30));
  g.setb(0xff32e, m.u8(ebp + 0x62) & 3);
  g.setw(0xf3ebf, 0x22d);
  g.setb(0xff342, 5);
  const d = g.b(0xff36d);
  spawnSparks(g, d === 0 ? 2 : d === 1 ? 4 : d === 2 ? 8 : 0x10);
  g.setw(0xf3ebf, 0x616);
  g.setb(0xff342, 7);
  const t = blast ? g.b(0xf3e93) : g.b(0x13c965);
  const pieces = { 0x1e: [0x166b, 7], 0x20: [0x162f, 7], 0x24: [0x16ba, 7], 0x26: [null, 7], 0x18: [0x74d, 7], 0x19: [0x14d9, 7], 6: [null, null] };
  if (!(t in pieces)) return; // 0x22, 0x16, 5, 0x15, 0x17 and others: none
  const [spr, lim] = pieces[t];
  if (spr !== null) g.setw(0xf3ebf, spr);
  if (lim !== null) g.setb(0xff342, lim);
  g.setb(0xff32f, 1);
  spawnBurningPieces(g, 1); // FUN_0006aa75
}

// FUN_00061818, state 0x44 (a soldier going down, two passes per frame: [0xfe91b] = 0
// passes): at frame 8 (jungle planet 4: 10) sample 0x67 near the view; at frame 0xe (jungle:
// 0x11) the death FUN_00060a52 with [0xff334] = 1 (no remains)
export function stateGoingDown(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91b) !== 0) return;
  const f = (m.u8(ebp + 0x32) + 1) & 0xff;
  m.w8(ebp + 0x32, f);
  const jungle = m.u8(S(0xd2402) + ((0xf0 * g.b(0xf3d63)) & 0xffff)) === 4;
  if (f === (jungle ? 0xa : 8) && nearView(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 0x67));
  }
  if (f === (jungle ? 0x11 : 0xe)) {
    g.setb(0xff334, 1);
    unitDies(g, ebp);
    g.setb(0xff334, 0);
  }
}

// FUN_000604cc -> FUN_00060a52 (EDI = EBP = the unit): the unit dies
// `ebp` = the unit the caller's EBP names: the victim itself for FUN_000604cc (MOV EDI,EBP), the attacker for a
// melee hit (state 3, FUN_00060835 calls FUN_00060a52 with EDI = the victim); FUN_00060a52 reads the +0x87 / +0x36 job
// of EBP (0x60a75), the object word +0x28 / +0x6f / +0x87 of EBP for a victim of type 0x24 (0x60a97) and EBP's position
// and stat record for a gun victim (0x60afe)
export function unitDies(g, edi, ebp = edi) {
  const m = g.m;
  if (!(m.u8(edi + 0x31) & 4)) return;
  leaveSlot(g, edi); // FUN_000612c6
  const t = m.u8(edi + 0x30);
  if (t === 0x20 || t === 0x3b) {
    // 0x60a6f FUN_00060c14: the crew inside (the group's member slots +0x14..) become corpses (FUN_000611fc)
    cover('crewCorpses');
    const grp = S(0x1857a4) + ((0x48 * m.u8(edi + 0x5d)) & 0xffff);
    for (let i = 0; i < 0x14; i++) {
      const slot = m.u8(grp + 0x14 + i);
      if (slot === 0xff) continue;
      const member = S(0x162e54) + ((0xb8 * slot) & 0xffff);
      if (!(m.u8(member + 0x31) & 4)) continue;
      corpse(g, member);
    }
  }
  if (m.u8(ebp + 0x87) & 0x10) {
    const esi = S(0x1b188c) + 0x28 * m.u8(ebp + 0x36);
    if (m.u8(esi + 0x12) !== 0) m.w8(esi + 0x22, 0xff);
  }
  if (t === 0x24 && m.u32(ebp + 0x28) !== 0x2084) {
    // 0x60a9d: the object record the unit works on ([+0x28]) is released: with +0x87 bit 6 its +0xf bit 3 (and +0x19, +0x11) cleared, else
    // its +6 bit 3 and +0x37; a unit with +0x6f bit 4 also clears +0xf bit 2 / +6 bit 2
    cover('unit24dies');
    const o = m.u32(ebp + 0x28);
    const bit6 = (m.u8(ebp + 0x87) & 0x40) !== 0;
    if (bit6) {
      m.w8(o + 0xf, m.u8(o + 0xf) & 0xf7);
      m.w8(o + 0x19, 0);
      m.w8(o + 0x11, 0);
    } else {
      m.w8(o + 6, m.u8(o + 6) & 0xf7);
      m.w8(o + 0x37, 0);
    }
    if (m.u8(ebp + 0x6f) & 0x10) {
      if (bit6) m.w8(o + 0xf, m.u8(o + 0xf) & 0xfb);
      else m.w8(o + 6, m.u8(o + 6) & 0xfb);
    }
  }
  if (m.u8(edi + 0x79) === 2 && inFortArea(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e))) {
    m.w16(m.u32(ebp + 8) + 8, 0xffff); // a gun victim, EBP inside a fort area: EBP's stat record +8 = -1
  }
  if (!wreck(g, edi)) return; // FUN_00060c5b
  corpse(g, edi); // FUN_000611fc
  releaseSpot(g, edi); // FUN_00057224 with EBP = EDI
  g.setb(0x1d5bb4, 1);
  leaveGroup(g, edi); // FUN_00075d85
  g.setb(0x1d5bb4, 0);
  dropChains(g, edi); // FUN_0007a326
}

// FUN_00060b52: CF = (AX, BX) inside a fort area (FUN_00028ffd: corner x .. x + 0xa0, y - 0x10 ..
// y + 0xb8; forts 2 and 1, in multiplayer also 3 / 4 with enough players)
function inFortArea(g, ax, bx) {
  const forts = [0xf3d1b, 0xf3d1f];
  if (g.b(0xfe91e) !== 0 && g.sw(0xf3d7f) > 2) forts.push(0xf3d23);
  if (g.b(0xfe91e) !== 0 && g.sw(0xf3d7f) > 3) forts.push(0xf3d27);
  for (const f of forts) {
    const x0 = g.w(f), y0 = (g.w(f + 2) - 0x10) & 0xffff;
    if (ax >= x0 && ax <= x0 + 0xa0 && bx >= y0 && bx <= y0 + 0xc8) return true;
  }
  return false;
}

// FUN_00060c5b: the wreck of a vehicle or building unit; soldiers (+0x30 = 4) only get +0x30 =
// 0xff. A destroyed vehicle (stat record health < 0) of type 0x22 burns (FUN_000849d5) and
// becomes a wreck object (FUN_00060901) carrying its record's values; the record is freed
// (FUN_000786ab places the wreck). Returns false after a gate.
// The ESI the original returns: the dummy remains record 0x1a4208 it starts with, the new object after a success (FUN_00063df6 /
// FUN_00076cca read it)
let wreckEsi = 0;
export function wreckUnit(g, edi) {
  wreckEsi = S(0x1a4208);
  const ok = wreck(g, edi);
  return { ok, esi: wreckEsi };
}
const WRECK_SUB4 = new Set([6, 0x19, 0x1e, 0x18, 0x22, 0x24, 0x26, 5, 0x15, 0x16, 0x17]);
function wreck(g, edi) {
  const m = g.m;
  g.setb(0x1396bc, 0);
  let cl = m.u8(edi + 0x30);
  if (cl === 0xff) return true;
  if (cl === 4) { m.w8(edi + 0x30, 0xff); return true; }
  let ax = m.u16(edi + 0x2c), bx = m.u16(edi + 0x2e);
  if (cl !== 0x20) {
    ax = (ax + m.u16(S(0x13b8a0) + cl * 4)) & 0xffff;
    bx = (bx + m.u16(S(0x13b8a2) + cl * 4)) & 0xffff;
  }
  if (WRECK_SUB4.has(cl) || cl === 0x20) {
    if (cl !== 0x20) ax = (ax - 4) & 0xffff;
    const k = m.u8(edi + 0x79);
    if (!(g.b(0x138d9c) !== 0 && (k === 1 || k === 2)) && g.b(0xff334) !== 0) return true; // 0x61176
    if (g.b(0x10d44c) === 0 && !(m.u16(m.u32(edi + 8) + 8) & 0x8000)) {
      // 0x60d23: a unit that was not destroyed (the stat record's health word not negative): its own
      // kind of remains object, after FUN_000848a0 (unitDies with [0xff334] = 1, the debris of sprite
      // 0x76f) unless [0x13c941]; the three words 0xf4138..0xf4144 are kept around it. Guns keep their
      // type and leave no wreck placement ([0x1396bc] = 1, FUN_000611ae).
      const NEW = new Map([[6, 8], [0x1e, 0x1d], [0x19, 0x1a], [0x18, 0x18], [0x22, 0x21], [0x26, 0x25], [0x20, 0x1f], [0x24, 0x23]]);
      if (NEW.has(cl) || [5, 0x15, 0x16, 0x17].includes(cl)) {
        const saved = [0xf4138, 0xf413c, 0xf4140, 0xf4144].map((a) => g.d(a));
        if (g.b(0x13c941) === 0) undamagedPieces(g, edi); // FUN_000848a0
        [0xf4138, 0xf413c, 0xf4140, 0xf4144].forEach((a, i) => g.setd(a, saved[i]));
        if (NEW.has(cl)) cl = NEW.get(cl);
        else g.setb(0x1396bc, 1);
        return finishWreck(g, edi, cl, ax, bx);
      }
    }
  }
  // 0x6100e
  if (cl === 5) cl = 0x41;
  if (cl === 0x15) cl = 0x3f;
  if (cl === 0x16) cl = 0x40;
  if (cl === 0x17) cl = 0x42;
  if (cl === 0x22) burningWreck(g, edi, ax, bx); // FUN_000849d5
  if (cl === 0x18) cl = 0x1b;
  return finishWreck(g, edi, cl, ax, bx);
}

// FUN_000848a0: an undamaged unit's remains: FUN_000604cc with [0xff334] = 1, then one debris piece
function undamagedPieces(g, ebp) {
  const m = g.m;
  g.setb(0xff334, 1);
  unitDies(g, ebp);
  g.setb(0xff334, 0);
  g.setw(0xf3d47, m.u16(ebp + 0x2c) - 0x98);
  g.setw(0xf3d49, m.u16(ebp + 0x2e) - 0x54);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, m.u8(ebp + 0x62) & 3);
  g.setw(0xf3ebf, 0x76f);
  g.setb(0xff342, 7);
  spawnDebris(g, 1); // FUN_0006a7f5
  g.setd(0xf4154, ebp);
}

// 0x6103b: the remains object of type `cl`
function finishWreck(g, edi, cl, ax, bx) {
  const m = g.m;
  const esi = remainsObject(g, edi, ax, bx, cl); // FUN_00060901
  if (esi === null) { m.w8(edi + 0x30, 0xff); return true; }
  wreckEsi = esi;
  // 0x6104d: the object takes the stat record's values
  const rec = m.u32(edi + 8);
  g.setd(0x1c51b4, rec);
  m.w32(edi + 8, 0xffffffff);
  m.w8(esi + 0xe, m.u8(rec + 5));
  m.w8(esi + 0x11, cl === 0x1f ? 0 : m.u8(rec + 6));
  m.w8(esi + 0x10, m.u8(rec + 7));
  m.w8(esi + 0x18, m.u8(rec + 0x20));
  m.w8(esi + 0x19, m.u8(rec + 0x21));
  m.w8(esi + 0x1e, m.u8(rec + 0x26));
  m.w8(esi + 0x1d, m.u8(rec + 0x25));
  m.w8(esi + 0x1b, m.u8(rec + 0x23));
  m.w8(esi + 0x1c, m.u8(rec + 0x24));
  g.setd(0x139390, esi);
  m.w8(esi + 0x27, Math.floor(m.u16(rec + 0xa) / 0x19) & 0xff);
  let al = Math.floor(m.u16(rec + 8) / 0x19) & 0xff;
  if (al === 0) al = 1;
  m.w8(esi + 0xf, al);
  m.w16(rec, 0xffff);
  m.w8(esi + 0x12, 0);
  m.w8(esi + 0x21, 0);
  m.w8(esi + 0x22, 0);
  m.w8(esi + 0x13, 0xf);
  m.w8(esi + 0xd, (m.u8(esi + 0xd) | 0x40) & 0xfe);
  if (g.b(0x1396bc) === 0) {
    if ([6, 0x19, 0x1e, 0x22, 0x26, 0x20, 0x24, 0x1b].includes(cl)) {
      m.w8(esi + 0x13, 0);
      m.w16(esi + 0x23, 0x120);
      m.w8(esi + 0x25, rand(g, 0x61162) & 3);
      if (!placeWreck(g, esi, edi)) return false; // FUN_000786ab
    } else if ([0x41, 0x3f, 0x40, 0x42].includes(cl)) {
      m.w8(esi + 0x13, 0);
      m.w16(esi + 0x23, 0x120);
      m.w8(esi + 0x25, rand(g, 0x611a4) & 3);
    }
  }
  m.w8(edi + 0x30, 0xff);
  return true;
}

// FUN_000849d5: one burning piece (sprite 0x3a, frames 7) at (ax, bx) of a type 0x22 wreck
function burningWreck(g, ebp, ax, bx) {
  g.setw(0xf3d47, ax - 0x98);
  g.setw(0xf3d49, bx - 0x54);
  g.setb(0xff32f, 0);
  g.setb(0xff32d, 0xc);
  g.setb(0xff32e, g.m.u8(ebp + 0x62) & 3);
  g.setw(0xf3ebf, 0x3a);
  g.setb(0xff342, 7);
  g.setb(0xff32f, 1);
  spawnBurningPieces(g, 1); // FUN_0006aa75
}

// FUN_00060901: a remains object of type CL at (ax, bx) (object records 0x1b188c, 200 x 0x28;
// type record 0xd5974 + 0x19 * CL; +0xc sector, +0xd team << 1 | 0x30). Types other than
// 5 / 0x15..0x17 first need free ground (FUN_0006096f: the 2x2 cells of (ax + 7, bx + 7) &
// ~0xf without a flag in 0x10ceae; else sparks FUN_0004950d and none)
function remainsObject(g, unit, ax, bx, cl) {
  const m = g.m;
  if (![5, 0x15, 0x16, 0x17].includes(cl)) {
    const x = (ax + 7) & 0xfff0, y = (bx + 7) & 0xfff0;
    const c = S(0xf6910) + (x >>> 4) + (y & 0xfff0) * 8 + 0x4000;
    const flagged = [0, 1, 0x80, 0x81].some((o) => m.u8(S(0x10ceae) + (m.u8(c + o) & 0x7f)) !== 0);
    if (flagged) {
      g.setw(0xf3d47, x - 0x9a);
      g.setw(0xf3d49, y - 0x50);
      g.setb(0xff32f, 0);
      g.setb(0xff32d, 0xc);
      g.setb(0xff32e, m.u8(unit + 0x62) & 3);
      g.setw(0xf3ebf, 0x22d);
      g.setb(0xff342, 5);
      spawnSparks(g, 0x40); // FUN_0004950d
      return null;
    }
    ax = x; // FUN_0006096f leaves AX / BX snapped (ADD 7, AND 0xfff0): the object takes those
    bx = y;
  }
  // FUN_00049af3: the first free object record (+0 word negative)
  let esi = S(0x1b188c);
  let n = 0xc8;
  for (; n > 0; n--, esi += 0x28) if (m.u16(esi) & 0x8000) break;
  if (n === 0) return null;
  m.w16(esi + 0x23, 0);
  m.w32(esi + 8, 0xffffffff);
  m.w16(esi, ax);
  m.w16(esi + 2, bx);
  m.w8(esi + 0x12, 0);
  m.w32(esi + 4, S(0xd5974) + ((0x19 * cl) & 0xffff));
  m.w8(esi + 0xc, (((ax & 0xffff) >> 7) + ((((bx & 0xffff) >> 7) << 4) & 0xffff)) & 0xff);
  m.w8(esi + 0xd, (((m.u8(unit + 0x62) & 3) << 1) | 0x30) & 0xff);
  return esi;
}

// FUN_000786ab (ESI = the wreck object, EDI = the unit): on free ground (no 0x10cb00 flag in
// the 2x2 cells), no other unit under it and outside every region box (FUN_00078891) the wreck
// keeps the cells (+0x14..+0x17 = their bytes, or the stat record's saved cells) and they
// become class 0x1c; else not translated
function placeWreck(g, esi, edi) {
  const m = g.m;
  g.setd(0xf40c0, edi);
  const ax = (m.u16(esi) + 7) & 0xfff0, bx = (m.u16(esi + 2) + 7) & 0xfff0;
  const c = S(0xf6910) + (ax >>> 4) + (bx & 0xfff0) * 8 + 0x4000;
  // EBP of the original at the blocked exit 0x7882e: the dying unit (EDI) for a flagged cell, the unit in
  // the way for the loop, the end of the unit table (0x16dad4) after it
  let blocked = [0, 1, 0x80, 0x81].some((o) => m.u8(S(0x10cb00) + (m.u8(c + o) & 0x7f)) !== 0);
  let ebpAt = edi;
  for (let n = 0, u = UNITS; !blocked && n < 0xf0; n++, u += 0xb8) {
    if (!(m.u8(u + 0x31) & 4) || m.u8(u + 0x35) === 0x12 || u === edi) continue;
    const dx = ((m.u8(S(0x1394e8) + m.u8(u + 0x30)) << 3) + 0x10) & 0xff;
    const s16 = (v) => (v << 16) >> 16;
    if (s16(ax) > s16(m.u16(u + 0x2c) + dx)) continue;
    if (s16(bx) > s16(m.u16(u + 0x2e) + dx)) continue;
    if (s16(ax + 0x10) < m.s16(u + 0x2c)) continue;
    if (s16(bx + 0x10) < m.s16(u + 0x2e)) continue;
    blocked = true;
    ebpAt = u;
  }
  if (!blocked) {
    // FUN_00078891: inside a region box (records [0xf40a8], 0x60 x 0x88, cell word +8)
    let r = g.d(0xf40a8);
    for (let n = 0; n < 0x60; n++, r += 0x88) {
      const w = m.u16(r + 8);
      const ex = ((w & 0x7f) << 4) + 8, ey = ((w >> 7) << 4) + 8;
      if (ax > ex || bx > ey || ax < ex - 0x20 || bx < ey - 0x20) continue;
      blocked = true;
      ebpAt = UNITS + 0xf0 * 0xb8;
      break;
    }
  }
  if (blocked) {
    // 0x7882e: the wreck stays where it is (snapped); the four corners 12 pixels around it get an
    // object hit of 0x7f (FUN_000838df with [0x13b65a] = 1: no cells restored)
    m.w16(esi, ax);
    m.w16(esi + 2, bx);
    const y = (bx - 8) & 0xffff;
    g.setb(0x13b65a, 1);
    for (const [px, py] of [[-0xc, -0xc], [0xc, -0xc], [0xc, 0xc], [-0xc, 0xc]]) objectDamage(g, ax + px, y + py, 0x7f, ebpAt);
    g.setb(0x13b65a, 0);
    return true;
  }
  m.w16(esi, ax);
  m.w16(esi + 2, bx);
  let rec = m.u32(g.d(0xf40c0) + 8);
  if (rec === 0xffffffff) rec = g.d(0x1c51b4);
  if (rec === 0xffffffff) g.setb(0x1c51b8, 1);
  if (rec !== 0xffffffff && (m.u8(rec + 0x17) & 4)) m.w32(esi + 0x14, m.u32(rec + 0x1c));
  else for (const [k, o] of [[0, 0], [1, 1], [2, 0x80], [3, 0x81]]) m.w8(esi + 0x14 + k, m.u8(c + o));
  for (const o of [0, 1, 0x80, 0x81]) m.w8(c + o, (m.u8(c + o) & 0x80) | 0x1c);
  return true;
}

// FUN_000611fc: +0xaf = 0xff; an active unit leaves the team count (FUN_00078d61) and becomes
// inactive; without [0xff334] a corpse record goes into the first free one of the 15 at
// 0xf4740 (FUN_000612ea): sprite pair from 0x1394a4 + (rand & 0xf) * 4 (index 0x10 with
// [0x1396ab]), team of +0x62 in the high byte of the second word, position
function corpse(g, edi) {
  const m = g.m;
  m.w8(edi + 0xaf, 0xff);
  if (!(m.u8(edi + 0x31) & 4)) return;
  const ebx = m.u32(edi + 8);
  if (ebx !== 0xffffffff) {
    releaseSpot(g, edi); // FUN_00057224 (EBP = the unit)
    m.w16(ebx, 0xffff); // the stat record is freed
  }
  // FUN_00078d61: team counter 0xfe920 + team - 1 (0xff -> 0)
  const c = S(0xfe920) + (m.u8(edi + 0x31) & 3);
  let n = (m.u8(c) - 1) & 0xff;
  if (n === 0xff) n = 0;
  m.w8(c, n);
  m.w8(edi + 0x31, m.u8(edi + 0x31) & 0xfb);
  const bl = m.u8(edi + 0x62);
  if (g.b(0xff334) !== 0) return;
  let rec = S(0xf4740);
  let k = 0xf;
  for (; k > 0; k--, rec += 8) if (m.u16(rec) === 0xffff) break;
  if (k === 0) return;
  const i = g.b(0x1396ab) !== 0 ? 0x10 : rand(g, 0x61257) & 0xf;
  const src = S(0x1394a4) + i * 4;
  m.w16(rec, m.u16(src));
  m.w16(rec + 2, m.u16(src + 2) | ((bl & 3) << 8));
  m.w16(rec + 4, m.u16(edi + 0x2c));
  m.w16(rec + 6, m.u16(edi + 0x2e));
}

export { UNITS };
