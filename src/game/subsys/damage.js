// Units taking damage and dying: a bullet hitting a soldier (0x5a3f4.. in FUN_0005a35a), the
// damage routine FUN_00085344, the group alarm FUN_00074250, the death of a unit
// FUN_000604cc / FUN_00060a52 (wreck or corpse FUN_00060c5b / FUN_000611fc, group exit).
// Static addresses in comments; untranslated branches stop with g.unsupported.
import { S } from '../memory.js';
import { rand } from '../core.js';
import { CODE_CALLBACKS } from './fxcommon.js';
import { spawnParticles, spawnDebris } from './particles.js';
import { playSample, panToScreenX, nearView } from './sound.js';
import { dropChains, leaveSlot, releaseSpot } from './movement.js';
import { leaveGroup } from './board.js';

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
          g.unsupported(0x5a4a3, 'unit destroyed by a bullet (FUN_0008479d)');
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
  if (k !== 0 && k !== 3 && k !== 0xf && k !== 0x10) {
    g.unsupported(0x5a602, 'destroyed vehicle (FUN_000845fe)');
    return true;
  }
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
      g.unsupported(0x8536d, 'damage with [0x13c96b] (blast flag)');
      return false;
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
    if (q > 0xff) g.unsupported(0x8546c, 'DIV CL overflow in FUN_000853f5');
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
  if (m.u8(ebp + 0x79) === 1 && g.b(0x138d9c) === 0) {
    g.unsupported(0x847b0, 'vehicle destroyed (FUN_0008479d by type)');
    return;
  }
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
  spawnDebris(g, 1); // FUN_0006a7f5
  g.setd(0xf4154, ebp);
}

// FUN_000604cc -> FUN_00060a52 (EDI = EBP = the unit): the unit dies
export function unitDies(g, edi) {
  const m = g.m;
  if (!(m.u8(edi + 0x31) & 4)) return;
  leaveSlot(g, edi); // FUN_000612c6
  const t = m.u8(edi + 0x30);
  if (t === 0x20 || t === 0x3b) { g.unsupported(0x60a6f, 'death of a type 0x20 / 0x3b unit (FUN_00060c14)'); return; }
  if (m.u8(edi + 0x87) & 0x10) {
    const esi = S(0x1b188c) + 0x28 * m.u8(edi + 0x36);
    if (m.u8(esi + 0x12) !== 0) m.w8(esi + 0x22, 0xff);
  }
  if (t === 0x24) { g.unsupported(0x60a9d, 'death of a type 0x24 unit'); return; }
  if (m.u8(edi + 0x79) === 2) { g.unsupported(0x60b04, 'death of a gun (FUN_00060b52)'); return; }
  wreck(g, edi); // FUN_00060c5b
  corpse(g, edi); // FUN_000611fc
  releaseSpot(g, edi); // FUN_00057224 with EBP = EDI
  g.setb(0x1d5bb4, 1);
  leaveGroup(g, edi); // FUN_00075d85
  g.setb(0x1d5bb4, 0);
  dropChains(g, edi); // FUN_0007a326
}

// FUN_00060c5b: the wreck of a vehicle or building unit (ESI = 0x1a4208); soldiers (+0x30 =
// 4) only get +0x30 = 0xff
function wreck(g, edi) {
  g.setb(0x1396bc, 0);
  const cl = g.m.u8(edi + 0x30);
  if (cl === 0xff) return;
  if (cl !== 4) { g.unsupported(0x60c7f, `wreck of unit type 0x${cl.toString(16)}`); return; }
  g.m.w8(edi + 0x30, 0xff);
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
  if (ebx !== 0xffffffff) { g.unsupported(0x61212, 'death of a unit with a stat record (FUN_00057224, record freed)'); return; }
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
