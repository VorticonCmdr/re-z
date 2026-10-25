// Unit helpers shared by spawning and the per-pass simulation.
import { S } from './memory.js';
import { flagCell, pickupCell } from './subsys/flags.js';
import { fortCell } from './subsys/fort.js';
import { unlock, stopUnit, issueCommand } from './subsys/orders.js';
import { dropChains } from './subsys/movement.js';
import { orderAtOwnPlace } from './subsys/walk.js';
import { cpuRecord } from './territory.js';
import { cover } from './cover.js';

const CODE = 0x20f000; // live - static for obj1
// table 0x13b624 (classes 0x64..0x70): the translated handlers
export const TERRAIN_HANDLERS = new Map([[0x78390, flagCell], [0x780d9, pickupCell], [0x781f5, fortCell]]);

const UNIT_END = 0x16dad4; // static address of the spare record after the 240 units

// signed 8-bit IDIV of AX (sign-extended AL, CBW) by `div`: returns [quotient, remainder]
function idiv8(g, al, div) {
  const ax = (al << 24) >> 24;
  const q = Math.trunc(ax / div);
  // never #DE (the IDIVs at 0x77e7b / 0x77e81): the divisor is the constant 10 and the dividend a sign-extended byte, |q| <= 12
  if (q < -128 || q > 127) return g.unreachableDivide(0x77e7b, '|AL| / 10 <= 12');
  return [q & 0xff, (ax - q * div) & 0xff];
}

// FUN_0007868f: update the unit's map cell pointer and terrain-dependent animation state.
export function updateMapPosition(g, ebp) {
  calcMapPosAndSpeed(g, ebp);
  const m = g.m;
  const cell = m.u32(ebp + 0x10);
  let al = m.u8((m.u32(ebp + 0x18) + (m.u8(cell) & 0x7f)) >>> 0);
  if (al & 0x80) al = 0;
  m.w8(ebp + 0x61, al);
}

// FUN_00077c48 calc_map_pos_and_speed (paths used so far; others stop in strict mode)
export function calcMapPosAndSpeed(g, ebp) {
  const m = g.m;
  if (m.u16(ebp + 0x2c) === 0x2710) return;
  m.w32(S(0x67193), S(0x77c59)); // debug "current routine" marker (in the code object)
  m.w8(ebp + 0x67, m.u8(ebp + 0x67) | 4);
  const x = (m.u16(ebp + 0x2c) + 8) >>> 4;
  const yrow = (m.u16(ebp + 0x2e) + 8) & 0xfff0;
  const cell = S(0xfa910) + x + yrow * 8; // map plane 1 (0xf68f0 + 0x20 + 0x4000)
  m.w32(ebp + 0x10, cell);
  let eax = m.u8(cell) & 0x7f;
  if (eax === 0x17 && m.u8(ebp + 0x5c) !== 0) m.w8(g.d(0xf3f84) + 8, 0xff);
  if (m.u8(ebp + 0x30) === 0x24) {
    const r = kind24(g, ebp, eax);
    if (r === null) return;
    eax = r; // EAX as FUN_00077f57's leaving paths leave it
  }
  // 0x77de7
  if (ebp === S(UNIT_END)) return;
  if (m.u8(ebp + 0x79) === 1) {
    // FUN_00077eea: a robot covering a flag cell (any of its 2x2 cells) runs the flag handler
    const c = [0, 1, 0x80, 0x81].some((o) => (m.u8(cell + o) & 0x7f) === 0x23);
    if (c) flagCell(g, ebp);
  }
  let al = g.b(0x1057ea + eax);
  if (al !== 0x6d) m.w16(ebp + 0x8c, 0);
  if (al >= 0x64 && al <= 0x7f) { // JGE on the signed byte: terrain handler table 0x13b624
    m.w32(S(0x67193), S(0x77ebf));
    m.w8(ebp + 0x67, m.u8(ebp + 0x67) & 0xfb);
    const fn = g.d(0x13b624 + (al - 0x64) * 4) - CODE;
    const h = TERRAIN_HANDLERS.get(fn);
    if (!h) {
      g.unsupported(0x77ede, `terrain handler 0x${fn.toString(16)} (table 0x13b624, class 0x${al.toString(16)})`);
      return;
    }
    h(g, ebp, al);
    al = 0; // the handler returns AL = 0 (SUB AL,AL) and continues at 0x77e19
  }
  m.w32(S(0x67193), S(0x77e21));
  let bl;
  if (m.u8(ebp + 0x79) === 1) {
    bl = m.u8(m.u32(ebp + 8) + 7);
    if ((m.u8(ebp + 0x31) & 0x10) || (m.u8(ebp + 0x6f) & 0x20)) al = 0xa;
  } else {
    bl = m.u8(ebp + 6);
    let dl = 0;
    if (m.u8(ebp + 0x5c) !== 0) dl = (m.u8(g.d(0xf3f84) + 9) & 8) ? 1 : 0;
    const dh = (m.u8(ebp + 0x6f) & 0x20) ? 1 : 0;
    if (dl | dh) al = 0xa;
  }
  const [q1] = idiv8(g, al, 10);
  const [q2] = idiv8(g, bl, 10);
  al = (q2 + q1) & 0xff;
  if (m.u8(ebp + 0x5c) !== 0 && m.u8(g.d(0xf3f84) + 0x3d) !== 0) al = (al + 3) & 0xff;
  al = (al + m.u8(ebp + 0x89)) & 0xff;
  if (al & 0x80) al = 0;
  if (al >= 0xd) al = 0xc;
  setSpeedTable(g, ebp, al);
  m.w8(ebp + 0x60, stepAnimFrame(g, ebp));
}

// FUN_0002acb0: the record (12 of 0x1a bytes at 0xff3d4, +0xf bit 1 set) whose box
// (+0, +2, size +4, +6; signed, inclusive) holds (ax, bx), or null (CF clear)
function boxRecordAt(g, ax, bx) {
  const m = g.m;
  const s16 = (v) => (v << 16) >> 16;
  for (let n = 0, esi = S(0xff3d4); n < 0xc; n++, esi += 0x1a) {
    if (m.u16(esi) === 0xffff) continue;
    if (!(m.u8(esi + 0xf) & 2)) continue;
    let dx = m.u16(esi);
    if (s16(ax) < s16(dx)) continue;
    dx = (dx + m.u16(esi + 4)) & 0xffff;
    if (s16(ax) > s16(dx)) continue;
    dx = m.u16(esi + 2);
    if (s16(bx) < s16(dx)) continue;
    dx = (dx + m.u16(esi + 6)) & 0xffff;
    if (s16(bx) > s16(dx)) continue;
    return esi;
  }
  return null;
}

// FUN_00078063 (EBP = the unit, EDI = the record +0x28; box records and objects alike: +0 / +2 position, +4 / +6 size): the point beside
// the record on the side the unit faces (+0x39 & 7 >> 1: 0 below, 1 left, 2 above, 3 right) -> [AX, BX]
function sidePoint(g, ebp, edi) {
  const m = g.m;
  const w = (v) => v & 0xffff;
  const side = (m.u8(ebp + 0x39) & 7) >> 1;
  if (side === 2) return [w(m.u16(ebp + 0x2c) + 8), w(m.u16(edi + 2) - 0x30)];
  if (side === 0) return [w(m.u16(ebp + 0x2c) + 8), w(m.u16(edi + 6) + m.u16(edi + 2) + 0x10)];
  if (side === 3) return [w(m.u16(edi + 4) + m.u16(edi) + 0x30), w(m.u16(ebp + 0x2e) + 8)];
  return [w(m.u16(edi) - 0x30), w(m.u16(ebp + 0x2e) + 8)];
}

// FUN_00077f57's leaving paths 0x77f85 (point beside the record, FUN_00078063) and 0x77ffc (below the unit, +0x28): the unit lets go of its
// path (FUN_0007a326), stands (FUN_000775fd), its group stands at its own place (FUN_00057379) and a computer-player leader (+0x6f bit 4)
// gets its CPU record's +0x11 = 0xff (FUN_0009a641; -1 on failure: the write lands at linear 0x10); then command 1 (move) to the point
// (FUN_00046a75, [0xf4048] = the unit, [0xf3e13] = 0), the record word +0x28 = 0x2084, +0x83 = +0x96 = 0. Returns the EAX the caller goes on with
// (the command's last AX load: [0xf3e13]; a team-1 unit's command goes to the CPU queue FUN_000965f4: EAX = 0x7f - [0x1f94b0]), or null after a gate
function kind24Leave(g, ebp, edi, site) {
  const m = g.m;
  cover('kind24Leave');
  dropChains(g, ebp);
  stopUnit(g, ebp);
  orderAtOwnPlace(g, ebp, S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff));
  if (m.u8(ebp + 0x6f) & 0x10) {
    const rec = cpuRecord(g, ebp);
    if (rec === 0xffffffff) { g.unsupported(site, 'kind 0x24 leaves its record: FUN_0009a641 failed, the write lands at linear 0x10'); return null; }
    m.w8(rec + 0x11, 0xff);
  }
  const [ax, bx] = site === 0x77f85 ? sidePoint(g, ebp, edi) : [m.u16(ebp + 0x2c), (m.u16(ebp + 0x2e) + 0x28) & 0xffff];
  g.setw(0xf3e0f, ax);
  g.setw(0xf3e11, bx);
  g.setw(0xf3e13, 0);
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 1);
  const before = g.recoveries ? g.recoveries.length : 0;
  g.cmdQueued = undefined;
  issueCommand(g);
  if (g.recoveries && g.recoveries.length !== before) return null; // a gate inside (non-strict)
  m.w32(ebp + 0x28, 0x2084);
  m.w8(ebp + 0x83, 0);
  m.w8(ebp + 0x96, 0);
  if (g.cmdQueued === undefined) return g.w(0xf3e13);
  // a team-1 unit's command was queued (FUN_0009661f): EAX = 0x7f - [0x1f94b0] (a full queue leaves the caller's EAX high word: not modelled)
  if (!g.cmdQueued) { g.unsupported(site, 'kind 0x24 leaves its record: the computer player\'s command queue is full'); return null; }
  return (0x7f - g.b(0x1f94b0)) & 0xff;
}

// 0x77cc6: unit kind 0x24 and the cell class al under it, with its record +0x28 (a box record
// of 0xff3d4 when +0x87 bit 6, then only while the unit stands in that box; else an object):
// the entry class (0x2f / 0x38, [0x13b621]) arms +0x96 = 1 while it is 0xff; the stop class
// (0x32 / 0x3a, [0x13b620]) with +0x83 = 0xff and +0x96 set ends the trip (FUN_00077f57: CF
// paths gated) and sets the record's bit 3 (+0xf or +6), +0xab, +0x83 = 0 and the stop place
// +0x8e / +0x90; with +0x83 = 0xb and +0x96 = 0xfe it sets +0x83 bit 6. Returns false after a
// gate (EAX is not known there); otherwise the EAX the caller goes on with (the class, or the leaving path's).
function kind24(g, ebp, al) {
  const m = g.m;
  const box = (m.u8(ebp + 0x87) & 0x40) !== 0;
  if (box) {
    const esi = boxRecordAt(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    if (esi === null || esi !== m.u32(ebp + 0x28)) return al;
  }
  g.setb(0x13b621, box ? 0x2f : 0x38);
  g.setb(0x13b620, box ? 0x32 : 0x3a);
  if (al === g.b(0x13b621) && m.u8(ebp + 0x96) === 0xff) {
    m.w8(ebp + 0x96, 1);
    return al;
  }
  if (m.u8(ebp + 0x83) === 0xff) {
    if (m.u8(ebp + 0x96) === 0) return al;
    if (al !== g.b(0x13b620)) return al;
    // FUN_00077f57
    const edi = m.u32(ebp + 0x28);
    let leave;
    if (box) leave = !(m.u8(edi + 0xf) & 2) || (m.u8(edi + 0xf) & 8) ? 0x77f85 : 0;
    else if (m.u16(edi + 0x1c) !== 0) leave = 0x77f85;
    else leave = (m.u8(edi + 6) & 8) ? 0x77ffc : 0;
    if (leave) {
      // 0x77d5e: CF (the unit left): +0x83 = 0xff, +0x96 = 0 again; EAX as the command left it
      const eax = kind24Leave(g, ebp, edi, leave);
      if (eax === null) return null;
      m.w8(ebp + 0x83, 0xff);
      m.w8(ebp + 0x96, 0);
      return eax;
    }
    // FUN_00077f20
    cover('kind24Stop');
    if (g.w(0xf3ce1) !== 0 && S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff) === ebp) {
      cover('kind24Unlock');
      unlock(g); // 0x77f47: FUN_00067945
      g.setw(0xf3deb, 0);
    }
    m.w8(ebp + 0xab, (m.u8(ebp + 0x39) & 7) >> 1);
    m.w8(ebp + 0x83, 0);
    const r = m.u32(ebp + 0x28);
    if (box) m.w8(r + 0xf, m.u8(r + 0xf) | 8);
    else m.w8(r + 6, m.u8(r + 6) | 8);
    m.w16(ebp + 0x8e, m.u16(ebp + 0x2c));
    m.w16(ebp + 0x90, m.u16(ebp + 0x2e));
    return al;
  }
  if (al === g.b(0x13b620) && m.u8(ebp + 0x96) === 0xfe && m.u8(ebp + 0x83) === 0xb) {
    m.w8(ebp + 0x83, m.u8(ebp + 0x83) | 0x40);
  }
  return al;
}

// FUN_0007a4c6 (with EBX != 0, the only form reached from FUN_00077c48)
function setSpeedTable(g, ebp, al) {
  const m = g.m;
  // 0x7a4cb: AL > 12 (signed) is a deliberate DIV BX with BX = 0 (#DE at 0x7a4d3); never: the only caller (0x77ea9) clamps AL to 0..0xc (0x77ea3 .. 0x77ea7)
  if (al > 0xc) return g.unreachableDivide(0x7a4d3, 'the only caller clamps the speed index to 0..0xc'); // proof [static: xref of FUN_0007a4c6]
  if (m.u8(ebp + 0x88) === al) return;
  m.w8(ebp + 0x88, al);
  const p = g.d(0x107e5c + al * 4);
  m.w32(ebp + 0x20, p);
  m.w32(ebp + 0xa6, p);
  m.w32(ebp + 0xb2, p);
}

// FUN_0007a510: advance the unit's animation list; returns AL (low byte of the entry)
function stepAnimFrame(g, ebp) {
  const m = g.m;
  const eax = m.u32(ebp + 0x20);
  if (eax === m.u32(ebp + 0xa6)) {
    const next = m.u32(eax + 4);
    const v = m.u32(eax);
    if (next !== 0) {
      m.w32(ebp + 0x20, next);
      m.w32(ebp + 0xa6, next);
      m.w32(ebp + 0xb2, next);
      return v & 0xff;
    }
  }
  // 0x7a539: [0x6592c] = 0x7a510, ECX = [EBP + 0xb2], JMP 0x64597: the fatal error "Robot speed PTR wrong again" (code 0x14): the unit's animation pointers are not a valid chain
  // (a corrupted saved game; [static], the registers beyond EBP / ECX are not tracked)
  return g.crash({ entry: 0x64597, eipWord: S(0x7a510), where: 'unit animation pointer check (JMP 0x64597 at 0x7a549)',
    regs: { eax: null, ebx: null, ecx: m.u32(ebp + 0xb2), edx: null, esi: null, edi: null, ebp, esp: null } });
  return 0;
}

