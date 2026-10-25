// Territories (CPUPLRnn.DAT sectors at 0x17de88), CPU player setup and the territory-related
// level-start state: ZED.EXE FUN_0009bd3a, FUN_0002b533, FUN_00018e85, FUN_0002b263,
// FUN_00044752, FUN_00044d22 and their callees. CF returns become booleans; 16/8-bit register
// arithmetic is masked as in the original. Paths not taken at level start call g.unsupported.
//
// Stack note: FUN_0009c206 stores its entry ESP at 0x1fb138, so every path to it carries the
// ESP of the original (`sp` = ESP at the function's entry, i.e. after the CALL pushed EIP).
import { S } from './memory.js';
import { cover } from './cover.js';
import { rand } from './core.js';
import { allocTemp, freeTemp } from './files.js';
import { executeCommand } from './subsys/orders.js';
import { groupSum78d2a } from './subsys/control.js';

export const TERR = S(0x17de88); // 64 territory records of 0x1e bytes
export const TERR_END = TERR + 0x40 * 0x1e; // ESI after a failed FUN_0009c1c5 scan
export const UNITS = S(0x162e54);
export const GROUPS = S(0x1857a4); // 0x48-byte group records
export const CPUGRP = S(0x17e734); // 0x16-byte per-group CPU records
const BUILD = S(0x17c0d8); // 0x23 buildings of 0x50 bytes
const OBJS = S(0x1b188c); // 0xc8 map objects of 0x28 bytes
const OBJTYPES = S(0xd5974); // object type records of 0x19 bytes
const PLANE0 = S(0xf6910);
const PLANE1 = S(0xfa910);

const u16 = (v) => v & 0xffff;
const u8 = (v) => v & 0xff;
const s8 = (v) => (v << 24) >> 24;
const s16 = (v) => (v << 16) >> 16;

// FUN_0005f36d: map cell pointer (plane 0) of pixel position AX,BX
const cellPtr = (ax, bx) => PLANE0 + (u16(ax) >>> 4) + ((bx & 0xfff0) << 3);

// FUN_00018d26: plane-1 cell pointer -> pixel position (cell x*16+8, y*16+6)
export function cellToPixel(p) {
  const i = (p - PLANE1) >>> 0;
  return [(((i & 0x7f) << 4) + 8) >>> 0, (((i >>> 7) << 4) + 6) >>> 0];
}

// ---------------------------------------------------------------------------------------
// FUN_0009bd3a: CPU player / territory setup (level_load 0x563e2, level_start 0x14146).
export function cpuPlayersInit(g, sp = g.esp) {
  g.setd(0x1f94ac, 0);
  fn96824(g);
  g.setb(0x143b86, 1);
  g.setw(0xf3d79, g.b(0x17e728));
  g.setw(0xf3d7b, g.b(0x17e729));
  g.setw(0xf3d7d, g.b(0x17e72b));
  g.setw(0xf3d81, g.b(0x17e72a));
  markTerritories(g);
  if (g.b(0xfe91e) !== 0) return;
  fn9bc5c(g);
  g.setb(0x1fb12e, 0);
  fn9bee1(g);
  for (let i = 0; i < 0x40; i++) g.m.w16(TERR + i * 0x1e + 0x16, 0); // FUN_0009becb
  fn9bf23(g);
  fn99bd5(g);
  fn9bdc2(g, sp - 4);
  fn96c38(g);
  fn96d00(g);
}
export const fn9bd3a = cpuPlayersInit;

// FUN_0009bc5c: reload the CPU player's countdown [0x14382c] = (0x7f - [0x1f94b0]) * 2
export function fn9bc5c(g) {
  g.setd(0x14382c, ((0x7f - g.b(0x1f94b0)) & 0xff) << 1);
}

// FUN_00096824: CPU difficulty factor 0x1f94b0 from the territory ownership ratio
export function fn96824(g) {
  if (g.b(0xfe91e) !== 0) return;
  const eax = fn967dc(g);
  let edx = g.b(0x17e608);
  if (eax > 0x28) {
    g.setb(0x1f94b0, edx);
    return; // FUN_0001355c: RET
  }
  edx += edx >>> 1;
  if (edx > 0x7f) edx = 0x7f;
  g.setb(0x1f94b0, edx);
  g.setw(0xf3d57, 1); // FUN_00013552
}

// FUN_000967dc: percentage of owned territories held by owner 1
export function fn967dc(g) {
  const m = g.m;
  let al = 0, bl = 0;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) {
    if (m.s16(esi) <= 0) continue;
    if (m.u8(esi + 8) === 0) bl = u8(bl + 1);
    if (m.u8(esi + 8) === 1) al = u8(al + 1);
  }
  const ebx = bl + al;
  let eax = al * 100;
  if (ebx !== 0) eax = Math.floor(eax / ebx) & 0xffff; // DIV BX (DX = 0)
  return eax & 0xff;
}

// FUN_0009c1c5: territory containing pixel AX,BX; returns the record or TERR_END (CF)
export function findTerritory(g, ax, bx) {
  const m = g.m;
  ax = u16(ax) >>> 4;
  bx = u16(bx) >>> 4;
  for (let esi = TERR; esi < TERR_END; esi += 0x1e) {
    const x0 = m.u16(esi);
    if (x0 === 0xffff) continue;
    if (ax < x0) continue;
    if (ax >= m.s16(esi + 4)) continue;
    if (bx < m.u16(esi + 2)) continue;
    if (bx >= m.s16(esi + 6)) continue;
    return esi;
  }
  return TERR_END;
}

// FUN_0009be03: flag the territories holding the start positions and buildings
function markTerritories(g) {
  const m = g.m;
  for (let edi = TERR, n = 0; n < 0x40; n++, edi += 0x1e) {
    m.w8(edi + 0x18, m.u8(edi + 0x18) & 0xe0);
    m.w8(edi + 0x15, 0xff);
    if (findTerritory(g, g.w(0xf3d1b), g.w(0xf3d1d)) === edi) {
      m.w8(edi + 0x18, m.u8(edi + 0x18) | 1);
      g.setd(0x143850, edi);
    }
    if (findTerritory(g, g.w(0xf3d1f), g.w(0xf3d21)) === edi) {
      m.w8(edi + 0x18, m.u8(edi + 0x18) | 2);
      g.setd(0x143854, edi);
    }
    if (findTerritory(g, g.w(0xf3d23), g.w(0xf3d25)) === edi) {
      m.w8(edi + 0x18, m.u8(edi + 0x18) | 4);
      g.setd(0x143854, edi); // sic: same pointer as player 2
    }
    if (findTerritory(g, g.w(0xf3d27), g.w(0xf3d29)) === edi) {
      m.w8(edi + 0x18, m.u8(edi + 0x18) | 8);
      g.setd(0x143854, edi);
    }
    if (fn9bfd5(g, edi)) m.w8(edi + 0x18, m.u8(edi + 0x18) | 0x10);
  }
}

const FLAG_TYPES = [0xc8, 0x271, 0x2d5, 0x307, 0x20d, 0x226, 0x23f, 0x258, 0x339, 0x36b, 0x39d, 0x7d];

// FUN_0009bfd5: does territory `esi` contain a building or a flag-type object? (CF)
export function fn9bfd5(g, esi) {
  const m = g.m;
  let ebp = BUILD;
  g.setb(0x1fb7d4, 0);
  for (let cl = 0x23, dh = 0; cl > 0; cl--, dh++, ebp += 0x50) {
    if (m.u8(ebp + 4) === 0xff || m.u16(ebp + 0x1c) === 0 || m.u8(ebp + 5) === 1) continue;
    if (findTerritory(g, m.u16(ebp), m.u16(ebp + 2)) === esi) {
      g.setb(0x1fb7d4, g.b(0x1fb7d4) | 1);
      g.setb(0x1fb7d5, dh);
      g.setd(0x1fb13c, ebp);
      break;
    }
  }
  ebp = OBJS;
  for (let cl = 0xc8, dh = 0; cl > 0; cl--, dh = u8(dh + 1), ebp += 0x28) {
    const ax = m.u16(ebp);
    if (s16(ax) <= 0) continue;
    let ebx = m.u32(ebp + 4);
    if (ebx === 0) continue;
    ebx = (ebx - OBJTYPES) >>> 0;
    if (!FLAG_TYPES.includes(ebx)) continue;
    if (findTerritory(g, ax, m.u16(ebp + 2)) === esi) {
      g.setb(0x1fb7d4, g.b(0x1fb7d4) | 2);
      g.setb(0x1fb7d5, dh);
      g.setd(0x1fb13c, ebp);
      break;
    }
  }
  return g.b(0x1fb7d4) !== 0;
}

// FUN_0009bee1: per-flag byte list 0xfea03 from the 26 records at 0x17e61a
function fn9bee1(g) {
  const m = g.m;
  m.fill(S(0xfea03), 0x78, 0xff);
  let esi = S(0x17e61a), edi = S(0xfea03);
  for (let n = 0; n < 0x1a; n++, esi += 0xa) m.w8(edi++, m.u8(esi + 1) & 1 ? m.u8(esi) : 0xff);
  g.setd(0xf3f6c, UNITS);
  g.setd(0xf3f70, 0xf0);
}

// FUN_0009a681: group of CPU record `rec`: its leader unit if that belongs to team 1, else null
export function groupLeader(g, rec) {
  const m = g.m;
  const ax = (rec - CPUGRP) & 0xffff;
  const q = Math.floor(ax / 0x16);
  if (q > 0xff) return g.divideError(0x9a689, 'FUN_0009a681: CPU record index');
  const ebx = GROUPS + q * 0x48;
  const leader = m.u8(ebx + 0x13);
  if (leader === 0xff) return null;
  const u = UNITS + 0xb8 * leader;
  return (m.u8(u + 0x31) & 3) === 1 ? u : null;
}

// FUN_0009bf23: activate the CPU records of team-1 groups; give flag groups their orders
function fn9bf23(g) {
  const m = g.m;
  let edi = S(0x17e61a) - 0xa;
  let ch = 0;
  for (let cl = 0xf0, esi = CPUGRP; cl > 0; cl--, esi += 0x16) {
    if (!groupLeader(g, esi)) {
      m.w8(esi + 0x15, 0);
      continue;
    }
    m.w8(esi + 0x15, 1);
    m.w8(esi + 0x11, 0xff);
    m.w8(esi + 0x13, 0);
    for (;;) {
      if (s8(ch) >= 0x1a) break;
      ch = u8(ch + 1);
      edi += 0xa;
      if (!(m.u8(edi + 1) & 1)) continue;
      if (m.u8(edi + 7) === 0) break;
      if (g.w(0xf3f39) === 0) break;
      m.w8(esi + 0x10, m.u8(esi + 0x10) | 0x18);
      const terr = TERR + (m.u8(edi + 7) - 1) * 0x1e;
      m.w32(esi + 4, terr);
      m.w32(esi + 0xc, terr);
      m.w8(esi + 0x11, 0);
      const ebp = groupLeader(g, esi);
      if (ebp) fn9b988(g, ebp, terr);
      break;
    }
  }
}

// FUN_0009b988: order the group of unit `ebp` towards territory `esi` (EAX = 0 on entry)
export function fn9b988(g, ebp, esi, eax = 0) {
  const m = g.m;
  if (m.u8(ebp + 0x79) === 2) return;
  if (fn97ac6(g, esi, ebp)) {
    // 0x9ba1e
    g.setd(0xf4048, ebp);
    g.setb(0xff210, 1);
    g.setw(0xf3e13, 0);
    g.setw(0xf3e0f, m.u16(ebp + 0x2c));
    g.setw(0xf3e11, m.u16(ebp + 0x2e));
    fn46a75(g);
    return;
  }
  g.setd(0xf4048, ebp);
  g.setb(0xff210, 1);
  g.setw(0xf3e13, eax); // AX of the caller (0x9b9aa)
  let ax = terrByte(g, esi, 0x12) << 4;
  let bx = terrByte(g, esi, 0x13) << 4;
  if (terrByte(g, esi, 0x18) & 1) {
    ax = u16(g.w(0xf3d1b) + 0x50);
    bx = u16(g.w(0xf3d1d) + 0xdc);
  }
  if (terrByte(g, esi, 0x18) & 2) {
    ax = u16(g.w(0xf3d1f) + 0x50);
    bx = u16(g.w(0xf3d21) - 0x50);
  }
  g.setw(0xf3e93, ax);
  g.setw(0xf3e95, bx);
  const r = fn9ba50(g, ebp);
  if (!r) return;
  g.setw(0xf3e0f, r[0]);
  g.setw(0xf3e11, r[1]);
  fn46a75(g);
}

// byte [esi + off] of a territory record; the territory -1 of a CPU group without a territory
// (0xffffffff, FUN_0009b988's caller passes it on) wraps to the real-mode low memory, which comes
// from the environment (g.env.lowMemory, as src/game/subsys/engage.js cpuHold)
function terrByte(g, esi, off) {
  const a = (esi + off) >>> 0;
  if (a >= 0x1000) return g.m.u8(a);
  const lm = g.env.lowMemory;
  if (!lm || typeof lm.u8 !== 'function') {
    g.unsupported(0x9b9b0, `territory -1: byte at linear 0x${a.toString(16)} needs env.lowMemory`);
    return 0;
  }
  return lm.u8(a);
}

// FUN_00097ac6: CF = the territory's flags forbid this unit's state
export function fn97ac6(g, esi, ebp) {
  const m = g.m;
  const f = terrByte(g, esi, 0x18);
  if (f & 0x20 && m.u8(ebp + 0x79) === 1) return true;
  if (!(f & 0x40)) return false;
  const s = m.u8(ebp + 0x79);
  if (s === 0xf || s === 0x10 || s === 0) return groupSum78d2a(g, ebp) === 0; // 0x97aea: JZ -> STC
  return false;
}

// FUN_0009ba50: a free target point around (0xf3e93, 0xf3e95); [ax, bx] or null (CF)
export function fn9ba50(g, ebp) {
  const m = g.m;
  let esi = rand(g, 0x9ba57) & 7;
  for (let ecx = 8; ecx > 0; ecx--) {
    const ax = u16(g.w(0xf3e93) + m.u16(S(0x1437f0) + esi * 4));
    const bx = u16(g.w(0xf3e95) + m.u16(S(0x1437f2) + esi * 4));
    if (!fn68feb(g, ax, bx, ebp) && !fn9ba9a(g, ax, bx)) return [ax, bx];
    esi = (esi + 1) & 7;
  }
  return null;
}

// FUN_00068feb: CF = a corner of the unit's footprint at AX,BX is impassable for it
export function fn68feb(g, ax, bx, ebp) {
  const m = g.m;
  const cl = m.u8(ebp + 0x30);
  g.setd(0xf415c, m.u32(ebp + 0x18));
  // FUN_0006901d
  const r = [0x6, 0x19, 0x1e, 0x18, 0x20, 0x22, 0x24, 0x26].includes(cl) ? 0xf : 7;
  for (const [cx, dx] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
    // FUN_0006911b
    const p = cellPtr(ax + cx, bx + dx);
    const t = (m.u8(p + 0x4000) & 0x7f) + g.d(0xf415c);
    if (m.u8(t >>> 0) === 0xff) return true;
  }
  return false;
}

// FUN_0009ba9a: CF = another active CPU group's leader is heading for this 16-pixel cell
function fn9ba9a(g, ax, bx) {
  const m = g.m;
  ax &= 0xfff0;
  bx &= 0xfff0;
  for (let n = 0, esi = GROUPS, edx = CPUGRP; n < 0xf0; n++, edx += 0x16, esi += 0x48) {
    if (m.u8(edx + 0x15) === 0) continue;
    const l = m.u8(esi + 0x13);
    if (l === 0xff) continue;
    if (fn9b344(g, UNITS + 0xb8 * l)) continue;
    g.setw(0x143810, g.w(0x143810) & 0xfff0);
    g.setw(0x143812, g.w(0x143812) & 0xfff0);
    if (ax === g.w(0x143810) && bx === g.w(0x143812)) return true;
  }
  return false;
}

// FUN_0009b344: CF clear when the leader `ebp` is moving: its group target -> 0x143810/12
export function fn9b344(g, ebp) {
  const m = g.m;
  if (m.u8(ebp + 0x5c) !== 0xff) return true;
  const grp = GROUPS + 0x48 * m.u8(ebp + 0x5d);
  if (m.u8(ebp + 0x79) === 1) {
    if (m.u8(ebp + 0x31) & 0x10) return true;
    if (m.u8(grp + 0x3a) !== 1) return true;
  } else if (m.u8(ebp + 0x35) !== 2) return true;
  const bx = m.u16(grp + 0x2e), ax = m.u16(grp + 0x2c);
  g.setw(0x143810, ax);
  g.setw(0x143812, bx);
  return findTerritory(g, ax, bx) === TERR_END;
}

// FUN_00046a75: issue the order prepared in 0xf4048/0xff210/0xf3e0f.. (single-player CPU path)
export function fn46a75(g) {
  g.setb(0x1d5abb, 0);
  // command 5 for a boarded unit (+0x79 = 2): 0x46b88 calls FUN_00075882 (NOP / RET) and goes on at 0x46b8d, past the [0x134e88] test and the
  // multiplayer gate [static; oracle: poke boarded-issue-*]
  const boarded = g.b(0xff210) === 5 && g.m.u8(g.d(0xf4048) + 0x79) === 2;
  if (boarded) cover('boarded:cpuIssue');
  // 0x46bd3: drop the group's queued order, then execute the command at once (FUN_00046e55)
  const now = () => {
    const e = g.d(0xf4048);
    removeOrder(g, (GROUPS + ((0x48 * g.m.u8((e + 0x5d) >>> 0)) & 0xffff)) >>> 0);
    executeCommand(g);
  };
  const later = () => { executeCommand(g); g.setb(0x1d5abb, 1); }; // 0x46bc0
  if (!boarded) {
    if (g.b(0x134e88) !== 0) { now(); return; }
    if (g.b(0xfe91e) !== 0) { g.unsupported(0x46ab1, 'multiplayer order'); return; }
  }
  if (g.b(0xf3f39) === 0) { later(); return; }
  if (g.b(0x1436c4) !== 0) { now(); return; }
  if (s8(g.b(0xff210)) <= -1) { later(); return; }
  if (g.b(0xfe91e) !== 0) { later(); return; } // 0x46ba8
  const ebp = g.d(0xf4048);
  if ((g.m.u8(ebp + 0x31) & 3) !== 1) { later(); return; }
  // FUN_000965f4
  if ((g.m.u8(ebp + 0x31) & 3) !== 1) { g.unsupported(0x96609, 'FUN_000967d5'); return; }
  const grp = GROUPS + 0x48 * g.m.u8(ebp + 0x5d); // FUN_00096768
  removeOrder(g, grp);
  queueOrder(g);
}

// FUN_00096779: drop the queued order of group `ebx`
export function removeOrder(g, ebx) {
  const m = g.m;
  for (let n = 0, esi = S(0xd6a68); n < 0xf0; n++, esi += 0x10) {
    if (m.u8(esi + 0xe) !== 0xff && ebx === m.u32(esi + 4)) {
      m.w8(esi + 0xe, 0xff);
      return;
    }
  }
}

// FUN_0009661f: queue the prepared order in the first free slot of 0xd6a68 (mirrored at 0xd0c74)
export function queueOrder(g) { // true when a slot was free
  const m = g.m;
  let esi = S(0xd6a68), edi = S(0xd0c74), n = 0;
  for (; n < 0xf0; n++, esi += 0x10, edi += 0x10) if (m.u8(esi + 0xe) === 0xff) break;
  if (n === 0xf0) return false;
  const ebp = g.d(0xf4048);
  const ebx = GROUPS + 0x48 * m.u8(ebp + 0x5d);
  m.w32(esi + 4, ebx); m.w32(edi + 4, ebx);
  const al = g.b(0xff210);
  m.w8(esi + 0xe, al); m.w8(edi + 0xe, al);
  const p = g.d(0xf3e0f);
  m.w32(esi + 8, p); m.w32(edi + 8, p);
  const w = g.w(0xf3e13);
  m.w16(esi + 0xc, w); m.w16(edi + 0xc, w);
  const eax = (0x7f - g.b(0x1f94b0)) & 0xff;
  const t = ((eax << 1) + g.d(0x1f94ac)) >>> 0;
  m.w32(esi, t); m.w32(edi, t);
  g.setd(0x1f94ac, g.d(0x1f94ac) + eax);
  return true;
}

// FUN_00099bd5: CPU group strengths (0x1fb414) and the attack budget 0x143838..0x143848
export function fn99bd5(g) {
  const m = g.m;
  let esi = g.d(0x143b72);
  let edi = S(0x1fb414);
  let cl = g.d(0x143b76) & 0xff;
  let ebp = CPUGRP;
  do {
    m.w32(edi, 0xffffffff);
    if (m.u8(ebp + 0x15) !== 0) {
      const v = randomize(g, groupStrength(g, esi));
      m.w32(edi, v);
      const l = m.u8(esi + 0x13);
      if (l !== 0xff && (m.u8(UNITS + 0xb8 * l + 0x31) & 3) === 1) {
        const u = UNITS + 0xb8 * l;
        const k = m.u8(u + 0x30);
        if (k === 0x26 || k === 0x24) m.w32(edi, 0xffffffff);
        else if (m.u8(u + 0x79) === 2) {
          const t = findTerritory(g, m.u16(u + 0x2c), m.u16(u + 0x2e));
          if (t !== TERR_END && !(m.u8(t + 0x18) & 1)) m.w32(edi, 0xffffffff);
        }
      }
    }
    ebp += 0x16; edi += 4; esi = (esi + 0x48) >>> 0;
    cl = (cl - 1) & 0xff;
  } while (cl !== 0);
  let eax = 0;
  for (let n = 0, p = S(0x1fb414); n < 0xf0; n++, p += 4) {
    if (m.u32(p) !== 0xffffffff) eax = (eax + m.u32(p)) >>> 0;
  }
  g.setd(0x143838, eax); g.setd(0x14383c, eax); g.setd(0x143840, eax);
  const ebx = (0x64 - g.b(0x17e609)) & 0xff;
  eax = Math.floor((eax * ebx) / 100);
  if (eax > 0xffffffff) return g.divideError(0x99cb2, 'attack budget (FUN_00099c..): DIV ECX');
  eax = (eax + g.d(0x143378)) >>> 0;
  eax = (eax - g.d(0x14384c)) >>> 0;
  if (eax & 0x80000000) eax = 0;
  if ((eax | 0) > (g.d(0x143838) | 0)) eax = g.d(0x143838);
  g.setd(0x143844, eax);
  g.setd(0x14383c, g.d(0x14383c) - eax);
  if ((g.d(0x143830) | 0) > (g.d(0x14383c) | 0)) {
    const d = (g.d(0x143830) - g.d(0x14383c)) >>> 0;
    g.setd(0x14383c, g.d(0x14383c) + d);
    eax = (eax - d) >>> 0;
    if (eax & 0x80000000) eax = 0;
    g.setd(0x143844, eax);
  }
  g.setd(0x143b87, eax);
  let edx = 0;
  for (let n = 0, r = CPUGRP, ebx2 = S(0x1fb414); n < 0xf0; n++, r += 0x16, ebx2 += 4) {
    if (m.u8(r + 0x15) === 0) continue;
    g.setb(0x1fb7d7, m.u8(r + 0x10) & 0x10 ? 1 : 0);
    m.w8(r + 0x10, m.u8(r + 0x10) & 0xef);
    const e = (edx + m.u32(ebx2)) >>> 0;
    if (e > eax) {
      if (g.b(0x1fb7d7) !== 0) fn99efd(g, r);
      continue;
    }
    if (m.u32(ebx2) === 0xffffffff) continue;
    if (m.u8(r + 0x10) & 8) {
      edx = e;
      m.w8(r + 0x10, m.u8(r + 0x10) | 0x10);
    }
  }
  g.setd(0x143848, edx);
  g.setd(0x143840, g.d(0x143840) - edx);
}

// FUN_00099efd: a CPU record over the attack budget is recalled: its attack target's other
// attackers fall back to state 0 (FUN_00097af9) and its group walks to territory [0x143850];
// a record moving onto a flag territory (state 1) keeps +0x10 bit 4 instead
function fn99efd(g, esi) {
  const m = g.m;
  if (m.u8(esi + 0x15) === 0) return;
  const s = m.u8(esi + 0x11);
  let reset = s === 3 || s === 0 || s === 2;
  if (s === 1) {
    if (m.u8((m.u32(esi) + 0x18) >>> 0) & 2) {
      m.w8(esi + 0x10, m.u8(esi + 0x10) | 0x10);
      return;
    }
    reset = true;
  }
  if (reset) {
    const eax = m.u32(esi + 0xc);
    if (eax !== 0 && eax !== 0xffffffff) fn97af9(g, eax);
  }
  const ebp = groupLeader(g, esi);
  if (!ebp) return;
  fn9b988(g, ebp, g.d(0x143850));
}

// FUN_00097af9: the ready, busy CPU records aiming at territory `eax` (+0xc) go to state 0
export function fn97af9(g, eax) {
  const m = g.m;
  for (let n = 0, r = CPUGRP; n < 0xf0; n++, r += 0x16) {
    if (m.u8(r + 0x15) === 0 || !(m.u8(r + 0x10) & 8) || !(m.u8(r + 0x10) & 0x10)) continue;
    const t = m.u8(r + 0x11);
    if (t === 0xff || t === 4 || t === 5 || m.u32(r + 0xc) !== eax) continue;
    m.w8(r + 0x11, 0);
  }
}

// FUN_000968d2: summed strength of the members of group `eax`; stored at CPU record +8
export function groupStrength(g, eax) {
  const m = g.m;
  let esi = eax + 0x13;
  let ebx = 0;
  if (m.u8(esi) === 0xff) return 0;
  g.setd(0xf4154, cpuRecord(g, UNITS + 0xb8 * m.u8(esi)));
  for (let cl = 0x15; cl > 0; cl--, esi++) {
    if (m.u8(esi) === 0xff) continue;
    ebx = (ebx + unitStrength(g, UNITS + 0xb8 * m.u8(esi))) >>> 0;
  }
  const r = g.d(0xf4154);
  if (r !== 0 && r !== 0xffffffff) m.w32(r + 8, ebx);
  return ebx;
}

// FUN_0009a641: CPU record of leader `ebp` (+0x15 = 1 for an active team-1 leader), or -1
export function cpuRecord(g, ebp) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0 || m.u8(ebp + 0x5c) === 0) return 0xffffffff;
  const eax = CPUGRP + 0x16 * m.u8(ebp + 0x5d);
  m.w8(eax + 0x15, 0);
  if ((m.u8(ebp + 0x31) & 3) !== 1 || !(m.u8(ebp + 0x31) & 4)) return 0xffffffff;
  m.w8(eax + 0x15, 1);
  return eax;
}

// accumulator of FUN_0009693c / FUN_00096e67 (globals 0x1dc5b8 sum, 0x1dc5bc count)
class Acc {
  constructor(g) { this.g = g; this.s = 0; this.n = 0; this.flush(); }
  add(v) { this.s = (this.s + v) >>> 0; this.n = (this.n + 1) >>> 0; this.flush(); }
  inc() { this.n = (this.n + 1) >>> 0; this.flush(); }
  flush() { this.g.setd(0x1dc5b8, this.s); this.g.setd(0x1dc5bc, this.n); }
  // s ? s * k / n : 0 (MUL EDX; DIV dword)
  scaled(k) {
    if (this.s === 0) return 0;
    const q = Math.floor((this.s * k) / this.n);
    // never #DE (the DIVs at 0x96a0a, 0x96b69, 0x9700d, 0x97149, 0x97282, EDX:EAX = s * k by n): every add() also counts (n >= 1 when s != 0) and every term is at most
    // 0xffff * 0xff = 16711425 (the weight byte times a u16), so s / n <= 16711425 and s * k / n <= 16711425 * 255 < 2^32 (and s <= 10 terms: no wrap of the sum)
    if (this.n === 0 || !(q <= 0xffffffff)) return this.g.unreachableDivide(0x96a0a, 'strength average: n >= 1 and the quotient < 2^32');
    return q;
  }
}

// FUN_0009693c: strength value of unit `ebp` (weights from the tables at 0x143380/0x1433cc)
export function unitStrength(g, ebp) {
  const m = g.m;
  const cls = m.u8(ebp + 0x9d);
  let ebx = m.u32(S(0x143380) + cls * 4);
  let a = new Acc(g);
  for (const [k, off] of [[0, 0], [1, 2], [2, 4], [3, 7], [4, 0x3a], [5, 0x3e], [6, 0x77]]) {
    const w = m.u8(ebx + k);
    if (w !== 0xff) a.add((w * m.u8(ebp + off)) & 0xffff);
  }
  let c0 = a.s === 0 ? 0 : Math.floor(a.s / a.n);
  g.setd(0x1dc5c0, c0);
  ebx = m.u32(S(0x1433cc) + cls * 4);
  a = new Acc(g);
  const st = m.u8(ebp + 0x79);
  if (st === 0 || st === 3 || st === 0xf || st === 0x10) {
    // 0x96b8c
    for (const [k, off] of [[3, 0x63], [4, 0x75], [5, 0x76]]) {
      const w = m.u8(ebx + k);
      if (w !== 0xff) a.add((w * m.u8(ebp + off)) & 0xffff);
    }
    for (const k of [1, 7, 8, 9, 6, 2]) if (m.u8(ebx + k) !== 0xff) a.inc();
    if (m.u8(ebx) !== 0xff) a.add(((m.u8(ebx) * m.u8(ebp + 0x71)) & 0xffff) << 3);
  } else {
    const edi = m.u32(ebp + 8);
    for (const [k, off] of [[1, 7], [3, 6], [4, 0x20], [5, 0x21], [7, 0x23], [8, 0x24], [9, 0x25]]) {
      const w = m.u8(ebx + k);
      if (w !== 0xff) a.add((w * m.u8(edi + off)) & 0xffff);
    }
    if (m.u8(ebx) !== 0xff) a.add(((m.u8(ebx) * m.u8(edi + 5)) & 0xffff) << 3);
    if (m.u8(ebx + 6) !== 0xff) a.add(((m.u8(ebx + 6) * m.u8(edi + 0x26)) & 0xffff) << 3);
    if (m.u8(ebx + 2) !== 0xff) a.add((m.u8(ebx + 2) * m.u16(edi + 8)) >>> 0);
  }
  // 0x96b5a
  c0 = (c0 + a.scaled(m.u8(ebx + 0xa))) >>> 0;
  c0 = (c0 + ((0x19 * m.u8(ebp + 0x95)) & 0xffff)) >>> 0;
  g.setd(0x1dc5c0, c0);
  return c0;
}

// FUN_00096867: v +/- v*r/128 with r drawn from a stream seeded by v itself (0x1f94b0 = 0x7f:
// no change). The RNG state 0xf3cdf is restored; both draws still log in the debug ring.
export function randomize(g, eax) {
  g.setb(0x1d5b02, 1);
  if (g.b(0x1f94b0) !== 0x7f) {
    const saved = g.w(0xf3cdf);
    g.setw(0xf3cdf, eax & 0xffff);
    const first = rand(g, 0x96888);
    const r = randRange(g, 0, (0x7f - g.b(0x1f94b0)) & 0xff);
    g.setw(0xf3cdf, saved);
    let v = Math.floor((r * eax) / 128) >>> 0; // MUL EBX; SHRD EAX,EDX,7
    if (first & 0x100) v = (-v) >>> 0;
    eax = (v + eax) >>> 0;
  }
  g.setb(0x1d5b02, 0);
  return eax;
}

// FUN_0006f2ec: rand scaled into [bx, cx] (16-bit; FUN_0006f2f1)
export function randRange(g, bx, cx) {
  let ax = rand(g, 0x6f2f1);
  if (ax === 0) ax = 1;
  if (bx >= cx) [bx, cx] = [cx, bx];
  cx = u16(cx - bx + 1);
  if (cx === 0) return g.divideError(0x6f313, 'FUN_0006f2f1: random number in a range of 0 (DIV CX)');
  const d = u16(Math.floor(0xffff / cx) + 1);
  if (d === 0) return g.divideError(0x6f322, 'FUN_0006f2f1: range of one value (DIV CX)');
  return u16(Math.floor(ax / d) + bx);
}

// FUN_00096c38: per-territory unit strength of every team (+0xa words, totals 0xf3f50..)
export function fn96c38(g) {
  const m = g.m;
  for (let i = 0, esi = TERR; i < 0x40; i++, esi += 0x1e) { // FUN_00096ce2
    m.w32(esi + 0xa, 0);
    m.w32(esi + 0xe, 0);
  }
  g.setd(0xf3f50, 0); g.setd(0xf3f54, 0); g.setd(0xf3f58, 0); g.setd(0xf3f5c, 0);
  for (let n = 0, ebp = UNITS; n < 0xf0; n++, ebp += 0xb8) {
    if (!(m.u8(ebp + 0x31) & 4)) continue;
    if (m.s8(ebp + 0x5c) >= 0) continue;
    if (m.u8(ebp + 0x35) === 0x12 || m.u8(ebp + 0x30) === 0x26 || m.u8(ebp + 0x30) === 0x24) continue;
    let eax = randomize(g, groupStrength(g, GROUPS + 0x48 * m.u8(ebp + 0x5d)));
    const esi = findTerritory(g, m.u16(ebp + 0x2c), m.u16(ebp + 0x2e));
    if (esi === TERR_END) continue;
    if (!(m.u8(esi + 0x1d) & 1)) eax = randomize(g, eax); // FUN_000968c6
    const t = m.u8(ebp + 0x31) & 3;
    if ((eax | 0) > 0xffff) eax = 0xffff;
    m.w16(esi + 0xa + t * 2, m.u16(esi + 0xa + t * 2) + eax);
    g.setd(0xf3f50 + t * 4, g.d(0xf3f50 + t * 4) + eax);
  }
}

const VALUE_TYPES = [0xd59f1, 0xd5c7b, 0xd5b81, 0xd5b9a, 0xd5bb3, 0xd5bcc, 0xd5cad, 0xd5cdf, 0xd5d11,
  0xd5a3c, 0xd5c49, 0xd5bfe].map(S);

// FUN_00096d00: territory values (+0x19) from strength, size and the buildings/objects in it
export function fn96d00(g) {
  const m = g.m;
  for (let n = 0, esi = TERR; n < 0x40; n++, esi += 0x1e) {
    if (m.s16(esi) <= 0) continue;
    if (!(g.b(0x143b86) & 1) && !(m.u8(esi + 0x1d) & 1)) continue;
    m.w32(esi + 0x19, s16(-m.u16(esi + 0xa))); // FUN_00096d3f
    m.w32(esi + 0x19, m.u32(esi + 0x19) + ((g.b(0x17e727) * m.u8(esi + 9)) & 0xffff) * 16); // 96d8b
    fn96d9c(g, esi);
    fn96d4a(g, esi);
  }
}

// FUN_00096d9c: value of the object types in territory `esi`
function fn96d9c(g, esi) {
  const m = g.m;
  for (let n = 0, edi = OBJS; n < 0xc8; n++, edi += 0x28) {
    if (m.s16(edi) < 0) continue;
    if (!VALUE_TYPES.includes(m.u32(edi + 4))) continue;
    let ebp = m.u32(edi + 8);
    if (ebp === 0xffffffff) {
      ebp = findTerritory(g, m.u16(edi), m.u16(edi + 2));
      if (ebp === TERR_END) continue;
    }
    m.w32(edi + 8, ebp);
    if (esi !== ebp) continue;
    const diff = (m.u32(edi + 4) - OBJTYPES) >>> 0;
    const ax = diff & 0xffff;
    const q = Math.floor(ax / 0x19);
    if (q > 0xff) return g.divideError(0x96e48, 'FUN_00096d9c: object type index');
    let eax = (diff & 0xffff0000) | ((ax % 0x19) << 8) | q;
    eax = objectValue(g, eax, edi) & 0xffff;
    m.w32(esi + 0x19, m.u32(esi + 0x19) + randomize(g, eax));
  }
}

const OBJ_CLASS = { 0x5: 2, 0x8: 1, 0x23: 0xc, 0x1a: 8, 0x1d: 9, 0x1f: 0xa, 0x15: 4, 0x16: 5, 0x17: 6,
  0x21: 0xb, 0x18: 7 };

// FUN_00096e67: value of object `edi` of type AL (weights at 0x1433cc); other types: EAX kept
function objectValue(g, eax, edi) {
  const m = g.m;
  const idx = OBJ_CLASS[eax & 0xff];
  if (idx === undefined) return eax;
  const ebp = m.u32(S(0x1433cc) + idx * 4);
  const a = new Acc(g);
  for (const [k, off] of [[1, 0x10], [3, 0x11], [4, 0x18], [5, 0x19], [7, 0x1b], [8, 0x1c], [9, 0x1d]]) {
    const w = m.u8(ebp + k);
    if (w !== 0xff) a.add((w * m.u8(edi + off)) & 0xffff);
  }
  if (m.u8(ebp) !== 0xff) a.add(((m.u8(ebp) * m.u8(edi + 0xe)) & 0xffff) << 3);
  if (m.u8(ebp + 6) !== 0xff) a.add(((m.u8(ebp + 6) * m.u8(edi + 0x1e)) & 0xffff) << 3);
  if (m.u8(ebp + 2) !== 0xff) a.add((((0x19 * m.u8(edi + 0xf)) & 0xffff) * m.u8(ebp + 2)) >>> 0);
  return a.scaled(m.u8(ebp + 0xa));
}

// FUN_00096d4a: value of the buildings in territory `esi`
function fn96d4a(g, esi) {
  const m = g.m;
  for (let n = 0, edi = BUILD; n < 0x23; n++, edi += 0x50) {
    if (m.u8(edi + 4) === 0xff) continue;
    let eax = m.u32(edi + 0x1e);
    if (eax === 0xffffffff) eax = findTerritory(g, m.u16(edi), m.u16(edi + 2));
    m.w32(edi + 0x1e, eax);
    if (eax !== esi) continue;
    m.w32(esi + 0x19, m.u32(esi + 0x19) + randomize(g, m.u32(edi + 0xc)));
  }
}

// FUN_0009bdc2: flag (+0x18 bit 6) the unowned territories that are enclosed areas
function fn9bdc2(g, sp) {
  const m = g.m;
  for (let n = 0, esi = TERR; n < 0x40; n++, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    m.w8(esi + 0x18, m.u8(esi + 0x18) & 0xbf);
    if (m.u8(esi + 0x18) & 0xf) continue;
    if (enclosed(g, m.u8(esi + 0x12) << 4, m.u8(esi + 0x13) << 4, sp - 12)) {
      m.w8(esi + 0x18, m.u8(esi + 0x18) | 0x40);
    }
  }
}

// FUN_0009c206: flood fill (LIFO, on the stack) from pixel EAX,EBX over cells passable per
// table 0x106391. CF (true) = the fill ran out (enclosed); false = it reached the map border,
// 1000 pending cells or a 0x23 tile of another territory. Uses a 0x4000-byte DPMI buffer.
function enclosed(g, eax, ebx, sp) {
  const m = g.m;
  if (!Number.isInteger(sp)) g.unsupported(0x9c206, 'entry ESP unknown (pass sp or set g.esp)');
  g.setd(0x1fb138, sp);
  g.setd(0xf4138, eax);
  g.setd(0xf413c, ebx);
  const start = cellPtr(eax, ebx);
  allocTemp(g, 0x400);
  const buf = g.d(0xf4024);
  m.fill(buf, 0x4000, 0);
  const pass = S(0x106391);
  const stack = [(start - PLANE0) | 0];
  let result = false;
  for (;;) {
    const ecx = stack.length;
    if (ecx === 0) { result = true; break; }
    if (ecx >= 0x3e8) break;
    const esi = stack.pop();
    if (esi <= 0x100) break;
    if ((esi >>> 0) >= 0x3f00) break;
    m.w8(buf + esi, 0xff);
    if ((m.u8(PLANE1 + esi) & 0x7f) === 0x23 && !sameTerritory(g, esi)) break;
    for (const d of [1, -0x80, 0x80, -1]) {
      if (m.u8(buf + esi + d) !== 0) continue;
      if (m.u8(pass + (m.u8(PLANE1 + esi + d) & 0x7f)) !== 0) continue;
      stack.push(esi + d);
    }
  }
  freeTemp(g);
  return result;
}

// FUN_0009c332: is the 0x23 cell `esi` in the same territory as the fill start? (CF = no)
function sameTerritory(g, esi) {
  const [x, y] = cellToPixel(PLANE1 + esi);
  const a = findTerritory(g, x, y);
  return a === findTerritory(g, g.d(0xf4138), g.d(0xf413c));
}

// ---------------------------------------------------------------------------------------
// FUN_0002b533: neutral territory flags: list at 0x17fbd4 (6-byte entries), their map cells
// get tile 0x23 and a flag object each; then the flag positions are hashed (FUN_00036f06).
export function fn2b533(g, sp = g.esp) {
  const m = g.m;
  m.fill(S(0x17fbd4), 0x180, 0xff);
  let edi = S(0x17fbd4);
  for (let n = 0, esi = TERR; n < 0x40; n++, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    const f = m.u8(esi + 0x18);
    if (f & 3) continue;
    if (g.sw(0xf3d7f) > 2) {
      if (f & 4) continue;
      if (g.sw(0xf3d7f) > 3 && f & 8) continue;
    }
    const ax = u16(m.u8(esi + 0x12) << 4), bx = u16(m.u8(esi + 0x13) << 4);
    m.w16(edi, ax);
    m.w16(edi + 2, bx);
    m.w8(edi + 5, 0);
    const c = cellPtr(ax, bx) + 0x4000;
    m.w8(c, (m.u8(c) & 0x80) | 0x23);
    m.w8(edi + 4, g.b(0xfe950 + m.u8(esi + 8)));
    fn2b68f(g, edi, sp - 4);
    edi += 6;
  }
  g.setb(0x1e58ed, 1);
  hashFlags(g);
}
export const placeTerritoryFlags = fn2b533;

// FUN_0002b68f: create the flag map object for list entry `ent`
function fn2b68f(g, ent, sp) {
  const m = g.m;
  if (g.b(0x1e58ed) !== 0) return;
  const obj = freeObject(g);
  if (obj === null) return;
  m.w32(obj + 8, findTerritory(g, m.u16(ent), m.u16(ent + 2)));
  const cx = m.u16(ent), dx = m.u16(ent + 2);
  m.w16(obj, cx);
  m.w16(obj + 2, dx);
  m.w8(obj + 0x12, 0);
  initObject(g, obj, 0x1c, cx, dx, sp - 32 - 4);
  m.w8(obj + 0xd, m.u8(obj + 0xd) & 0x7f);
}

// FUN_00049af3: first free map object slot (word +0 negative); clears its word +0x23
function freeObject(g) {
  for (let n = 0, esi = OBJS; n < 0xc8; n++, esi += 0x28) {
    if (g.m.u16(esi) & 0x8000) {
      g.m.w16(esi + 0x23, 0);
      return esi;
    }
  }
  return null;
}

// FUN_00049870: initialise map object `edi` of type `al` at CX,DX (the record's x/y are set)
function initObject(g, edi, al, cx, dx, sp) {
  const m = g.m;
  al &= 0xff;
  if (al === 7) {
    m.w16(edi, m.u16(edi) & 0xfff0);
    m.w16(edi + 2, m.u16(edi + 2) & 0xfff0);
    m.w16(edi + 2, m.u16(edi + 2) - 0xe);
  }
  const si = al;
  m.w32(edi + 4, OBJTYPES + ((al * 0x19) & 0xffff));
  m.w8(edi + 0xd, 0); m.w8(edi + 0x1a, 0); m.w8(edi + 0x12, 0); m.w8(edi + 0x21, 0); m.w8(edi + 0x22, 0);
  m.w8(edi + 0xc, u16((u16(cx) >>> 7) + ((u16(dx) >>> 7) << 4)));
  // FUN_00049a58
  if (enclosed(g, m.u16(edi), m.u16(edi + 2), sp - 4 - 32 - 4)) m.w8(edi + 0x1a, m.u8(edi + 0x1a) | 1);
  const setStats = (base) => {
    m.w8(edi + 0xe, g.w(base) >>> 3);
    m.w8(edi + 0xf, g.w(base + 2));
    m.w8(edi + 0x10, g.w(base + 4));
    m.w8(edi + 0x11, g.w(base + 6));
    m.w8(edi + 0x18, g.w(base + 8));
    m.w8(edi + 0x19, g.w(base + 10));
  };
  if (si === 5 || si === 0x15 || si === 0x16 || si === 0x17) {
    setStats(0xf3f1f);
    m.w8(edi + 0xd, (m.u8(edi + 0xd) & 0xc1) | 0x70);
    m.w8(edi + 0x12, 0); m.w8(edi + 0x21, 0); m.w8(edi + 0x22, 0);
    m.w8(edi + 0x13, 0xf);
    return;
  }
  if ([8, 0x1f, 0x18, 0x21, 0x25, 0x23, 0x1a, 0x1d].includes(si)) {
    m.w8(edi + 0xd, m.u8(edi + 0xd) | 0x30);
    setStats(0xf3f2b);
    m.w8(edi + 0xd, m.u8(edi + 0xd) | 0x40);
    m.w8(edi + 0x12, 0);
    m.w8(edi + 0x21, 0);
    if (g.b(0x1ee3ac) === 1) m.w8(edi + 0x21, 0x1e);
    else if (g.b(0x1ee3ac) === 2) m.w8(edi + 0x21, 6);
    m.w8(edi + 0x22, 0);
    m.w8(edi + 0x13, 0xf);
    return;
  }
  m.w8(edi + 0xd, m.u8(edi + 0xd) | 0x80);
  for (const o of [0xe, 0xf, 0x10, 0x11, 0x18]) m.w8(edi + o, 0x32);
  m.w8(edi + 0x19, 8);
  m.w8(edi + 0x12, 0); m.w8(edi + 0x21, 0); m.w8(edi + 0x22, 0);
  m.w8(edi + 0x13, 1);
  m.w8(edi + 0x26, 4);
  if (si === 0xb || si === 0xc || si === 0x11) {
    m.w8(edi + 0xd, m.u8(edi + 0xd) & 0x7f);
    m.w8(edi + 0x13, 0);
  } else if (si === 9 || si === 0xa) m.w8(edi + 0x13, 0xf);
}

// FUN_00036f06: register each flag position (screen-tile hash) in the table at 0x12a144
function hashFlags(g) {
  const m = g.m;
  // FUN_00035678
  m.fill(S(0x12a144), 0x82 * 4, 0xff);
  g.setb(0x12a021, 0);
  g.setb(0x12a022, g.b(0x107363 + 0x23));
  for (let n = 0, ent = S(0x17fbd4); n < 0x40; n++, ent += 6) {
    const cx = m.u16(ent);
    if (cx === 0xffff) continue;
    const dx = m.u16(ent + 2);
    let edi = Math.imul(m.u32(S(0x12c986) + dx * 4), g.d(0x12a970));
    edi = (edi + m.u32(S(0x12a982) + cx * 4)) >>> 0;
    let p = S(0x12a144);
    for (;;) {
      const v = m.u32(p);
      p += 4;
      if (v === edi) break;
      if (v !== 0xffffffff) continue;
      m.w32(p - 4, edi);
      flagAt(g, cx, dx);
      m.w32(p + 0x100, g.d(0xd6a48));
      break;
    }
  }
  g.setb(0x12a021, 1);
}

// FUN_0002b70a: first flag list entry within 8 pixels of (eax+4, ebx+8) -> 0xd6a48
function flagAt(g, eax, ebx) {
  const m = g.m;
  const x1 = (eax + 8) | 0, y1 = (ebx + 8) | 0, x0 = (eax - 8) | 0, y0 = (ebx - 8) | 0;
  let ebp = S(0x17fbd4);
  g.setd(0xf4140, 0x40);
  for (;;) {
    if (m.u16(ebp) !== 0xffff) {
      const si = u16(m.u16(ebp) + 4), di = u16(m.u16(ebp + 2) + 8);
      if (si >= x0 && si <= x1 && di >= y0 && di <= y1) { // FUN_00028ffd
        g.setd(0xd6a48, ebp);
        return true;
      }
    }
    ebp += 6;
    g.setd(0xf4140, g.d(0xf4140) - 1);
    if (g.d(0xf4140) === 0) return false;
  }
}

// ---------------------------------------------------------------------------------------
// FUN_00018e85: create the map objects of OBJECTnn.DAT (0xd5364, 150 x 10 bytes)
export function fn18e85(g, sp = g.esp) {
  const m = g.m;
  copyLevelNames(g);
  for (let n = 0, esi = S(0xd5364); n < 0x96; n++, esi += 0xa) {
    if (m.u16(esi) === 0xffff) continue;
    const cl = m.u8(esi + 4);
    if (cl === 0x25) continue;
    createObject(g, m.u16(esi), m.u16(esi + 2), cl, m.u8(esi + 5), sp - 8 - 4);
  }
}
export const createLevelObjects = fn18e85;

// FUN_0004ec28 (+ FUN_0004ecd6): the level's LEVELS.DAT file names (as level.js does)
function copyLevelNames(g) {
  const m = g.m;
  const rec = S(0xd2394) + ((0xf0 * g.b(0xf3d63)) & 0xffff);
  for (const [off, dst] of [[0x14, 0x107c14], [0x21, 0x107c2c], [0x2e, 0x107d35], [0x3b, 0x107d4f],
    [0x48, 0x107d42], [0x61, 0x107d5c], [0x6f, 0x107d69], [0x84, 0x107d76], [0x91, 0x107d8f]]) {
    m.copy(S(dst), rec + off, 0xd);
  }
  const k = (0x1a * m.u8(rec + 0x6e)) & 0xffff;
  m.copy(S(0x1d59d0), S(0x1352ca) + k, 0x1a);
}

// FUN_000496a0: create a map object of type CX at AX,BX; DL = ROBOTS.DAT class or 0xff
function createObject(g, ax, bx, cx, dl, sp) {
  const m = g.m;
  g.setw(0x1ee3ad, cx);
  g.setb(0x1ee3ac, 0);
  if (cx === 0x1f) g.setb(0x1ee3ac, 1);
  else if (cx === 0x3a) g.setb(0x1ee3ac, 2);
  const edi = freeObject(g);
  if (edi === null) return;
  m.w32(edi + 8, 0xffffffff);
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w8(edi + 0x12, 0);
  initObject(g, edi, cx, ax, bx, sp - 8);
  objectStats(g, edi, dl);
  const ebp = m.u32(edi + 4);
  const f = m.u8(ebp + 0x12);
  if (f & 0x10) m.w8(edi + 0xd, m.u8(edi + 0xd) | 0x40);
  let p, al;
  if (f & 4) {
    let y = m.u16(edi + 2);
    if (f & 2) y = u16(y + 0x10);
    g.setw(0xf3e93, m.u16(ebp));
    p = cellPtr(m.u16(edi), y) + 0x4000;
    al = m.u8(p);
    m.w8(edi + 0x14, al);
    al = (al & 0x80) | 0x2e;
    m.w8(p, al);
    m.w8(edi + 0xd, m.u8(edi + 0xd) | 0x40);
  } else {
    if (s8(f & 3) >= 2) return;
    p = cellPtr(m.u16(edi), m.u16(edi + 2)) + 0x4000;
    al = m.u8(p);
    m.w8(edi + 0x14, al);
    al = (al & 0x80) | 0x24;
  }
  const t = g.sw(0x1ee3ad);
  if (!(t >= 0x47 && t <= 0x4d)) m.w8(p, al);
}

// FUN_000497a6: object stats from ROBOTS.DAT class `dl` (0xff: zero)
function objectStats(g, edi, dl) {
  const m = g.m;
  const fields = [[0xf, 5], [0x10, 4], [0x11, 0x20], [0x18, 0x22], [0x19, 0x23], [0x1e, 0x24],
    [0x1b, 0x25], [0x1c, 0x26], [0x1d, 0x27], [0x27, 5]];
  if (dl === 0xff) {
    m.w8(edi + 0xe, 0);
    for (const [d] of fields) m.w8(edi + d, 0);
    return;
  }
  const esi = (((0x2a * dl) & 0xffff) + 0x55f0 + g.d(0xf3f94)) >>> 0;
  m.w8(edi + 0xe, m.u16(esi + 2) >>> 3);
  for (const [d, s] of fields) m.w8(edi + d, m.u8(esi + s));
}

// ---------------------------------------------------------------------------------------
// FUN_0002b263: border markers along the edges of every territory (list at 0xff70c)
export function fn2b263(g) {
  const m = g.m;
  // FUN_0002b328
  for (let n = 0, p = S(0xff70c); n < 0x1000; n++, p += 6) m.w16(p, 0xffff);
  g.setd(0x11f0cc, S(0xff70c));
  m.fill(S(0x1e58f0), 0x800, 0); // FUN_0002b34f
  for (let n = 0, esi = TERR; n < 0x40; n++, esi += 0x1e) {
    if (m.u16(esi) === 0xffff) continue;
    let edi = (PLANE0 + m.u16(esi) + (m.u16(esi + 2) << 7)) >>> 0;
    const al = g.b(0xfe950 + m.u8(esi + 8));
    const w = u16(m.u16(esi + 4) - m.u16(esi));
    borderLine(g, edi, w, 1, al);
    const h = u16(m.u16(esi + 6) - m.u16(esi + 2));
    borderLine(g, edi, h, 0x80, al);
    edi = (edi + w) >>> 0;
    borderLine(g, edi, h, 0x80, al);
    edi = (edi + (h << 7) - w) >>> 0;
    borderLine(g, edi, w, 1, al);
  }
}
export const placeTerritoryBorders = fn2b263;

// FUN_0002b2e0: `ecx` cells from `edi` in steps of `edx`
function borderLine(g, edi, ecx, edx, al) {
  const m = g.m;
  if (ecx === 0) return;
  g.setw(0xf3e93, 0);
  for (; ecx !== 0; ecx = (ecx - 1) >>> 0, edi = (edi + edx) >>> 0) {
    if (edi < PLANE0 || edi >= PLANE1) continue;
    const ebx = m.u8(edi + 0x4000) & 0x7f;
    if (g.b(0x1073e9 + ebx) === 0) continue;
    borderMarker(g, edi, al, ebx);
  }
}

// FUN_0002b3e0: add a marker for cell `edi` unless its 16-pixel position is taken (bitmap 0x1e58f0)
function borderMarker(g, cell, cl, ebx) {
  const m = g.m;
  g.setd(0x1e60f0, cell);
  // FUN_0002b3c7
  const edi = g.d(0x11f0cc);
  if (edi >= S(0x10570c)) return;
  g.setd(0x11f0cc, edi + 6);
  let al = 0;
  if (g.b(0x1073e9 + ebx) !== 1) al = u8((rand(g, 0x2b402) & 0xf) + 1);
  const esi = (g.d(0x1e60f0) - PLANE0) >>> 0;
  const ax = u16(((esi & 0x7f) << 4) + 6);
  const bx = u16((((esi & 0xffffff80) >>> 0) >>> 3) + 6);
  cl &= 7;
  if (s8(cl) >= 4) cl = 4;
  // FUN_0002b45a: probe the bitmap with the slot, then reset the slot
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  const taken = markerBit(g, edi, false);
  m.w16(edi, 0xffff);
  m.w16(edi + 2, 0xffff);
  if (taken) return;
  m.w16(edi, ax);
  m.w16(edi + 2, bx);
  m.w8(edi + 4, cl);
  m.w8(edi + 5, al);
  markerBit(g, edi, true); // FUN_0002b399
}

// FUN_0002b35e (test, ZF clear = taken) / FUN_0002b399 (set)
function markerBit(g, edi, set) {
  const m = g.m;
  let eax = m.u16(edi);
  if (!set && eax === 0xffff) return false;
  eax >>>= 4;
  const cl = eax & 7;
  const ebx = (eax >>> 3) + (m.u16(edi + 2) & 0xfff0);
  const p = S(0x1e58f0) + ebx;
  const bit = (1 << cl) & 0xff;
  if (set) { m.w8(p, m.u8(p) | bit); return true; }
  return (m.u8(p) & bit) !== 0;
}

// ---------------------------------------------------------------------------------------
// FUN_00044752: build the 20 base areas at 0x17aa58 (0x8a-byte records with a 32x32 bitmap
// at +0xa) into the map and the per-cell list at [0xf40a0]
export function fn44752(g) {
  const m = g.m;
  // FUN_00044781: +6 = 8 * set bits of all previous records
  let ebx = 0;
  for (let n = 0, ebp = S(0x17aa58); n < 0x14; n++, ebp += 0x8a) {
    m.w32(ebp + 6, ebx);
    for (let ax = 0; ax < 0x400; ax++) if (areaBit(g, ebp, ax)) ebx = (ebx + 8) >>> 0;
  }
  g.setb(0xff34a, 1);
  for (let n = 0, ebp = S(0x17aa58); n < 0x14; n++, ebp += 0x8a) buildArea(g, ebp);
  g.setb(0xff34a, 0);
}
export const buildBaseAreas = fn44752;

// FUN_00044cbc: bit `ax` of the area bitmap of record `esi` (MSB first)
export function areaBit(g, esi, ax) {
  return (g.m.u8(esi + 0xa + (u16(ax) >>> 3)) & (0x80 >>> (ax & 7))) !== 0;
}

// FUN_000447b2
export function buildArea(g, ebp) {
  const m = g.m;
  g.setb(0x10cbf9, 5);
  g.setd(0x1ebf68, ebp);
  // FUN_000448bb
  if (g.b(0xff34a) !== 0) {
    const d = (ebp - S(0x17aa58)) & 0xffff;
    g.setb(0xff34b, Math.floor(d / 0x8a));
    let ecx = m.u32(ebp + 0x90);
    if (ebp === S(0x17b496)) ecx = 0x9c38;
    ecx = (ecx - m.u32(ebp + 6)) >>> 0;
    if (ecx !== 0) {
      const edi = (m.u32(ebp + 6) + g.d(0xf40a0)) >>> 0;
      m.fill(edi, (ecx >>> 1) * 2, 0xff);
    }
  }
  g.setd(0xf40a4, m.u32(ebp + 6));
  let ax = m.u16(ebp);
  g.setw(0xf3e93, ax);
  const bx0 = m.u16(ebp + 2);
  g.setw(0xf3e95, bx0);
  let edi = PLANE0 + u16(((bx0 & 0xfff0) << 3) + (ax >>> 4));
  let bx = bx0;
  g.setw(0xf3e93, g.w(0xf3e93) + 0x200);
  g.setw(0xf3e95, g.w(0xf3e95) + 0x200);
  let cx = 0;
  for (;;) {
    if (areaBit(g, ebp, cx)) {
      areaListEntry(g, edi, ebp);
      let [dl, dh, cl] = areaTile(g, cx, edi, ebp);
      areaEdges(g, edi, cl);
      dl = u8(dl + 0x14);
      dh = u8((dh & 0x80) + 0x12);
      for (let p = edi; ;) {
        p += 0x80;
        if (s8(cl) < 1) break;
        const d = cl === 1 ? u8(dl + 0x14) : dl;
        if (cl === 1) dl = d;
        m.w8(p, dl);
        m.w8(p + 0x4000, dh);
        cl = u8(cl - 1);
      }
    }
    edi++;
    cx = u16(cx + 1);
    ax = u16(ax + 0x10);
    if (ax < g.w(0xf3e93)) continue;
    ax = u16(ax - 0x200);
    edi += 0x60;
    bx = u16(bx + 0x10);
    if (bx < g.w(0xf3e95)) continue;
    return;
  }
}

// FUN_0004487e: append (cell, owner, area index, rand&15) to the list at [0xf40a0]+[0xf40a4]
function areaListEntry(g, edi, ebp) {
  const m = g.m;
  if (g.b(0xff34a) === 0) return;
  const ebx = (g.d(0xf40a4) + g.d(0xf40a0)) >>> 0;
  m.w32(ebx, edi);
  m.w8(ebx + 5, m.u8(ebp + 5));
  m.w8(ebx + 4, g.b(0xff34b));
  m.w8(ebx + 6, rand(g, 0x448aa) & 0xf);
  g.setd(0xf40a4, g.d(0xf40a4) + 8);
}

// find the list entry of cell `edi` (LOOP over at most 5000 entries)
function findEntry(g, ebp, edi) {
  const m = g.m;
  const base = g.d(0xf40a0);
  let ebx = m.u32(ebp + 6);
  for (let ecx = 0x1388; ecx > 0; ecx--) {
    if (edi === m.u32((ebx + base) >>> 0)) break;
    ebx = (ebx + 8) >>> 0;
  }
  return (ebx + base) >>> 0;
}

// FUN_00044b54: base tile of area cell `cx` from its 4 neighbours; returns [DL, DH, CL]
function areaTile(g, cx, edi, ebp) {
  const m = g.m;
  let bl = 0xf;
  if (s16(cx) >= 0x20 && areaBit(g, ebp, cx - 0x20)) bl &= 0xe;
  if ((cx & 0x1f) !== 0x1f && areaBit(g, ebp, cx + 1)) bl &= 0xd;
  if (s16(cx) <= 0x3e0 && areaBit(g, ebp, cx + 0x20)) bl &= 0xb;
  if (cx & 0x1f && areaBit(g, ebp, cx - 1)) bl &= 7;
  const h = m.u8(ebp + 4);
  if (bl === 0) {
    const e = findEntry(g, ebp, edi);
    const dx = m.u16(S(0xd7a3b) + m.u8(e + 6) * 2);
    const dl = dx & 0xff;
    const dh = u8((dx >>> 8) + h);
    m.w8(edi, dl);
    m.w8(edi + 0x4000, dh);
    return [dl, dh, h];
  }
  findEntry(g, ebp, edi); // the entry's flags are masked to 0 (AND DL,6; MOV DL,0)
  let dx = m.u16(S(0xd7a5b) + ((bl << 3) & 0xff));
  m.w8(edi, dx & 0xff);
  const dh = u8((dx >>> 8) + h);
  m.w8(edi + 0x4000, dh);
  dx = (dx & 0xff) | (dh << 8);
  const ch = dh & 0x80;
  const dlIs = (a) => (dx & 0xff) === g.b(a);
  if (dlIs(0xd79f1) && ch === g.b(0xd79f2)) dx = g.w(0xd79df);
  if (dlIs(0xd79d5) && ch === g.b(0xd79d6)) dx = g.w(0xd79c3);
  if (dlIs(0xd79d7) && ch === g.b(0xd79d8)) dx = g.w(0xd79c5);
  if (dlIs(0xd79cd)) dx = g.w(0xd79bb);
  else if (dlIs(0xd79d3)) dx = g.w(0xd79c1);
  else if (dlIs(0xd79d9)) dx = g.w(0xd79c7);
  return [dx & 0xff, dx >>> 8, h];
}

// FUN_00044907: wall/edge tiles in the `cl` cells below area cell `edi`
function areaEdges(g, edi, cl) {
  const m = g.m;
  let dx = m.u8(edi) | ((m.u8(edi + 0x4000) & 0x7f) << 8);
  if (dx !== 0xc && dx !== 0xe && dx !== 0x10 && (m.u8(edi + 0x4001) & 0x7f) === 0x12) {
    dx = edgeTile(g, edi, g.w(0xd79f9));
    m.w8(edi + 1, dx & 0xff);
    m.w8(edi + 0x4001, dx >>> 8);
    m.w8(edi + 0x4001, m.u8(edi + 0x4001) | 0x12);
  }
  for (;;) {
    edi += 0x80;
    if (areaBlocked(g, edi)) { cl = u8(cl - 1); continue; }
    if (s8(cl) < 1) return;
    if (cl === 1) {
      const ax = g.w(0xd79fd);
      m.w8(edi + 1, ax & 0xff);
      m.w8(edi + 0x4001, ax >>> 8);
      if (m.u8(edi - 0x7f) === (ax & 0xff) && m.u8(edi + 0x3f81) === ax >>> 8) {
        const a2 = g.w(0xd79fb);
        m.w8(edi - 0x7f, a2 & 0xff);
        m.w8(edi + 0x3f81, a2 >>> 8);
      }
      return;
    }
    let done = false;
    if ((m.u8(edi + 0x4001) & 0x7f) === 0x12) {
      dx = m.u8(edi - 0x7f) | ((m.u8(edi + 0x3f81) & 0x80) << 8);
      if (dx === g.w(0xd7a2b) || dx === g.w(0xd7a2d)) {
        dx = g.w(0xd7a2d) | 0x1200;
        done = true;
      }
    }
    if (!done) {
      dx = g.w(0xd79fb);
      if ((m.u8(edi + 0x4001) & 0x7f) === 0x12) dx = edgeTile(g, edi, g.w(0xd79f9)) | 0x1200;
    }
    m.w8(edi + 1, dx & 0xff);
    m.w8(edi + 0x4001, dx >>> 8);
    cl = u8(cl - 1);
  }
}

// FUN_00044a1a: replacement for the tile right of `edi` (DX unchanged when no rule matches)
function edgeTile(g, edi, dx) {
  const m = g.m;
  const ax = (m.u8(edi + 0x4001) & 0x80) << 8 | m.u8(edi + 1);
  const w = (a) => g.w(a);
  if (ax === w(0xd7a2b)) return w(0xd7a2d);
  if (ax === w(0xd7a2d)) return ax;
  if (ax === u16(w(0xd79df) + 0x14)) return w(0xd7a2b);
  if (ax === u16(w(0xd79df) + 0x28)) return w(0xd7a2d);
  if (ax === w(0xd79ff) || ax === w(0xd7a01) || ax === w(0xd7a03) || ax === w(0xd7a05)) return w(0xd79f7);
  for (const [a, r] of [[0xd7a17, 0xd79f9], [0xd7a0b, 0xd7a2b], [0xd7a1d, 0xd7a2d], [0xd7a07, 0xd7a23],
    [0xd7a19, 0xd7a27], [0xd7a0d, 0xd7a2b], [0xd7a1f, 0xd7a2d], [0xd7a09, 0xd7a25], [0xd7a1b, 0xd7a29],
    [0xd7a0f, 0xd7a2b], [0xd7a21, 0xd7a2d]]) {
    if (ax === w(a)) return w(r);
  }
  return dx;
}

// FUN_00045211: CF = cell right of `edi` is non-blocking per 0x105764, or it lies inside another
// area's bitmap (checked over that area's height)
function areaBlocked(g, edi) {
  const m = g.m;
  const t = m.u8(edi + 0x4001) & 0x7f;
  if (g.b(0x105764 + t) === 0) return true;
  let [ax0, bx0] = cellToPixel(edi + 0x4001);
  ax0 = u16(ax0 - 8);
  bx0 = u16(bx0 - 6);
  g.setw(0x1ebf64, ax0);
  g.setw(0x1ebf66, bx0);
  for (let n = 0, esi = S(0x17aa58); n < 0x14; n++, esi += 0x8a) {
    if (esi === g.d(0x1ebf68)) continue;
    let y = bx0;
    for (let cl = u8(m.u8(esi + 4) + 1); ;) {
      const ax = u16(ax0 - m.u16(esi));
      if (ax & 0x8000 || ax >= 0x200) break;
      const bx = u16(y - m.u16(esi + 2));
      if (bx & 0x8000 || bx >= 0x200) break;
      if (areaBit(g, esi, (ax >>> 4) + ((bx >>> 4) << 5))) {
        g.setw(0x1ebf66, bx0);
        return true;
      }
      y = u16(y - 0x10);
      g.setw(0x1ebf66, y);
      cl = u8(cl - 1);
      if (cl === 0) break;
    }
    g.setw(0x1ebf66, bx0);
  }
  return false;
}

// ---------------------------------------------------------------------------------------
// FUN_00044d22: the level's tileset-dependent tile tables (index = LEVELS.DAT byte +0x6e)
export function fn44d22(g) {
  const m = g.m;
  const set = m.u8(S(0xd2402) + ((0xf0 * g.b(0xf3d63)) & 0xffff));
  m.copy(S(0xd797d), m.u32(S(0x1338d4) + set * 4), 0xbe);
  for (const [src, dst, n] of [[0x1ebe24, 0xd7a3b, 0x10], [0x1ebe64, 0xd7a5b, 0x40], [0x1ebe04, 0x1333fa, 8]]) {
    for (let i = 0; i < n; i++) {
      const off = g.d(src + i * 4);
      g.setw(dst + i * 2, m.u16((S(0xd797d) + off) >>> 0));
    }
  }
  fn44db3(g);
}
export const loadTilesetTables = fn44d22;

// FUN_00044db3
export function fn44db3(g) {
  const m = g.m;
  const n = m.u8(S(0xd2402) + ((0xf0 * g.b(0xf3d63)) & 0xffff));
  g.setd(0x1330cd, n);
  g.setw(0x1078bc, n);
  let esi = m.u32(S(0x10787a) + n * 4);
  m.copy(S(0x10782a), esi, 0x28);
  m.copy(S(0x10785a), esi + 0x28, 0x20);
  g.setd(0x107825, g.d(0x1338e8 + n * 4));
  g.setd(0x107852, g.d(0x10784a));
  g.setd(0x107856, g.d(0x10784e));
  const words = (src, dsts) => dsts.forEach((d, i) => g.setw(d, g.w(src + i * 2)));
  words(0x1332ba + n * 16, [0x133092, 0x133094, 0x13308e, 0x133090, 0x13308a, 0x13308c]);
  words(0x13330a + n * 32, [0x133074, 0x133078, 0x133076, 0x13307a, 0x133070, 0x13307e, 0x133072, 0x133082,
    0x13307c, 0x133080, 0x133088]);
  m.copy(S(0x13cae1), S(0x13cae9) + n * 8, 8);
  g.setw(0x13be28, g.w(0x1333aa + n * 2));
  g.setw(0x13be2a, g.w(0x1333b4 + n * 2));
  g.setb(0x107dc7, g.b(0x13325b + n));
  words(0x1333be + n * 4, [0x133086, 0x133084]);
  g.setw(0x133096, g.w(0x133274 + n * 2));
  words(0x133260 + n * 4, [0x133098, 0x13309a]);
  g.setw(0x1330c0, g.w(0x1333f0 + n * 2));
  g.setw(0x1330c2, g.w(0x1333d2 + n * 2));
  words(0x13327e + n * 4, [0x1c4c93, 0x1c4c95]);
  m.copy(S(0x13cb55), S(0x13cb75) + n * 32, 32);
  words(0x133292 + n * 8, [0x1330c5, 0x1330c7, 0x1330c9, 0x1330cb]);
  // palette-dependent bytes (SVGA flag 0xff352)
  const svga = g.b(0xff352) !== 0;
  for (const [a, v, sv] of [[0x1074e2, 0xc5, 0x8c], [0x1074e8, 0xc5, 0x8c], [0x107525, 0x5f, 0xfe],
    [0x10752b, 0x5f, 0xfe], [0x107568, 0xea, 0xdf], [0x10756e, 0xea, 0xdf], [0x1075ab, 0xf9, 0x54],
    [0x1075b1, 0xf9, 0x54], [0x1075ee, 0xd4, 0x2], [0x1075f4, 0xd4, 0x2]]) {
    g.setb(a, svga ? sv : v);
  }
  m.copy(S(0x107363), g.d(0x1333dc + n * 4), 0x43);
}
