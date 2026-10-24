// Music mood controller (main-loop step 0x16ef9 -> FUN_0004591d) and its helpers.
// Static addresses in comments. The controller picks the music "mood" from the danger
// around the forts and the level progress: [0xd7968] is the current mood (1..5, 7 = enemy
// near our fort, 8 = our units near the enemy fort), [0x115ea6] a countdown before the
// same mood draws a new track, [0x13454b] the mood the level-progress table asks for.
// A new track is requested through FUN_000231a8 (memory only, or a Miles call).
import { compMessage } from './speech.js';
import { S } from '../memory.js';
import { randAlt } from '../core.js';
import { randAltEax } from './fxcommon.js';
import { register } from '../pass.js';
import { cover } from '../cover.js';

// FUN_00045ca1: squared distance (32-bit wrap) of (eax, ebx) to (ecx, edx); the x term is
// left in [0xf40c0] first, then the sum.
function dist2(g, eax, ebx, ecx, edx) {
  const dx = (eax - ecx) | 0;
  g.setd(0xf40c0, Math.imul(dx, dx) >>> 0);
  const dy = (ebx - edx) | 0;
  const s = (g.d(0xf40c0) + Math.imul(dy, dy)) >>> 0;
  g.setd(0xf40c0, s);
  return s;
}

// FUN_00045cc6: is an active unit of team `cl` within squared distance `edx` of (ax, bx)?
// Returns CF (true = found). The arguments are kept in 0x134472/74/76/77.
function teamNear(g, ax, bx, cl, edx) {
  const m = g.m;
  g.setw(0x134472, ax);
  g.setw(0x134474, bx);
  g.setb(0x134476, cl);
  g.setd(0x134477, edx);
  let edi = S(0x162e54);
  for (let n = 0; n < 0xf0; n++, edi += 0xb8) {
    if (!(m.u8(edi + 0x31) & 4)) continue;
    if ((m.u8(edi + 0x31) & 3) !== g.b(0x134476)) continue;
    const d = dist2(g, m.u16(edi + 0x2c), m.u16(edi + 0x2e), g.w(0x134472), g.w(0x134474));
    if ((g.d(0x134477) | 0) >= (d | 0)) return true;
  }
  return false;
}

// FUN_00045688
function fn45688(g) {
  if (g.d(0xf3f68) !== 0) return;
  g.setb(0x134471, 0xff);
  if (g.b(0x13446b) !== 0) compMessage(g, 0x10); // 0x456a7: EAX = 0x10
}

// FUN_00012564
function fn12564(g) {
  if (g.d(0x11eab8) !== 0) return;
  g.setd(0x11eab8, 0xdd);
  g.setd(0x11eabc, S(0x11edb7)); // relocated immediate
  g.setd(0x11eac0, 0x4d2);
}

// FUN_00045469: first "our units near the enemy fort" notice
function attackNotice(g) {
  g.setd(0x10cc48, (g.d(0xd6a5c) + 0xa) >>> 0);
  fn45688(g);
  fn12564(g);
}

// FUN_000231a8 (Watcom C): request music track `edx` of sequence `eax`; ebx != 0 sends it
// to the Miles driver at once (FUN_000a3d39), otherwise it is queued in 0x1e489a.
export function requestTrack(g, eax, edx, ebx) {
  if (g.d(0x11de5c) === 0) return;
  if (g.d(0x1e0fbc + Math.imul(eax, 0xc)) === 0) return;
  g.setd(0x11de7c, 0);
  if ((edx | 0) < 0 || (edx | 0) > 0x7f) return;
  if (ebx !== 0) {
    g.unsupported(0x23201, 'FUN_000a3d39 (Miles sequence call, immediate track change)');
    return;
  }
  g.setb(0x1e489a, edx);
  g.setd(0x11de7c, 1);
}

// danger table: [base, mask] for mood 7 (0x134458/0x13445c) and 8 (0x134460/0x134464)
function dangerTrack(g, mood) {
  g.setb(0xd7968, mood);
  g.setd(0x115ea6, 0xff);
  const r = randAltEax(g); // all of EAX is masked
  const [base, mask] = mood === 7 ? [0x134458, 0x13445c] : [0x134460, 0x134464];
  return ((r & g.d(mask)) + g.d(base)) >>> 0;
}

// FUN_0004591d
export function musicMood(g) {
  g.dangerNotice = false;
  if (g.d(0xf3f68) !== 0) return;
  if (g.b(0x134469) !== 0 && g.w(0x11d767) !== 0) {
    g.setw(0x11d767, g.w(0x11d767) - 1);
    return;
  }
  if (g.b(0xfe91e) !== 0) {
    g.unsupported(0x4594e, 'multiplayer music mood (FUN_00045d35 / FUN_00045da4)');
    return;
  }
  const r = g.d(0x13447b + g.b(0xf3d63) * 4);
  const edx = Math.imul(r, r) >>> 0; // MUL EAX: low dword
  let track;
  if (teamNear(g, (g.w(0xf3d1b) + 0x50) & 0xffff, (g.w(0xf3d1d) + 0x50) & 0xffff, 0, edx)) {
    // 0x45ab9: a team-0 unit near fort 0
    if (g.b(0xd7968) === 7) return countdown(g, 'danger');
    if (g.sb(0xd7968) < 6) return progressMood(g, true);
    track = dangerTrack(g, 7);
  } else {
    const r2 = g.d(0x13447b + g.b(0xf3d63) * 4);
    const edx2 = Math.imul(r2, r2) >>> 0;
    if (!teamNear(g, (g.w(0xf3d1f) + 0x50) & 0xffff, (g.w(0xf3d21) + 0x50) & 0xffff, 1, edx2)) {
      return progressMood(g, false);
    }
    // 0x45b31: a team-1 unit near fort 1
    if (g.b(0x10cc4c) === 0) {
      g.setb(0x10cc4c, 1);
      attackNotice(g);
      g.dangerNotice = true;
    }
    if (g.b(0xd7968) === 8) return countdown(g, 'danger');
    if (g.sb(0xd7968) < 6) return progressMood(g, true);
    track = dangerTrack(g, 8);
  }
  startTrack(g, track);
}

// 0x45b88 (or 0x45c2f directly when `direct`): mood from the level progress [0xd6a58]
function progressMood(g, direct) {
  let esi;
  let mood;
  if (direct) {
    esi = 0x1343f8;
    mood = 7;
  } else {
    g.setb(0x10cc4c, 0);
    const ax = g.sw(0xd6a58);
    const high = g.sb(0xd7968) >= 7;
    if (ax >= 5) [esi, mood] = [0x1343f8, 7];
    else if (ax === 3 || high) [esi, mood] = [0x134418, 4];
    else if (ax >= 4) [esi, mood] = [0x134408, 5];
    else if (ax >= 2) [esi, mood] = [0x134428, 3];
    else if (ax >= 1) [esi, mood] = [0x134438, 2];
    else [esi, mood] = [0x134448, 1];
  }
  g.setb(0x13454b, mood);
  if (g.b(0xd7968) === mood) return countdown(g, esi);
  newTrack(g, esi, mood);
}

// 0x45c48: new track of the mood's 16-entry table at `esi`
function newTrack(g, esi, mood) {
  g.setd(0x115ea6, 0xff);
  g.setb(0xd7968, mood);
  const eax = randAlt(g) & 0xf;
  startTrack(g, g.m.u8(S(esi) + eax));
}

// 0x45c62
function startTrack(g, edx) {
  const ebx = g.b(0x13454c) !== 0 ? 0xffffffff : 0;
  g.setd(0xd7969, edx);
  requestTrack(g, 0, edx, ebx);
  g.setb(0x11d767, 1);
}

// 0x45c8f: same mood; when the countdown runs out a new track of the same table follows
function countdown(g, esi) {
  const v = (g.d(0x115ea6) - 1) >>> 0;
  g.setd(0x115ea6, v);
  if (v !== 0) return;
  g.setb(0x10cc4c, 0);
  if (esi === 'danger') {
    // entered from 0x45ab9/0x45b46: AL is the low byte of the last distance and ESI the
    // caller's register (leaked from the main loop)
    // [oracle: level 1, ESI = 0x166 at every entry of FUN_0004591d over 300 passes; AL = the low
    // byte of the squared distance (EAX after FUN_00045cc6's hit)] The mood byte 0xd7968 becomes
    // that AL and the table is read at ESI + (rand & 0xf) in low memory.
    // right after the attack notice (0x45b3a CALL 0x45469) EAX is the notice's [0xd6a5c] + 0xa
    // (FUN_00045688 pushes / pops it, FUN_00012564 leaves it) and ESI is still the caller's:
    // FUN_000463b2 / FUN_000238b3 keep ESI [static]
    const al = g.dangerNotice ? (g.d(0xd6a5c) + 0xa) & 0xff : g.d(0xf40c0) & 0xff;
    if (g.dangerNotice) cover('dangerNoticeExpiry');
    g.setd(0x115ea6, 0xff);
    g.setb(0xd7968, al);
    const eax = randAlt(g) & 0xf;
    startTrack(g, g.m.u8(0x166 + eax));
    return;
  }
  newTrack(g, esi, g.b(0x13454b));
}

register(0x4591d, musicMood);
