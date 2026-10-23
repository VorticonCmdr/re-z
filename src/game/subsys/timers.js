// Level-clock driven timers: commentary speech triggers, cheering/booing (static addresses).
// [0xd6a5c] is the level clock (seconds), [0xf3f68] non-zero once the level is decided.
import { S } from '../memory.js';
import { register } from '../pass.js';
import { randRange } from './fxcommon.js';
import { cover } from '../cover.js';
import { randAlt, rand } from '../core.js';
import { setTeamColours } from './control.js';
import { speechRequest, compMessage } from './speech.js';
import { randomUnusedBit } from './orders.js';
import { unitDies } from './damage.js';
import { teamGivesUp } from './fort.js';

const s32 = (v) => v | 0;
const s16 = (v) => (v << 16) >> 16;

// FUN_000452e0: territory share (percent) of team AL among the live territory records
// (64 x 0x1e bytes at 0x17de88, live = first word > 0). Counts are left in 0x10cc17/0x10cc1b.
export function teamShare(g, al) {
  const m = g.m;
  let own = 0;
  let all = 0;
  for (let i = 0; i < 0x40; i++) {
    const e = S(0x17de88) + i * 0x1e;
    if (m.s16(e) <= 0) continue;
    all++;
    if (m.u8(e + 8) === al) own++;
  }
  g.setd(0x10cc17, own);
  g.setd(0x10cc1b, all);
  if (own === 0) return 0;
  return Math.floor(((own * 100) & 0xffff) / (all & 0xffff)) & 0xffff; // MUL BX / DIV BX
}

// next unit after `start` that leads a group (+0x5c = 0xff) of team `team`, or null
function nextLeader(g, start, team) {
  const m = g.m;
  for (let ebp = start; ebp <= S(0x16dad4); ebp += 0xb8) {
    if (m.u8(ebp + 0x5c) !== 0xff) continue;
    const al = m.u8(ebp + 0x31);
    if ((al & 4) && (al & 3) === team) return ebp;
  }
  return null;
}

// FUN_000456ae: the losing commentary: a random unused phrase of 10 (mask 0x3ff, used bits
// [0x10d2bb], message words at 0x1157a7; a number above 9 counts as 0) as a computer voice message
// (FUN_000463b2), unless the level is decided; [0x134471] = 0xff
function losingCommentary(g) {
  const m = g.m;
  if (g.d(0xf3f68) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 0x3ff, g.w(0x10d2bb)); // FUN_00046086
  g.setw(0x10d2bb, used);
  const n = (bit | 0) > 9 ? 0 : bit;
  const msg = m.u16(S(0x1157a7) + n * 2);
  g.setb(0x134471, 0xff);
  if (g.b(0x13446b) !== 0) compMessage(g, msg);
}

// FUN_0004653f (EBP = the leader): the winning taunt: a random unused phrase of 7 (mask 0x7f, used
// bits [0x10d2af], phrases 0x1157f3) spoken by the leader (FUN_00043e70 mode 4); not while
// [0xf3f68], nor with speech playing in a network game
function winningTaunt(g, ebp) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [bit, used] = randomUnusedBit(g, 0x7f, g.w(0x10d2af));
  g.setw(0x10d2af, used);
  const phrase = g.m.u16(S(0x1157f3) + ((bit * 2) >>> 0));
  g.setd(0xf4174, ebp);
  speechRequest(g, 4, phrase);
}

// FUN_00045688: the commentary message 0x10 (not while [0xf3f68]; [0x134471] = 0xff); then
// FUN_00012564: the message bar [0x11eab8] = 0xdd with text 0x11edb7 and time 0x4d2 unless one runs
function commentary(g) {
  if (g.d(0xf3f68) === 0) {
    g.setb(0x134471, 0xff);
    if (g.b(0x13446b) !== 0) compMessage(g, 0x10);
  }
  if (g.d(0x11eab8) === 0) {
    g.setd(0x11eab8, 0xdd);
    g.setd(0x11eabc, S(0x11edb7)); // the relocated immediate (found by level 12's oracle comparison)
    g.setd(0x11eac0, 0x4d2);
  }
}

// FUN_0004533e crap_timer: the player is losing (share < 25%, < 12% in multiplayer)
function crapTimer(g) {
  if (g.d(0xf3f68) !== 0) return;
  const ecx = s32(g.d(0xd6a5c));
  if (ecx < 0xb4 || ecx < s32(g.d(0x10cc1f))) return;
  const share = s16(teamShare(g, g.b(0xfe91d)));
  if (share >= (g.b(0xfe91e) !== 0 ? 0xc : 0x19)) return;
  losingCommentary(g);
  g.setd(0x10cc1f, (g.d(0xd6a5c) + 0xa) >>> 0);
}

// FUN_0004539c fort_timer: the player holds >= 75%: next own group leader taunts
function fortTimer(g) {
  if (g.d(0xf3f68) !== 0) return;
  const ecx = s32(g.d(0xd6a5c));
  if (ecx < 0xb4 || ecx < s32(g.d(0x10cc23))) return;
  if (s16(teamShare(g, g.b(0xfe91d))) < 0x4b) return;
  g.setd(0x10cc23, (g.d(0xd6a5c) + 0xa) >>> 0);
  const ebp = nextLeader(g, g.d(0x10cbf1), g.b(0xfe91d));
  if (ebp === null) {
    g.setd(0x10cbf1, S(0x162e54));
    return;
  }
  g.setd(0x10cbf1, ebp + 0xb8);
  winningTaunt(g, ebp); // FUN_0004653f
}

// FUN_00045430: pending commentary every 10 s while [0x10cc4c] is set
function commentaryTimer(g) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0x10cc4c) === 0 || s32(g.d(0xd6a5c)) < s32(g.d(0x10cc48))) return;
  g.setd(0x10cc48, (g.d(0xd6a5c) + 0xa) >>> 0);
  commentary(g); // FUN_00045688, FUN_00012564
}

// FUN_0001beee wibble_near_timer: every 170 passes re-arm the "near" speech flags
function wibbleNearTimer(g) {
  const eax = g.d(0xf3f78);
  if (g.d(0x11c265) !== eax) return;
  g.setd(0x11c265, (eax + 0xaa) >>> 0);
  for (const a of [0x1cce8e, 0x11d5d0, 0x11d5cf, 0x11d5d1, 0x11d5d2]) g.setb(a, 1);
}

// FUN_00042fbc (not with a request pending, [0x1d6271] / [0x1d6275] = 0): a place for the event request: the territory record holding the
// point ([0xf3d1f], [0xf3d21]) (FUN_0009c1c5, none: nothing), then (rand & 0x3f < 4) the point + (0x40, 0x30) or a random cell of that
// territory whose four plane-1 cells are all grass / road (FUN_000430fb); the request words 0x1d6271.. (x, y, 0, 1, 2, a table, the
// same 0x10 right of it), and with [0x134ef0] = 2 and two random bits (0x20, 0x40) the flag request [0x11569b] = 1 at (AX, BX) (FUN_000859b2)
export function remarkEvent(g) {
  const m = g.m;
  if (g.b(0xfe91e) !== 0) return;
  if (g.d(0x1d6271) !== 0 || g.d(0x1d6275) !== 0) return;
  const ax0 = g.w(0xf3d1f), bx0 = g.w(0xf3d21);
  // FUN_0009c1c5: the territory (0x40 records of 0x1e bytes at 0x17de88: +0 / +2 the corner, +4 / +6 the far corner, in 16-pixel cells)
  let esi = null;
  const cx = ax0 >>> 4, cy = bx0 >>> 4;
  for (let n = 0, r = S(0x17de88); n < 0x40; n++, r += 0x1e) {
    if (m.u16(r) === 0xffff) continue;
    if (cx < m.u16(r)) continue;
    if (s16(cx) >= s16(m.u16(r + 4))) continue;
    if (cy < m.u16(r + 2)) continue;
    if (s16(cy) >= s16(m.u16(r + 6))) continue;
    esi = r;
    break;
  }
  if (esi === null) return;
  let eax, ebx;
  if ((rand(g, 0x42fff) & 0x3f) < 4) {
    eax = (ax0 + 0x40) & 0xffff;
    ebx = (bx0 + 0x30) & 0xffff;
  } else {
    const rx = randRange(g, m.u16(esi), m.u16(esi + 4));
    const ry = randRange(g, m.u16(esi + 2), m.u16(esi + 6));
    eax = (rx & 0xff) << 4;
    ebx = (ry & 0xff) << 4;
    const cell = S(0xf6910) + (eax >>> 4) + (ebx & 0xfff0) * 8; // FUN_0005f36d
    for (const o of [0x4000, 0x4001, 0x4080, 0x4081]) { // FUN_000430fb: CF = a cell that is neither grass (0) nor road (7)
      const c = m.u8(cell + o) & 0x7f;
      if (c !== 0 && c !== 7) return;
    }
  }
  cover('remarkEvent');
  g.setd(0x1d6271, eax);
  g.setd(0x1d6275, ebx);
  g.setd(0x1d6279, 0);
  g.setd(0x1d627d, 1);
  g.setd(0x1d6281, 2);
  g.setd(0x1d6285, S(0x1d62cd));
  g.setd(0x1d6289, eax + 0x10);
  g.setd(0x1d628d, ebx);
  g.setd(0x1d6291, 0);
  g.setd(0x1d6295, 1);
  g.setd(0x1d6299, 2);
  g.setd(0x1d629d, S(0x1d62a1));
  if (g.b(0x134ef0) !== 2) return;
  if ((rand(g, 0x430e0) & 0x20) !== 0x20) return;
  if ((rand(g, 0x430eb) & 0x40) !== 0x40) return;
  g.setw(0x11569c, eax); // FUN_000859b2
  g.setw(0x11569e, ebx);
  g.setb(0x11569b, 1);
}

// FUN_00042f5f: occasional random remark (single player)
function randomRemark(g) {
  if (g.b(0xfe91e) !== 0) return;
  if (g.d(0x1dc283) !== 0) {
    g.setd(0x1dc283, g.d(0x1dc283) - 1);
    return;
  }
  if (g.sb(0x115e56) > 0xf || g.sb(0x115e55) < 0x50 || g.d(0x1c5424) !== 0) return;
  if (s16(randRange(g, 0, 0x9c4)) > 0x2a) return;
  remarkEvent(g); // 0x42fab: FUN_00042fbc
  g.setd(0x1dc283, 0x2710);
}

// FUN_0004551d make_all_robots_cheer: one group leader of team [0x10cc2f] per pass
function cheer(g) {
  if (s32(g.d(0xf3f68)) >= 0xa9) return;
  if (s32(g.d(0x10cc27)) <= 0 || g.sb(0x1dccdf) <= 0 || g.d(0x10cc02) !== 0) return;
  const ebp = nextLeader(g, g.d(0x10cc2b), g.b(0x10cc2f));
  if (ebp === null) {
    g.setd(0x10cc27, 0xffffffff);
    return;
  }
  g.setd(0x10cc2b, ebp + 0xb8);
  teamSpeech(g, ebp, 0x3f, 0x10d2b1, 0x115801); // FUN_00046596
  g.setb(0x1dccdf, g.b(0x1dccdf) - 1);
}

// FUN_00046596 (cheer: mask 0x3f, used bits 0x10d2b1, phrases 0x115801) / FUN_00046604 (boo: 0x7f,
// 0x10d2b3, 0x11580d): unless speech is busy, a random unused phrase (FUN_00046086) spoken by
// the leader `ebp` (FUN_00043e70 mode 4 with [0xf3f68] = 0 for the call, [0x129d94] = 2)
function teamSpeech(g, ebp, mask, used, phrases) {
  if (g.d(0x10cc12) !== 0 && g.d(0x10cc02) !== 0) return;
  const [eax, bits] = randomUnusedBit(g, mask, g.w(used));
  g.setw(used, bits);
  const bx = g.w(phrases + ((eax + eax) >>> 0));
  g.setd(0xf4174, ebp);
  const saved = g.d(0xf3f68);
  g.setd(0xf3f68, 0);
  g.setd(0x129d94, 2);
  speechRequest(g, 4, bx);
  g.setd(0xf3f68, saved);
}

// FUN_000455cf make_all_robots_boo
function boo(g) {
  if (s32(g.d(0xf3f68)) >= 0xa9) return;
  if (s32(g.d(0x10cc30)) <= 0) return;
  g.setb(0x1dccde, g.b(0x1dccde) - 1);
  if (!(g.b(0x1dccde) & 0x80)) return;
  // 0x455fe: every 0x12 passes the losing team's units go (FUN_000134b2), then the unit at the
  // boo pointer [0x10cc34] dies when it is an active leader (whatever its team), and the next
  // leader of team [0x10cc38] from there boos (FUN_00046604)
  g.setb(0x1dccde, 0x11);
  teamGivesUp(g, g.d(0x1e02bd));
  if (g.d(0x10cc02) !== 0) return;
  const m = g.m;
  let ebp = g.d(0x10cc34);
  if (m.u8(ebp + 0x5c) === 0xff && (m.u8(ebp + 0x31) & 4) && g.b(0xfe91e) === 0) {
    unitDies(g, ebp); // FUN_000604cc
    ebp = g.d(0x10cc34);
  }
  const l = nextLeader(g, ebp, g.b(0x10cc38));
  if (l === null) {
    g.setd(0x10cc30, 0xffffffff);
    return;
  }
  g.setd(0x10cc34, l + 0xb8);
  teamSpeech(g, l, 0x7f, 0x10d2b3, 0x11580d); // FUN_00046604
}

register(0x4533e, crapTimer);
register(0x4539c, fortTimer);
register(0x45430, commentaryTimer);
register(0x1beee, wibbleNearTimer);
register(0x42f5f, randomRemark);
register(0x4551d, cheer);
register(0x455cf, boo);

// FUN_000672c5 calc_territory_percents: shares of teams 0..3 into 0x115e55..0x115e58
function calcTerritoryPercents(g) {
  for (let t = 0; t < 4; t++) g.setb(0x115e55 + t, teamShare(g, t) & 0xff);
}

// FUN_000438d0 set_team_colours: translated in control.js (shared playfield colour model)

// FUN_00043e0d set_distortion_level: radio distortion from the damage of the unit at [0xf416c]
function setDistortionLevel(g) {
  const m = g.m;
  const clear = () => { for (const a of [0x129daf, 0x129dae, 0x129db0, 0x129db1, 0x129db2]) g.setb(a, 0); };
  const ebx = g.d(0xf416c);
  // EBX at the exit (MOV EBX,[0xf416c]; MOV BL,0xe for the DIV): later steps up to the keyboard
  // dispatch of the tail leave it, and FUN_00069a31 (deselect) passes it to the speech request
  // (src/game/subsys/orders.js deselect) [oracle: EBX constant from 0x1738e to 0x179e9 in the
  // passes checked]; with [0xf3f68] set it is a register of an earlier step: unknown (null)
  g.ebx43e0d = g.d(0xf3f68) !== 0 ? null : ebx === 0 ? 0 : ((ebx & 0xffffff00) | 0xe) >>> 0;
  if (g.d(0xf3f68) !== 0 || ebx === 0) { clear(); return; } // FUN_00044269
  const lvl = Math.floor(m.u8(ebx + 0x10) / 0xe) & 0xff;
  if (lvl === 0) { clear(); return; }
  if (lvl < 0xa) { // FUN_0002d6df
    const src = S(0x129e13) + lvl * 5;
    [0x129daf, 0x129dae, 0x129db0, 0x129db1, 0x129db2].forEach((a, i) => g.setb(a, m.u8(src + i)));
  }
  // FUN_000441b5: the speaking unit [0xf4174] (or its group leader)
  let ebp = g.d(0xf4174);
  let ok = ebp !== 0 && (m.u8(ebp + 0x31) & 4);
  if (ok && m.u8(ebp + 0x5c) !== 0) {
    const esi = S(0x1857a4) + ((0x48 * m.u8(ebp + 0x5d)) & 0xffff);
    if (m.u8(esi + 0x12) === 0 || m.u8(esi + 0x13) === 0xff) ok = false;
    else ebp = S(0x162e54) + ((0xb8 * m.u8(esi + 0x13)) & 0xffff);
  }
  if (!ok) { g.setd(0xf4174, 0); return; }
  if (!(m.u8(ebp + 0x31) & 4) || g.w(0x10cc02) !== 0) return;
  if ((randAlt(g) & 0x1f) !== 0) return;
  speechRequest(g, 4, 0x63); // 0x43e64: the distorted radio message (FUN_00043e70)
}

register(0x672c5, calcTerritoryPercents);
register(0x438d0, setTeamColours); // control.js
register(0x43e0d, setDistortionLevel);
