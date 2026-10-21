// F1..F5 (0x18793, 0x187ac, 0x187de, 0x187c5, 0x187f4; F3 is also the bottom bar's button
// FUN_0004cc8a, through [0x10cbf8] = 1): step through the player's units of one kind (F1 kind
// 0, 3, 0xf or 0x10 robots, F2 kind 1, F4 kind 2, F5 the leaders of armed groups) or his
// buildings (F3), nearest to the point [0x11d6f7] / [0x11d6fb] first: the next one is selected
// (FUN_00069200) or, for a building, centred and its panel opened. A list is built again when
// its flag is set (by the others, and every 170 passes by FUN_0001beee). Static addresses.
import { S } from '../memory.js';
import { selectUnit, unlock } from './orders.js';
import { centreOnBuilding, openPanel } from './building.js';

const UNITS = 0x162e54;

// FUN_0001bede: the "near" timer restarts 170 passes from now
function nearTimer(g) {
  g.setd(0x11c265, (g.d(0xf3f78) + 0xaa) >>> 0);
}

// FUN_000963ff: the replay recorder's event (only while recording)
function recordEvent(g) {
  if (g.b(0x1a4709) === 1) g.unsupported(0x96408, 'replay recording of an F-key event');
}

// FUN_00026940
function closePanelIfOpen(g, closePanel) {
  if (g.d(0x11eab4) !== 0) closePanel(g);
}

// the squared distance of (x, y) from [0x11d6f7] / [0x11d6fb]: each term IMUL AX (DX:AX), the
// two 32-bit products added
function dist2(g, x, y) {
  const sq = (v) => {
    const ax = ((v - g.d(0x11d6f7)) << 16) >> 16;
    return Math.imul(ax, ax) >>> 0; // DX:AX of IMUL AX, as one dword
  };
  const sy = (v) => {
    const ax = ((v - g.d(0x11d6fb)) << 16) >> 16;
    return Math.imul(ax, ax) >>> 0;
  };
  return (sq(x) + sy(y)) | 0;
}

// the list builders FUN_0001b5f5 / 1b799 / 1b920 / 1baa7 / 1bc72: entries (record, distance)
// at `base`; [0x11d6ff] = count; `cur` := base, `end` := after the last, `flag` := 0; no entry:
// `cur` = -1; then bubble passes (count passes of count - 1 compares; JL keeps, else swap)
function buildList(g, base, cur, end, flag, records) {
  const m = g.m;
  g.setb(0x11d6ff, 0);
  let edi = S(base);
  for (const [rec, d] of records) {
    m.w32(edi, rec);
    m.w32(edi + 4, d >>> 0);
    g.setb(0x11d6ff, g.b(0x11d6ff) + 1);
    edi += 8;
  }
  g.setd(cur, S(base));
  g.setb(flag, 0);
  g.setd(end, edi);
  const n = g.b(0x11d6ff);
  if (n === 1) return;
  if (n === 0) { g.setd(cur, 0xffffffff); return; }
  for (let cl = n; cl > 0; cl--) {
    let esi = S(base);
    for (let ch = (n - 1) & 0xff; ; ) {
      if (!(m.s32(esi + 4) < m.s32(esi + 0xc))) {
        const d = m.u32(esi + 0xc); m.w32(esi + 0xc, m.u32(esi + 4)); m.w32(esi + 4, d);
        const r = m.u32(esi + 8); m.w32(esi + 8, m.u32(esi)); m.w32(esi, r);
      }
      esi += 8;
      ch = (ch - 1) & 0xff;
      if (ch === 0) break;
    }
  }
}

// the player's units passing `test` (owner bits = [0xfe91d], +0x31 bit 2 set)
function ownUnits(g, test) {
  const m = g.m;
  const out = [];
  for (let i = 0, u = S(UNITS); i < 0xf0; i++, u += 0xb8) {
    if ((m.u8(u + 0x31) & 3) !== g.b(0xfe91d)) continue;
    if ((m.u8(u + 0x31) & 4) === 0) continue;
    if (!test(u)) continue;
    out.push([u, dist2(g, m.u16(u + 0x2c), m.u16(u + 0x2e))]);
  }
  return out;
}
const kindIs = (g, kinds) => (u) => g.m.s8(u + 0x5c) < 0 && kinds.includes(g.m.u8(u + 0x79));

// FUN_0001bc72: leaders (+0x67 bit 7) of groups not listed yet (0x1e01c1 per group)
function leaders(g) {
  const m = g.m;
  g.setd(0x1c5436, 0);
  m.fill(S(0x1e01c1), 0xf0, 0xff); // FUN_0001bddf
  return ownUnits(g, (u) => {
    if ((m.u8(u + 0x67) & 0x80) === 0) return false;
    const al = m.u8(u + 0x5d);
    if (al === 0xff || m.u8(S(0x1e01c1) + al) === 0) return false; // FUN_0001bdf5: CF
    m.w8(S(0x1e01c1) + al, 0);
    g.setd(0x1c5436, g.d(0x1c5436) + 1);
    return true;
  });
}

// FUN_0001baa7: the player's buildings (not type 8; type 0 only with +0x22; owner record not
// -1, owner team not 4 (neutral), +0x1c != 0)
function buildings(g) {
  const m = g.m;
  const out = [];
  for (let i = 0, b = S(0x17c0d8); i < 0x23; i++, b += 0x50) {
    const t = m.u8(b + 4);
    if (t === 0xff || t === 8) continue;
    if (t === 0 && m.u32(b + 0x22) === 0) continue;
    const o = m.u32(b + 0x1e);
    if (o === 0xffffffff) continue;
    const team = m.u8(o + 8);
    if (team === 4 || (team & 3) !== g.b(0xfe91d)) continue;
    if (m.u16(b + 0x1c) === 0) continue;
    out.push([b, dist2(g, m.u16(b), m.u16(b + 2))]);
  }
  return out;
}

// the unit number of record EAX for FUN_00069200: (EAX - units) / 0xb8 + 1 when inside, else
// the low byte of the difference + 1 (DIV BL skipped)
function unitNumber(eax, limit) {
  let d = (eax - S(UNITS)) | 0;
  if (d > 0 && d < limit) d = Math.floor(d / 0xb8) & 0xff; // AL = quotient (AH = remainder, masked)
  return ((d & 0xff) + 1) >>> 0;
}

const shiftDown = (g) => {
  const edi = g.d(0xf4158);
  return (g.m.u8(edi + S(0xc00ec)) | g.m.u8(edi + S(0xc00ed))) !== 0;
};

// one unit-list key (FUN_0001b6f3 F1, FUN_0001b87a F2, FUN_0001ba01 F4)
function unitKey(g, { flag, build, cur, end, base, others }) {
  if (g.d(0xf3f68) !== 0 || shiftDown(g)) return;
  if (g.b(flag) !== 0) build();
  const ebp = g.d(cur);
  if (ebp === 0xffffffff) return;
  for (const a of [0x1cce8e, ...others]) g.setb(a, 1);
  selectUnit(g, unitNumber(g.m.u32(ebp), 0xb800));
  let edi = (g.d(cur) + 8) >>> 0;
  if (g.d(end) === edi) edi = S(base);
  g.setd(cur, edi);
}

const F1 = (g) => ({
  flag: 0x11d5cf, cur: 0x11d700, end: 0x11d704, base: 0x1c544d, others: [0x11d5d1, 0x11d5d2, 0x11d5d0, 0x11d5d3],
  build: () => buildList(g, 0x1c544d, 0x11d700, 0x11d704, 0x11d5cf, ownUnits(g, kindIs(g, [0, 3, 0xf, 0x10]))),
});
const F2 = (g) => ({
  flag: 0x11d5d1, cur: 0x11d708, end: 0x11d70c, base: 0x1c724d, others: [0x11d5d2, 0x11d5cf, 0x11d5d0, 0x11d5d3],
  build: () => buildList(g, 0x1c724d, 0x11d708, 0x11d70c, 0x11d5d1, ownUnits(g, kindIs(g, [1]))),
});
const F4 = (g) => ({
  flag: 0x11d5d0, cur: 0x11d710, end: 0x11d718, base: 0x1c904d, others: [0x11d5d2, 0x11d5cf, 0x11d5d3, 0x11d5d1],
  build: () => buildList(g, 0x1c904d, 0x11d710, 0x11d718, 0x11d5d0, ownUnits(g, kindIs(g, [2]))),
});

// FUN_0001bbb7 (F3, the bottom bar's button): the next building: centred, its panel opened
function buildingKey(g) {
  if (g.d(0xf3f68) !== 0 || shiftDown(g)) return;
  if (g.b(0x11d5d2) !== 0) buildList(g, 0x1ccc4d, 0x11d714, 0x11d71c, 0x11d5d2, buildings(g));
  for (const a of [0x1cce8e, 0x11d5d1, 0x11d5cf, 0x11d5d0, 0x11d5d3]) g.setb(a, 1);
  const p = g.d(0x11d714);
  if (p === 0xffffffff) return;
  const ebp = g.m.u32(p);
  g.setd(0x11eab4, ebp);
  g.setb(0x11ed82, 0);
  g.setb(0x11ed83, 0);
  recordEvent(g);
  centreOnBuilding(g, ebp); // FUN_000686d4
  g.setw(0xf3ce3, g.w(0xf3ce3) - 0x40);
  g.setw(0xf3ce5, g.w(0xf3ce5) - 0x20);
  openPanel(g, ebp); // FUN_00025c29
  unlock(g); // FUN_00067945
  let edi = (g.d(0x11d714) + 8) >>> 0;
  if (g.d(0x11d71c) === edi) edi = S(0x1ccc4d);
  g.setd(0x11d714, edi);
}

// FUN_0001be0f (F5): the next leader of an armed group (only while still such a leader)
function leaderKey(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0x1cd2f6) !== 0) { g.unsupported(0x1be20, 'F5 with [0x1cd2f6] (EDI unset: JMP 0x1bed2)'); return; }
  if (shiftDown(g)) return;
  if (g.b(0x11d5d3) !== 0) buildList(g, 0x1cae4d, 0x11d720, 0x11d724, 0x11d5d3, leaders(g));
  const ebp = g.d(0x11d720);
  if (ebp === 0xffffffff) return;
  const m = g.m;
  const eax = m.u32(ebp);
  for (const a of [0x1cce8e, 0x11d5d1, 0x11d5d2, 0x11d5d0, 0x11d5cf]) g.setb(a, 1);
  if ((m.u8(eax + 0x31) & 3) === g.b(0xfe91d) && (m.u8(eax + 0x31) & 4) !== 0 && (m.u8(eax + 0x67) & 0x80) !== 0) {
    const d = (eax - S(UNITS)) | 0;
    if (d >= 0) selectUnit(g, unitNumber(eax, 0xac80)); // JS: skipped
  }
  let edi = (g.d(0x11d720) + 8) >>> 0;
  if (g.d(0x11d724) === edi) edi = S(0x1cae4d);
  g.setd(0x11d720, edi);
}

// the F-key commands (0x18793..0x18803); `closePanel` FUN_00026950; `record`: F5 through
// FUN_00018808 (the panel button) also calls the recorder FUN_000963ff
export function fKey(g, n, closePanel, record = false) {
  nearTimer(g);
  if (n === 3) {
    g.setb(0x10cbf8, 0);
    buildingKey(g);
    return;
  }
  if (n === 5) {
    leaderKey(g);
    closePanelIfOpen(g, closePanel);
    if (record) recordEvent(g);
    return;
  }
  unitKey(g, (n === 1 ? F1 : n === 2 ? F2 : F4)(g));
  closePanelIfOpen(g, closePanel);
  recordEvent(g);
}
