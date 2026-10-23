// Fort effects: damage effects of the four forts (do_fort_fx) and the fort capture/destruction
// sequence (do_fort_sequence). Damage to units, unit deaths, building transfer and the
// end-of-level sequence are unit/game logic of other modules: they stop with unsupported.
import { S } from '../memory.js';
import { rand, randAlt } from '../core.js';
import { register } from '../pass.js';
import { CODE_CALLBACKS, randEax, spriteRoom, s16 } from './fxcommon.js';
import { playSample, stopChannel, nearView } from './sound.js';
import { spawnStationary } from './critters.js';
import { spawnParticles, spawnDebris } from './particles.js';
import { blast } from './blast.js';
import { unitDies } from './damage.js';
import { buildingAt } from './unitsprites.js';
import { closePanel } from './building.js';
import { issueCommand, setOrderCursor } from './orders.js';

// FUN_0002c251: rising smoke at (AX, BX) (stationary effect with two follow-up stages)
export function smoke(g, ax, bx) {
  ax &= 0xffff;
  bx &= 0xffff;
  g.setw(0xf3e93, (randAlt(g) & 3) + 0xb4d);
  g.setw(0xf3e95, 1);
  g.setw(0xf3e97, 0xffff);
  g.setw(0xf3e99, 0xa);
  g.setd(0xf40c0, S(0x2c30a));
  g.setb(0x11f0d6, 1);
  spawnStationary(g, { ax, bx: (bx + 0x18) & 0xffff, cl: 0x7f, ch: 0xec, dl: 1, dh: 1 });
}
CODE_CALLBACKS.set(0x2c30a, (g, { ax, bx }) => {
  g.setw(0xf3e93, (g.w(0x11f0d0) - 0xb4d + 0xb66) & 0xffff);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0xffff);
  g.setw(0xf3e99, 4);
  g.setd(0xf40c0, S(0x2c369));
  g.setb(0x11f0d6, 2);
  spawnStationary(g, { ax: (ax - 8) & 0xffff, bx: (bx - 0x10) & 0xffff, cl: 0x7f, ch: 0xec, dl: 1, dh: 1 });
});
CODE_CALLBACKS.set(0x2c369, (g, { ax, bx, dl }) => {
  g.setw(0xf3e93, 0xb6b);
  g.setw(0xf3e95, 0);
  g.setw(0xf3e97, 0xc);
  g.setw(0xf3e99, (dl + 0x10) & 0xff);
  g.setb(0x11f0d6, 2);
  spawnStationary(g, { ax, bx, cl: 0, ch: 0xe2, dl: 1, dh: dl });
});

// ---------------------------------------------------------------- do_fort_fx 0x83850
// Per fort a table of 50 x 0x12-byte effect records: +0 x (0xffff ends the table), +2 y,
// +8 sprite base, +0xa damage threshold (negative = explodes, -2 = only at full loss),
// +0xc frame, +0xd frame count, +0xe flags (1 loop, 2 active, 4 finished), +0xf/+0x10 delay.
export function doFortFx(g) {
  const forts = [[0x16f5b8, 0xf3d2b], [0x16f93c, 0xf3d2f], [0x16fcc0, 0xf3d33], [0x170044, 0xf3d37]];
  for (const [tab, hp] of forts) fortFx(g, S(tab), (g.w(hp + 2) - g.w(hp)) & 0xffff);
}

// FUN_00082b15: AX = damage taken by the fort
function fortFx(g, edi, ax) {
  const m = g.m;
  g.setw(0x13c952, ax);
  for (let cx = 0x32; cx > 0; cx--, edi += 0x12) {
    if (m.u16(edi) === 0xffff) return;
    const lost = g.w(0x13c952);
    const fl = m.u8(edi + 0xe);
    if (fl & 4) continue;
    if (fl & 2) {
      const x = m.u16(edi), y = m.u16(edi + 2);
      const spr = (m.u16(edi + 8) + m.u8(edi + 0xc)) & 0xffff;
      g.setd(0xf40c0, edi);
      const sx = s16(x - g.w(0xf3f60));
      const sy = s16(y - g.w(0xf3f64));
      if (sx >= -0x20 && sx < g.sw(0xf4104) && sy > -0x20 && sy < g.sw(0xf4108)) {
        const p = g.d(0xf4010);
        if (spriteRoom(g, p)) {
          m.w16(p, sx & 0xffff);
          m.w16(p + 2, sy & 0xffff);
          m.w16(p + 4, spr);
          m.w8(p + 6, 0);
          m.w8(p + 7, 0);
          g.setd(0xf4010, p + 8);
        }
      }
      if (spr === 0x6f6 && (randAlt(g) & 0x1f) === 0) {
        const e = g.d(0xf40c0);
        smoke(g, m.u16(e) + 5, m.u16(e + 2));
      }
      const d = (m.u8(edi + 0xf) - 1) & 0xff;
      m.w8(edi + 0xf, d);
      if (d !== 0) continue;
      m.w8(edi + 0xf, m.u8(edi + 0x10));
      const f = (m.u8(edi + 0xc) + 1) & 0xff;
      m.w8(edi + 0xc, f);
      if (m.u8(edi + 0xd) !== f) continue;
      if (m.u8(edi + 0xe) & 1) m.w8(edi + 0xc, 0);
      else m.w8(edi + 0xe, m.u8(edi + 0xe) | 4);
      continue;
    }
    let bx = m.u16(edi + 0xa);
    let c = cx;
    if (bx === 0xfffe) {
      if (lost !== 0xfffe) continue;
      c = 0;
    }
    if (bx & 0x8000) {
      bx = -bx & 0xffff;
      c = 1;
    }
    m.w8(edi + 0xe, m.u8(edi + 0xe) & 0xfd);
    if (bx > lost) continue;
    m.w8(edi + 0xe, m.u8(edi + 0xe) | 2);
    if (c !== 1) continue;
    g.unsupported(0x82c83, 'fort effect explosion damage at a point (FUN_00082e0c: unit/building damage)');
  }
}

// 0x6b734: expiry of a fort debris particle (0x6af43): the explosion sample once per pass when AX,
// BX (the particle loop's registers) are near the view (FUN_00082d00), a blast of 0x32 at the
// particle's position (FUN_00085003 with [0x13c967] = 1), debris particles (FUN_0006a7f5, 2 / 4 /
// 8 / 16 by detail), the particle freed. Only AX of a landing is modelled (src/game/subsys/
// particles.js): with AX outside the view's x range CF is certain; otherwise gated.
CODE_CALLBACKS.set(0x6b734, (g, { ebp, ax, bx }) => {
  const m = g.m;
  if (ax === null || ax === undefined) { g.unsupported(0x6b734, 'fort debris expiry by its life: AX/BX of the particle loop unknown'); return; }
  if (nearView(g, ax, bx) && g.b(0x107dc8) === 0) { // 0x6b739: FUN_00082d00 CLC; the sample 1 once per pass
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 1));
    g.setb(0x107dc8, 1);
  }
  const pos = () => [(m.u16(ebp + 6) + g.w(0x1398c0)) & 0xffff, (m.u16(ebp + 8) + g.w(0x1398c2)) & 0xffff];
  let [x, y] = pos();
  g.setb(0x13c967, 1);
  blast(g, x, y, 0x32, ebp); // FUN_00085003
  g.setb(0x13c967, 0);
  [x, y] = pos();
  g.setw(0xf3d47, x - 0x9a);
  g.setw(0xf3d49, y - 0x50);
  g.setb(0xff32f, 0);
  g.setb(0xff32e, 0);
  g.setb(0xff32d, 4);
  g.setw(0xf3ebf, 0xfa);
  spawnDebris(g, detail(g, [2, 4, 8, 0x10])); // FUN_0006a7f5
  m.w16(ebp, 0xfc18);
});

// ---------------------------------------------------------------- do_fort_sequence 0x1267b
// Up to 4 running sequences, 0x14-byte records at 0x10d4d4: +0 step (0xffffffff = none),
// +4 new owner, +8 fort. The step counter runs in 0xf3f68 (0x10d441, 0xfe933 per sequence).
export function doFortSequence(g) {
  const save = [g.d(0xf3f68), g.d(0x10d441), g.b(0xfe933)];
  let esi = S(0x10d4d4);
  for (let n = 4; n > 0; n--, esi += 0x14) {
    if (g.m.u32(esi) === 0xffffffff) continue;
    g.setb(0xfe933, g.m.u8(esi + 8));
    g.setd(0xf3f68, g.m.u32(esi));
    g.setd(0x10d441, g.m.u32(esi + 4));
    const done = fortSequenceStep(g);
    g.m.w32(esi, g.d(0xf3f68));
    if (!done) continue;
    g.m.w32(esi, 0xffffffff);
    if (g.b(0xfe91e) === 0) {
      // 0x126d8: ESP = [0xf4034], [0x1d5b05] = 1, JMP 0x1a3a5 (the level end). The epilogue that
      // restores the three globals is skipped: they keep this sequence's values. The main loop
      // stops here (src/game/pass.js runPass returns the level end).
      g.setb(0x1d5b05, 1);
      g.levelEnd = { levelEnd: 0x1a3a5, from: 0x126d8 };
      return;
    }
    g.unsupported(0x126eb, 'multiplayer fort sequence end');
  }
  g.setb(0xfe933, save[2]);
  g.setd(0x10d441, save[1]);
  g.setd(0xf3f68, save[0]);
}

// ---------------------------------------------------------------- a fort taken
// Fort n (1..4) belongs to team n - 1; [0x10d43c + n] is its state (0 none, 1 standing, 2 taken)
// and its corner the word pair FORT_POS[n] (copied from 0x1dcce0.. at every loop head).
const FORT_POS = [0, 0xf3d1f, 0xf3d1b, 0xf3d23, 0xf3d27];

// FUN_00012ca0: CF = no new fort sequence may start (single player: one is running)
function sequenceBusy(g) {
  if (g.b(0xfe91e) === 0) return g.d(0xf3f68) !== 0;
  return !(g.sw(0x10d436) >= 2);
}

// FUN_00026940: close the building box (FUN_00026950 with [0x11eab4] set; PUSHAD: EAX kept)
function closeBuildingBox(g) {
  if (g.d(0x11eab4) === 0) return;
  closePanel(g); // FUN_00026950 (src/game/subsys/building.js) [static]
}

// FUN_00012832 / 12935 / 12a3a / 12b38: fort n taken by team EAX (a unit of that team on a fort
// cell, FUN_000781f5; EAX = 4 from check_movable 0x1a286 when the fort's team has no units):
// [0x10d441] = EAX (the new owner), the fort sequence starts (FUN_00012726)
export function fortTaken(g, n, eax) {
  if (sequenceBusy(g)) return;
  const st = g.b(0x10d43c + n);
  if (st === 0 || st === 2) return;
  if (n >= 3) g.setb(0xff37c + n, 0xff);
  closeBuildingBox(g);
  if (n === 2) g.setb(0xff37e, 0xff);
  g.setd(0x10d441, eax);
  g.setb(0xfe933, n);
  g.setd(0xf3f68, 1);
  g.setb(0x10d43c + n, 2);
  if (n === 1) g.setb(0xff37d, 0xff);
  if (g.b(0xfe91d) === n - 1) {
    closeBuildingBox(g);
    g.setb(0x13529f, 0);
    g.setb(0x1d62fa, 1);
  }
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x1289c + (n - 1) * 0x103, 'multiplayer fort taken (0x1d5b8e list, FUN_0002b5e4)'); return; }
  const ax = g.w(FORT_POS[n]), bx = g.w(FORT_POS[n] + 2);
  fortGround(g, ax, n === 2 ? bx + 0x10 : bx); // FUN_00012c61
  // CALL 0x12830: RET
  fortVisibility(g, n - 1); // FUN_0004f696
  fortBuildingGone(g, ax, bx); // FUN_00012c39
  startSequence(g); // FUN_00012726
  if (!sequenceBusy(g)) g.setd(0xf3f68, 0);
}

// FUN_00012c61: the fort's ground (11 rows of 10 cells of plane 1 from (AX, BX - 0x20)): class
// 0x10 becomes 0x13 (bit 7 kept)
function fortGround(g, ax, bx) {
  const m = g.m;
  let edi = S(0xf6910) + ((ax & 0xffff) >>> 4) + (((bx - 0x20) & 0xfff0) << 3) + 0x4000;
  for (let r = 0; r < 0xb; r++, edi += 0x80) {
    for (let c = 0; c < 0xa; c++) {
      const v = m.u8(edi + c);
      if ((v & 0x7f) === 0x10) m.w8(edi + c, (v & 0x80) | 0x13);
    }
  }
}

// FUN_0004f696: AL = the fort's team: 0xff into the column 0x3e + team of 24 tables (two sets of
// twelve: 0x105fda.. for every team, 0x106ee8.. for teams 0 / 2, 0x10703c.. for teams 1 / 3)
function fortVisibility(g, al) {
  const col = [0x3e, 0x3f, 0x40, 0x41][al];
  if (col === undefined) { g.unsupported(0x4f696, `fort team ${al}`); return; }
  const a = [0x105fda, 0x10601e, 0x106062, 0x1060a6, 0x106d94, 0x106dd8, 0x106e1c, 0x106e60, 0x1066fa, 0x10673e, 0x106782, 0x1067c6];
  const b = col === 0x3e || col === 0x40
    ? [0x106ee8, 0x106f2c, 0x106f70, 0x106fb4, 0x10684e, 0x106892, 0x1068d6, 0x10691a, 0x10612e, 0x106172, 0x1061b6, 0x1061fa]
    : [0x10703c, 0x107080, 0x1070c4, 0x107108, 0x1069a2, 0x1069e6, 0x106a2a, 0x106a6e, 0x106282, 0x1062c6, 0x10630a, 0x10634e];
  for (const t of b) g.setb(t + col, 0xff);
  for (const t of a) g.setb(t + col, 0xff);
}

// FUN_00012c39: the building at (AX + 0x10, BX + 0x10) (FUN_00028e6e with forts, [0x13ad0c] = 1)
// gets type 0xff
function fortBuildingGone(g, ax, bx) {
  g.setb(0x13ad0c, 1);
  const hit = buildingAt(g, (ax + 0x10) & 0xffff, (bx + 0x10) & 0xffff, false);
  g.setb(0x13ad0c, 0);
  if (hit) g.m.w8(g.d(0xf4154) + 4, 0xff);
}

// FUN_00012726: a free record of 0x10d4d4 gets step 1, the owner and the fort; in single player
// [0xf3f68] stays 1 (the saved globals are dropped); without a free record (FUN_0001279d CF)
// the saved globals come back
function startSequence(g) {
  const save = [g.d(0xf3f68), g.d(0x10d441), g.b(0xfe933)];
  let esi = S(0x10d4d4);
  for (let n = 4; n > 0; n--, esi += 0x14) {
    if (g.m.u32(esi) !== 0xffffffff) continue;
    g.m.w8(esi + 8, g.b(0xfe933));
    g.m.w32(esi, 1);
    g.m.w32(esi + 4, g.d(0x10d441));
    if (g.b(0xfe91e) === 0) { g.setd(0xf3f68, 1); return; }
    break;
  }
  g.setd(0xf3f68, save[0]);
  g.setd(0x10d441, save[1]);
  g.setb(0xfe933, save[2]);
}

// FUN_000781f5 (terrain classes 0x64, 0x65, 0x6f, 0x70: the forts' cells): a unit of another team
// on a standing fort takes it. Returns AL = 0.
export function fortCell(g, ebp, al) {
  if (ebp === S(0x16dad4)) return;
  const ah = g.m.u8(ebp + 0x31) & 3;
  const n = al === 0x64 ? 1 : al === 0x6f ? 3 : al === 0x70 ? 4 : 2;
  if (g.b(0x10d43c + n) === 0) return;
  if (ah === n - 1) return;
  fortTaken(g, n, ah);
}

// FUN_000229b5: stop every sample channel
function stopAllSamples(g) {
  if (g.d(0x11de54) === 0) return;
  for (let i = 0; (i | 0) < (g.d(0x11de82) | 0); i++) {
    g.setd(0x10cc06, i === 0 ? 0x11 : 0x1100);
    stopChannel(g, i);
  }
}

// FUN_000454f3 / FUN_000455a5: start the "cheer" / "boo" of team AL
function startCheer(g, al) {
  if (g.d(0x10cc27) !== 0) return;
  g.setb(0x1dccdf, 0xa);
  g.setb(0x10cc2f, al);
  g.setd(0x10cc2b, S(0x162e54));
  g.setd(0x10cc27, 1);
}
function startBoo(g, al) {
  if (g.d(0x10cc30) !== 0) return;
  g.setb(0x10cc38, al);
  g.setd(0x10cc34, S(0x162e54));
  g.setd(0x10cc30, 1);
  g.setb(0x1dccde, 1);
}

// FUN_0001a820: team EAX lost its fort: all its units die
function teamDefeated(g, eax) {
  if (g.b(0x10d439 + eax) === 0) {
    g.setb(0x10d44c, 0);
    return;
  }
  g.setb(0x10d44c, 1);
  g.setb(0x10d439 + eax, 0);
  g.setw(0x10d436, g.w(0x10d436) - 1);
  if (g.w(0x10d436) === 1) g.setd(0xff37d, 0xffffffff);
  let ebp = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, ebp += 0xb8) {
    const ah = g.m.u8(ebp + 0x31);
    if (!(ah & 4) || (ah & 3) !== (eax & 0xff)) continue;
    unitDies(g, ebp); // FUN_000604cc (with [0x10d44c] = 1)
  }
  g.setb(0x10d44c, 0);
}

// FUN_000134b2 (the boo, timers.js): the units of team EAX lose: with +0x67 bit 7 they die, the
// others get command 0xf8 (FUN_00046a75 with [0x134e88] = [0x1436c4] = 1; [0xf4048] = the unit's
// index as a word: DIV CL, SUB AH,AH)
export function teamGivesUp(g, eax) {
  if (g.b(0x10d439 + eax) === 0) {
    g.setb(0x10d44c, 0);
    return;
  }
  g.setb(0x10d44c, 1);
  const m = g.m;
  let ebp = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, ebp += 0xb8) {
    const ah = m.u8(ebp + 0x31);
    if (!(ah & 4) || (ah & 3) !== (eax & 0xff)) continue;
    if (m.u8(ebp + 0x67) & 0x80) { unitDies(g, ebp); continue; }
    g.setb(0xff210, 0xf8);
    g.setw(0xf4048, (((ebp - S(0x162e54)) & 0xffff) / 0xb8) & 0xff);
    g.setb(0x134e88, 1);
    g.setb(0x1436c4, 1);
    issueCommand(g); // FUN_00046a75
    g.setb(0x1436c4, 0);
    g.setb(0x134e88, 0);
  }
  g.setb(0x10d44c, 0);
}

// FUN_00063fa7: every active unit (not a gun, +0x79 = 2) of a team other than ESI & 3 inside the
// box (EAX..ECX, EBX..EDX) gets the move order (command 1, extra 3, FUN_00046a75 with [0x134e88] =
// 1) to the box's middle x and y + 0x12c (EBP != 0) or y - 0x12c, the order cursor 0xabb
// (FUN_00069dbe)
function clearFortArea(g, eax, ebx, ecx, edx, esi, ebp) {
  const m = g.m;
  eax &= 0xffff; ebx &= 0xffff; ecx &= 0xffff; edx &= 0xffff; esi &= 0xffff;
  g.setd(0xf4138, eax);
  g.setd(0xf413c, ebx);
  g.setd(0xf4140, ecx);
  g.setd(0xf4144, edx);
  g.setd(0xf4134, esi);
  g.setw(0x1396bd, 0);
  g.setw(0x1396bf, ebp !== 0 ? 0x12c : 0xfed4);
  g.setw(0x1396bd, (((ecx - eax) & 0xffff) >>> 1) & 0xffff); // SUB ECX,EAX; SHR ECX,1; MOV [..],CX
  g.setw(0x1396bd, (g.w(0x1396bd) + eax) & 0xffff);
  g.setw(0x1396bf, (g.w(0x1396bf) + ebx) & 0xffff);
  let u = S(0x162e54);
  for (let n = 0xf0; n > 0; n--, u += 0xb8) {
    if (!(m.u8(u + 0x31) & 4)) continue;
    const x = m.u16(u + 0x2c), y = m.u16(u + 0x2e);
    if (x < eax || x > ecx || y < ebx || y > edx) continue;
    if ((esi & 3) === (m.u8(u + 0x31) & 3)) continue;
    if (m.u8(u + 0x79) === 2) continue;
    g.setd(0xf4048, u);
    g.setw(0xf3e0f, g.w(0x1396bd));
    g.setw(0xf3e11, g.w(0x1396bf));
    g.setw(0xf3e13, 3);
    g.setb(0xff210, 1);
    setOrderCursor(g, u, 0xabb); // FUN_00069dbe
    g.setb(0x134e88, 1);
    issueCommand(g); // FUN_00046a75
    g.setb(0x134e88, 0);
  }
}

// FUN_00012d99: camera target of the fort of team [0xfe91d]
export function fortCamera(g) {
  g.setw(0xf3ce7, g.w(0xf3f60));
  g.setw(0xf3ce9, g.w(0xf3f64));
  const pos = { 0: 0xf3d1f, 2: 0xf3d23, 3: 0xf3d27 }[g.b(0xfe91d)] ?? 0xf3d1b;
  let ax = (g.w(pos) - 0x40) & 0xffff;
  let bx = (g.w(pos + 2) - 0x20) & 0xffff;
  if (g.b(0xff352) !== 0) {
    ax = (ax - 0xa0) & 0xffff;
    bx = (bx - 0x64) & 0xffff;
  }
  g.setw(0xf3ce3, ax);
  g.setw(0xf3ce5, bx);
}

// FUN_00067945: drop the unit selection 0xf3ce1
function dropSelection(g) {
  if (g.w(0xf3ce1) === 0) return;
  const m = g.m;
  const ebp = S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
  if (!(m.s8(ebp + 0x5c) > 0)) {
    const a = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    m.w8(a + 9, m.u8(a + 9) & 0xfd);
  }
  g.setb(0xfe984, 0);
  g.setw(0xf3dcd, 0);
  g.setw(0xf3ce1, 0);
  g.setb(0xfe92b, 0);
  if (g.w(0xf3de9) !== 0) g.setw(0xf3de9, 0); // FUN_00067a4c -> FUN_00067a1d
}

// sample 1 near (AX, BX) once per pass (0x107dc8)
function boomSound(g, ax, bx) {
  if (!nearView(g, ax, bx) || g.b(0x107dc8) !== 0) return;
  g.setb(0x134471, 0xff);
  if (g.b(0x13446b) !== 0) g.setb(0x134471, playSample(g, 1));
  g.setb(0x107dc8, 1);
}

const detail = (g, v) => [v[0], v[1], v[2]][g.b(0xff36d)] ?? v[3];

// FUN_00013017: one pass of a fort sequence; returns CF (sequence finished)
function fortSequenceStep(g) {
  if (g.d(0xf3f68) === 0) return false;
  g.setd(0xf3f68, g.d(0xf3f68) + 1);
  const fort = g.b(0xfe933);
  if (g.d(0xf3f68) === 2) {
    stopAllSamples(g);
    if (((g.b(0xfe91d) + 1) & 0xff) === fort) startBoo(g, g.b(0xfe91d));
    else {
      if (g.b(0xfe91e) !== 0 && g.w(0x10d436) > 2) {
        // no cheer
      } else startCheer(g, g.b(0xfe91d));
    }
  }
  const team = fort === 1 ? 0 : fort === 2 ? 1 : fort === 3 ? 2 : 3;
  g.setd(0x1e02bd, team);
  if (g.b(0xfe91e) !== 0) g.unsupported(0x130bc, 'multiplayer fort transfer (0x1a820, 0x1a747)');
  if (team === 1) teamDefeated(g, team);
  const pos = { 2: 0xf3d1b, 3: 0xf3d23, 4: 0xf3d27 }[fort] ?? 0xf3d1f;
  let ax = g.w(pos), bx = g.w(pos + 2);
  const step = g.d(0xf3f68);
  if (step === 2) {
    dropSelection(g);
    g.setb(0xff370, 0xff);
    const saved = g.b(0xfe91d);
    g.setb(0xfe91d, (fort - 1) & 0xff);
    fortCamera(g);
    g.setb(0xfe91d, saved);
    return false;
  }
  if (step === 3) {
    // 0x13495: the other teams' units in the fort area run away (FUN_00063fa7; EBP = 1 for fort 2)
    clearFortArea(g, ax, bx, (ax + 0xa0) & 0xffff, (bx + 0xa0) & 0xffff, g.d(0x1e02bd), fort === 2 ? 1 : 0);
    return false;
  }
  if (step === 0xf) {
    g.setb(0x11d5d2, 1);
    boomSound(g, ax, bx);
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setw(0xf3ebf, 0x1d9);
    g.setb(0xff342, 7);
    for (let n = detail(g, [4, 6, 8, 0xc]); n > 0; n--) {
      const r1 = randEax(g, 0x132d8);
      const r2 = randEax(g, 0x132df);
      let dl = r1 & 0x1f, dh = (r1 >> 8) & 0x3f;
      const x = (((dl + dh) & 0xff) + ax + 0x20 - 0xa0) & 0xffff;
      const y = (bx + (r2 & 0x3f) + 0x10 - 0x5c) & 0xffff;
      g.setw(0xf3d47, x);
      g.setw(0xf3d49, y);
      g.setd(0xf409c, S(0x6ba50)); // FUN_0006ba41
      spawnParticles(g, 1);
    }
    return false;
  }
  if (step === 0x10) {
    boomSound(g, ax, bx);
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setb(0xff342, 0xb);
    g.setw(0xf3ebf, 0x69c);
    for (let n = detail(g, [8, 0xc, 0x10, 0x18]); n > 0; n--) {
      const r = rand(g, 0x133c0) & 0x301;
      g.setw(0xf3ebf, g.w(0x10d524 + (((r & 0xff) + (r >> 8)) & 0xff) * 2));
      const yb = (bx + (randEax(g, 0x133dd) & 0x7f)) & 0xffff;
      const xa = (ax + (randEax(g, 0x133e7) & 0x7f)) & 0xffff;
      // FUN_00013474
      g.setw(0xf3d47, xa - 0xa0);
      g.setw(0xf3d49, yb - 0x5c);
      g.setd(0xf409c, S(0x6af43)); // FUN_0006af34
      spawnParticles(g, 1);
    }
    g.setb(0xff32f, 0);
    g.setb(0xff32d, 0xc);
    g.setb(0xff32e, 0);
    g.setb(0xff342, 0);
    g.setw(0xf3ebf, [0x4d2, 0x4d6, 0x4de][fort - 1] ?? 0x4e2);
    g.setw(0xf3d47, ax - 0x53);
    g.setw(0xf3d49, bx - 0x3b);
    g.setd(0xf409c, S(0x6af43));
    spawnParticles(g, 1);
    return false;
  }
  if (step === 0x11) {
    const e = (fort - 1) >>> 0;
    if (g.b(0xfe91e) === 0 || g.sw(0x10d436) < 2) g.setb(0x1d5b05, 1);
    g.setb(0x10d43d + e, 0);
    g.setb(0x10d439 + e, 0);
    g.setb(0xfe932, fort);
    g.setb(0x11d634, 0x14);
    g.setb(0x11d635, 0xff);
    return false;
  }
  if (step === 0xaa) {
    if (g.b(0xfe91e) !== 0 && g.sw(0x10d436) >= 2) g.unsupported(0x13194, 'multiplayer fort sequence end');
    g.setb(0x1d5b05, 1);
    return true;
  }
  return false;
}

register(0x83850, doFortFx);
register(0x1267b, doFortSequence);
