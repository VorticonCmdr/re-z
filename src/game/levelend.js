// The end of a level by the game (static addresses): 0x1a3a5, where do_fort_sequence's last step
// (0xaa) jumps after resetting ESP, with its single-player branches: the enemy fort taken (the
// film between levels, the results screen FUN_000894d8, the level number advanced and JMP 0x55cec
// = New Game for the next level; after level 20 the two end films and the new-game loop head)
// and the own fort taken (gated: the defeat film and the mission report FUN_0008967a).
//
// Frame-stepped (src/game/flow.js): the fades, the films and the results screen's wait yield per
// frame. levelEndFrames returns { next: true } for JMP 0x55cec (src/game/bootlevel.js
// nextLevelFrames then runs New Game and the level set-up) or { exit: 0x13ae4, code } for the
// new-game loop head (as the player's way out, src/game/bootlevel.js restartLevelFrames).
import { S } from './memory.js';
import { cstr } from './crt.js';
import * as screen from './screen.js';
import * as snd from './sound.js';
import * as sys from './boot-sys.js';
import * as jv from './jv.js';
import { dos } from './dos.js';
import { selectDir, fileExists, openFile, readWhole, closeSprites, freeTemp } from './files.js';
import { applyPendingInput } from './input.js';
import { writeOptions } from './boot-main.js';
import { keyCheck48d64, registerHotspot } from './subsys/control.js';
import { IMPL, inkey } from './pass.js';
import { digits69cfe } from './subsys/draw.js';
import { pointerSaveUnder } from './subsys/present.js';

const planet = (g, level) => g.b(0xd2402 + ((0xf0 * level) & 0xffff));

// FUN_00089abe: ECX seconds -> EAX minutes, EBX seconds, ECX hours (16-bit DIVs of CX; the high
// words of EAX and ECX are ECX's)
export function clock89abe(ecx) {
  const hi = (ecx & 0xffff0000) >>> 0;
  const ax = ecx & 0xffff;
  const hours = Math.floor(ax / 0xe10);
  const rem = ax % 0xe10;
  return { eax: (hi | Math.floor(rem / 0x3c)) >>> 0, ebx: rem % 0x3c, ecx: (hi | hours) >>> 0 };
}

// 0x1a3a5 (single player)
export function* levelEndFrames(g) {
  g.setb(0x1d5f4c, 0);
  snd.fadeSequence(g, 0, 2); // FUN_0002340e
  snd.fn229b5(g);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  pointerOff(g);
  g.setb(0xfe976, 0);
  screen.fn69f5b(g);
  if (g.b(0xfe91e) !== 0) { g.unsupported(0x1a3ec, 'multiplayer level end (FUN_00088b36)'); return null; }
  if (((g.b(0xfe91d) + 1) & 0xff) === g.b(0xfe933)) return yield* defeatFrames(g);
  // 0x1a4f7: the enemy fort taken
  yield* screen.fn825e4Frames(g, 0x300);
  g.setd(0x1d6300, 0xffffffff);
  const level = g.b(0xf3d63);
  if (level !== 0x14) {
    const bl = planet(g, level);
    g.setb(0x1e02b2, bl);
    const eax = (g.d(0x1dfc85) + 1) & 3;
    g.setd(0x1dfc85, eax);
    if (g.b(0x10cdd5) !== 0xff) g.setb(0x10cdd5, g.b(0x10cdd5) + 1); // the replayed level advances too
    const cl = planet(g, (level + 1) & 0xff);
    if (cl !== g.b(0x1e02b2)) yield* jv.playCutsceneFrames(g, 0, g.b(0x1e02b2), 3);
    else yield* jv.playCutsceneFrames(g, eax, bl, 1);
  }
  if (g.b(0x1cd2f6) !== 0) { g.unsupported(0x1a717, 'demo level end'); return null; }
  snd.startMusic(g, 3); // FUN_000457cf
  snd.stopMusic(g); // FUN_0004587a
  yield* resultsFrames(g); // FUN_000894d8
  yield* screen.fn825e4Frames(g, 0x300);
  if (g.b(0xf3d63) === 0x14) { // 0x1a661: the end films
    yield* jv.playCutsceneFrames(g, 1, 2, 3);
    yield* jv.playCutsceneFrames(g, 3, 3, 3);
    return exitTo(g, 0x2f);
  }
  if (g.b(0x10d40e) !== 0 || g.b(0xff381) === 0) return exitTo(g, 0x30);
  const bl = planet(g, g.b(0xf3d63));
  g.setb(0x1e02b2, bl);
  g.setb(0xf3d63, g.b(0xf3d63) + 1);
  if (planet(g, g.b(0xf3d63)) === bl) yield* jv.playCutsceneFrames(g, (g.b(0xf3d63) - 1) & 3, bl, 2);
  else yield* jv.playCutsceneFrames(g, 1, bl, 3);
  return { next: true }; // JMP 0x55cec
}

// 0x1a432: the own fort taken. The defeat film (FUN_0008a630 with EAX = [0x1dfc81] + 1 & 3, the
// planet, ECX 0), music 4, the mission report FUN_0008967a: retry (CLC) -> with [0xff381] JMP
// 0x55cec = New Game with the same level ([0xf3d63] unchanged); quit (STC) or no [0xff381] -> code
// 0x2e, [0x10d40e] -> code 0x30, JMP 0x13ae4.
function* defeatFrames(g) {
  yield* screen.fn825e4Frames(g, 0x300);
  const time = g.d(0xd6a5c);
  g.setd(0xf4138, time);
  // FUN_00089abe's minutes (AND EAX,3) are pushed and overwritten before use
  const bl = planet(g, g.b(0xf3d63));
  const eax = (g.d(0x1dfc81) + 1) & 3;
  g.setd(0x1d6300, time);
  g.setd(0x1dfc81, eax);
  yield* jv.playCutsceneFrames(g, eax, bl, 0);
  if (g.b(0x1cd2f6) !== 0) { g.unsupported(0x1a717, 'demo level end'); return null; }
  snd.startMusic(g, 4); // FUN_000457cf
  snd.stopMusic(g); // FUN_0004587a
  const quit = yield* reportFrames(g); // FUN_0008967a
  if (quit) return exitTo(g, 0x2e);
  if (g.b(0x10d40e) !== 0) return exitTo(g, 0x30);
  if (g.b(0xff381) !== 0) return { next: true, retry: true }; // JMP 0x55cec
  return exitTo(g, 0x2e);
}

// The films 0x1a3a5 will play (FUN_0008a630 arguments [eax, ebx, ecx]) for the level end the game is
// at, in order, mirroring levelEndFrames: the host loads them before the level end runs (the file
// layer is synchronous). Empty with Scenes off.
export function levelEndFilmArgs(g) {
  if (g.b(0x1402ac) === 0 || g.b(0xfe91e) !== 0) return [];
  const level = g.b(0xf3d63);
  if (((g.b(0xfe91d) + 1) & 0xff) === g.b(0xfe933)) return [[(g.d(0x1dfc81) + 1) & 3, planet(g, level), 0]];
  const out = [];
  const bl = planet(g, level);
  if (level !== 0x14) {
    if (planet(g, (level + 1) & 0xff) !== bl) out.push([0, bl, 3]);
    else out.push([(g.d(0x1dfc85) + 1) & 3, bl, 1]);
  }
  if (level === 0x14) out.push([1, 2, 3], [3, 3, 3]);
  else if (g.b(0x10d40e) === 0 && g.b(0xff381) !== 0) {
    const next = level + 1;
    if (planet(g, next) === bl) out.push([(next - 1) & 3, bl, 2]);
    else out.push([1, bl, 3]);
  }
  return out;
}

// the base names of the film files for levelEndFilmArgs (jv.js cutsceneName's table walk; its
// scratch words are restored)
export function levelEndFilmFiles(g) {
  const keep = [[0x1402a4, 4], [0x1402e0, 0x40], [0x1cd2b1, 1], [0x1cd8fe, 1]].map(([a, n]) => [a, g.m.get(S(a), n).slice()]);
  const names = [];
  for (const [eax, ebx, ecx] of levelEndFilmArgs(g)) {
    jv.cutsceneName(g, eax, ebx, ecx);
    const full = cstr(g.m, S(0x1402e0));
    names.push(full.replace(/^.*[\\/]/, '').toUpperCase());
  }
  for (const [a, b] of keep) g.m.set(S(a), b);
  return names;
}

// MOV [0x11598d],code; JMP 0x13ae4 (the new-game loop head, without the teardown 0x892cf)
function exitTo(g, code) {
  g.setd(0x11598d, code);
  return { exit: 0x13ae4, code };
}

// CALL [0xf433c] (0x812b7) after FUN_000229b5 and FUN_000485ad: AX is FUN_000229b5's loop index
// (the channel count [0x11de82]), as at FUN_00017ee0 (src/game/subsys/leave.js); BX matters only
// when AX equals the saved pointer x
function pointerOff(g) {
  if (g.d(0x11de54) === 0) { g.unsupported(0x229c3, 'sound off: EAX at CALL [0xf433c] is the caller\'s'); return; }
  const ax = g.d(0x11de82) & 0xffff;
  if (g.b(0xfe976) !== 0 && ax === g.w(0xf3da1)) { g.unsupported(0x81319, 'pointer x equal to the channel count: BX needed'); return; }
  const t = g.d(0xf433c) - 0x20f000;
  if (t !== 0x812b7) { g.unsupported(0xf433c, `pointer save-under entry 0x${t.toString(16)}`); return; }
  pointerSaveUnder(g, ax, 0);
}

// ---- the results screen FUN_000894d8 ----------------------------------------------------------

export function* resultsFrames(g) {
  const saved = g.b(0xff352);
  g.setw(0xf4104, 0x140);
  g.setw(0xf4108, 0xc8);
  g.setw(0xf3db7, 0);
  g.setw(0xf3d5f, 0);
  g.setw(0xf3d61, 0);
  screen.fn56359(g);
  g.setb(0xf3e93, 0);
  screen.fn81c84(g);
  g.setw(0xf4104, 0x140);
  g.setw(0xf4108, 0xc8);
  g.setb(0xfe974, 0);
  g.setb(0xfe976, 0);
  screen.fn82682(g);
  const t = clock89abe(g.d(0xd6a5c));
  const score = score8a2d6(g, g.d(0xd6a50), g.d(0xd6a54), t.eax, t.ebx);
  g.setw(0xd6a5a, score & 0xffff);
  picture88c12(g);
  rank8a252(g, g.d(0xd6a50), g.d(0xd6a54), g.d(0xd6a5c));
  // MUL byte [level] with EAX = 0xf0, LEA ESI,[EAX + 0xd2394]; then REP STOSB (not MOVSB): the
  // 0x14 bytes at 0x13d772 are filled with AL, the low byte of the product
  g.m.fill(S(0x13d772), 0x14, (0xf0 * g.b(0xf3d63)) & 0xff);
  const esi = g.d(0x14111c);
  const w = screen.fn89f60(g, esi);
  screen.fn89c6e(g, (0xa0 - ((w & 0xffff) >>> 1)) & 0xffff, 4, esi);
  lines89b62(g);
  numbers89ba1(g);
  clockText89a2f(g, 0xe0, 0x46, g.d(0xd6a5c));
  yield 'swap'; // CALL [0xf4348] with EAX = 0
  screen.callPtr(g, 0xf4348, 0);
  screen.fn8162e(g);
  yield* screen.fn82505Frames(g, S(0x1b3af0), 0x100);
  if (g.b(0x10d40e) !== 0) {
    screen.fn485ad(g, 0x2bc);
  } else {
    // 0x89617: until a key or a mouse button (no frame wait in the loop: one host frame per
    // iteration, src/game/flow.js) [host]
    for (;;) {
      applyPendingInput(g); // the host's key and mouse interrupts since the last iteration
      keyCheck48d64(g);
      if (inkey(g) !== null) break;
      mouseStatus6edff(g);
      if (g.b(0xfe968) & 3) break;
      yield 'poll';
    }
    writeOptions(g); // FUN_0001eae4
    const c = clock89abe(g.d(0xd6a5c));
    bestTime8a5cc(g, g.w(0xd6a5a), c.eax, c.ebx, g.d(0x115e60));
  }
  snd.fadeSequence(g, 0, 2);
  g.m.w16((g.d(0xf4158) + S(0xc00f0)) >>> 0, 0);
  g.setb(0xff352, saved);
}

// ---- the mission report FUN_0008967a (single player) -------------------------------------------
// The defeat's screen: the planet's report picture (FUN_00088d23), the title [0x141120], the lines
// [0x141118] and numbers 0x119042, the level time, the two buttons (sprites 0x1941/0x1942 at x 2 /
// 0x7a and 0x1945/0x1946 at 0xa0 / 0x118, y 0xa3; hot spots 0x13d7b3 with the button widths of
// the language [0x10d44b]), then a loop with a frame swap: R or the right button retries (CLC), Q
// or the left button gives up (STC). Returns true for STC.
function* reportFrames(g) {
  const saved = g.b(0xff352);
  g.setw(0xf4104, 0x140);
  g.setw(0xf4108, 0xc8);
  screen.fn56359(g);
  g.setb(0xf3e93, 0);
  screen.fn81c84(g);
  g.setw(0xf4104, 0x140);
  g.setw(0xf4108, 0xc8);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  pointerHidden(g, 0x896c9);
  g.setb(0xfe976, 0);
  screen.fn82682(g);
  const lang = g.b(0x10d44b);
  g.setw(0x13d7b3, 2);
  g.setw(0x13d7b7, (g.w(0x1da464 + lang * 2) + 2) & 0xffff);
  g.setw(0x13d7c7, (0xa0 + g.w(0x1da470 + lang * 2)) & 0xffff);
  hotspotList(g, 0x13d7b3); // FUN_00069ad5
  picture88d23(g);
  // REP STOSB as in FUN_000894d8: the low byte of 0xf0 * level, not the level name
  g.m.fill(S(0x13d772), 0x14, (0xf0 * g.b(0xf3d63)) & 0xff);
  const esi = g.d(0x141120);
  const w = screen.fn89f60(g, esi);
  screen.fn89c6e(g, (0xa0 - ((w & 0xffff) >>> 1)) & 0xffff, 4, esi);
  lines89b62(g, 0x141118); // FUN_00089add
  numbers89ba1(g, 0x119042); // FUN_00089b1d
  clockText89a2f(g, 0xe0, 0x46, g.d(0xd6a5c));
  const buttons = g.b(0xfe91e) === 0 && g.b(0x10d40e) === 0;
  if (buttons) {
    screen.callPtr(g, 0xf42ec, 2, 0xa3, 0x1941);
    screen.callPtr(g, 0xf42ec, 0x7a, 0xa3, 0x1942);
    screen.callPtr(g, 0xf42ec, 0xa0, 0xa3, 0x1945);
    screen.callPtr(g, 0xf42ec, 0x118, 0xa3, 0x1946);
  }
  yield 'swap'; // CALL [0xf4348] with EAX = 0
  screen.callPtr(g, 0xf4348, 0);
  screen.fn8162e(g);
  if (g.b(0x10d40e) === 0) {
    g.setw(0xf3db7, 0xae3);
    g.setw(0xf3d5f, 0);
    g.setw(0xf3d61, 0);
    g.setb(0xfe974, 1);
  }
  yield* screen.fn82505Frames(g, S(0x1b3af0), 0x100);
  let quit;
  if (g.b(0x10d40e) !== 0) {
    screen.fn485ad(g, 0x2bc);
    quit = true;
  } else {
    for (;;) {
      applyPendingInput(g); // the host's key and mouse interrupts since the last frame
      keyCheck48d64(g);
      const ax = inkey(g);
      const al = (ax ?? 0) & 0xff;
      if (al === 0x71 || al === 0x51) { quit = true; break; }
      if (g.b(0xfe91e) !== 0) { g.unsupported(0x89873, 'multiplayer mission report'); return true; }
      if (al === 0x72 || al === 0x52) { quit = false; break; }
      g.setb(0x13d7b2, 0);
      g.setb(0x13d7b1, 0);
      IMPL.get(0x69ae3)(g); // check_hotspots: 0x89a0f / 0x89a17 (hover 1), 0x89a1f / 0x89a27 (press 3)
      const a = 0x1941 + ((g.b(0x13d7b2) & 1) << 1);
      screen.callPtr(g, 0xf42ec, 2, 0xa3, a);
      screen.callPtr(g, 0xf42ec, 0x7a, 0xa3, a + 1);
      const b = 0x1945 + ((g.b(0x13d7b1) & 1) << 1);
      screen.callPtr(g, 0xf42ec, 0xa0, 0xa3, b);
      screen.callPtr(g, 0xf42ec, 0x118, 0xa3, b + 1);
      if (g.b(0x13d7b2) === 3) { quit = true; break; }
      if (g.b(0x13d7b1) === 3) { quit = false; break; }
      yield 'reportSwap'; // CALL [0xf4348] with EAX = 0 (a swap; named for the hosts and tests)
      screen.callPtr(g, 0xf4348, 0);
    }
  }
  // 0x89957 (retry) / 0x899b3 (quit): the same code, CLC / STC
  writeOptions(g); // FUN_0001eae4
  yield* screen.fn825e4Frames(g, 0x300);
  snd.fadeSequence(g, 0, 2); // FUN_0002340e
  // EAX here: FUN_0002340e's (0 without a loaded sequence: the IMUL of index 0; else what
  // AIL_set_sequence_volume 0xb25c0 leaves: MOV EAX,[ESI], the sequence's driver handle);
  // FUN_000485ad's waits preserve it
  const hseq = g.d(0x1e0fc4);
  const seqAx = g.d(0x11de5c) !== 0 && g.d(0x1e0fbc) !== 0 ? (hseq ? g.m.u16(g.m.u32(hseq)) : null) : 0;
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 3);
  pointerRestore(g, 0x89986, seqAx);
  g.setb(0xfe976, 0);
  g.setw(0xf3db7, 0);
  g.m.w16((g.d(0xf4158) + S(0xc00f0)) >>> 0, 0);
  g.setb(0xff352, saved);
  return quit;
}

for (const [a, f] of [[0x89a0f, (g) => g.setb(0x13d7b2, 1)], [0x89a17, (g) => g.setb(0x13d7b1, 1)],
  [0x89a1f, (g) => g.setb(0x13d7b2, 3)], [0x89a27, (g) => g.setb(0x13d7b1, 3)]]) registerHotspot(a, f);

// CALL [0xf433c] (0x812b7) after FUN_000485ad: with the pointer neither saved ([0xfe976] = 0) nor
// shown ([0xfe974] = 0) it changes nothing; otherwise AX (what FUN_000485ad's frame waits leave)
// would decide: gated
// the same with AX known (null: unknown): with the pointer saved, AX differing from its x restores
// the background whatever BX is ([0xfe974] = 0: no new save)
function pointerRestore(g, site, ax) {
  if (g.b(0x10d361) === 0 && g.b(0xfe974) === 0 && g.b(0xfe976) !== 0) {
    if (ax === null) { g.unsupported(site, 'pointer save-under: AX left by the Miles call'); return; }
    if (ax === g.w(0xf3da1)) { g.unsupported(site, 'pointer save-under at AX = the pointer x: BX needed'); return; }
    screen.callPtr(g, 0xf433c, ax, 0);
    return;
  }
  pointerHidden(g, site);
}
function pointerHidden(g, site) {
  if (g.b(0x10d361) === 0 && (g.b(0xfe976) !== 0 || g.b(0xfe974) !== 0)) {
    g.unsupported(site, 'pointer save-under with the pointer saved or shown: AX unknown');
    return;
  }
  screen.callPtr(g, 0xf433c, 0, 0); // VGA 0x81056 (its port writes) or SVGA 0x812b7
}

// FUN_00069ad5: the hot spot list at `esi` (static) into 0x1b10b8, up to the -1 dword
function hotspotList(g, esi) {
  for (let edi = 0x1b10b8; ; esi += 4, edi += 4) {
    const v = g.d(esi);
    g.setd(edi, v);
    if (v === 0xffffffff) return;
  }
}

// FUN_00088d23 (single player): the report picture of the level's planet from the list
// [0x13d019 + planet * 4] (four names; the first that exists from the next index [0x140061] + 1 & 3)
function picture88d23(g) {
  const eax = planet(g, g.b(0xf3d63));
  g.setb(0x1363a0, eax);
  const ebx = g.d(0x13d019 + eax * 4);
  g.setd(0x10cc3d, eax);
  if (g.b(0x1402ac) !== 0) {
    const edx = g.d(0x13d735 + eax * 4);
    // INC EAX; AND EAX,1; MOV EAX,0: [0x10cc41] = 0
    g.setd(0x10cc41, 0);
    g.setd(0x140061, g.m.u8((g.d(0x10cc39) + edx) >>> 0) & 7);
  }
  for (const ecx = 0; ;) {
    g.setd(0x140061, (g.d(0x140061) + 1) & 3);
    const edx = g.m.u32((ebx + g.d(0x140061) * 4) >>> 0);
    g.setb(0x1c5446, 0);
    if (screen.fn43b70(g, edx)) { screen.fn55c08(g, edx); return; }
    // MOV ECX,0 before the loop and no INC: the CMP ECX,5 never ends it
    if (g.b(0x1c5446) !== 0 || ecx === 5) { g.unsupported(0x6f11c, 'report picture missing (fatal exit)'); return; }
  }
}

// FUN_0008a2d6: the level score from kills (EAX) - losses (EBX) and the time (ECX minutes, EDX
// seconds) against the level's par time [0x140200 + level * 4]
export function score8a2d6(g, eax, ebx, ecx, edx) {
  let d = (eax - ebx) | 0;
  if (d < 0) d = 0;
  g.setd(0x140065, d >>> 0);
  let t = Number((BigInt(ecx >>> 0) * 0x3cn) & 0xffffffffn);
  t = (t + edx) >>> 0;
  if (t === 0) t = 1;
  g.setd(0x140069, t);
  const par = (g.d(0x140200 + g.b(0xf3d63) * 4) << 8) >>> 0;
  const q = Math.floor(par / t);
  const p = Number(((BigInt(q) * BigInt(g.d(0x140065))) & 0xffffffffn) >> 8n);
  return (((g.b(0xf3d63) * 0x3e8) & 0xffff) + p) >>> 0;
}

// FUN_00088c12 (single player): the results picture of the level's planet, the next one of the
// planet's four (0x13d005 + planet * 4: four entry names), the first that exists
function picture88c12(g) {
  const eax = planet(g, g.b(0xf3d63));
  g.setb(0x1363a0, eax);
  const ebx = g.d(0x13d005 + eax * 4);
  g.setd(0x10cc3d, eax);
  if (g.b(0x1402ac) !== 0) {
    const edx = g.d(0x13d735 + eax * 4);
    g.setd(0x10cc41, (g.d(0x10cc41) + 1) & 3);
    g.setd(0x14005d, g.m.u8((g.d(0x10cc39) + edx) >>> 0) & 7);
  }
  for (let ecx = 1; ; ecx++) {
    g.setd(0x14005d, (g.d(0x14005d) + 1) & 3);
    const edx = g.m.u32((ebx + g.d(0x14005d) * 4) >>> 0);
    g.setb(0x1c5446, 0);
    if (screen.fn43b70(g, edx)) { screen.fn55c08(g, edx); return; }
    if (g.b(0x1c5446) !== 0 || ecx === 5) { g.unsupported(0x6f11c, 'results picture missing (fatal exit)'); return; }
  }
}

// FUN_0008a252 (single player): the rank [0x115e60] (0..100) moved by the level's result, its name
// [0x141184 + rank * 4] (16 bytes) into [0x14131c], the line [0x141318] centred at y 0xa3
function rank8a252(g, eax, ebx, ecx) {
  if (g.b(0xfe91e) !== 0) return;
  let r = (g.d(0x115e60) + delta8a22a(g, eax, ebx, ecx)) | 0;
  if (r >= 0x64) r = 0x64;
  else if (r < 0) r = 0;
  g.setd(0x115e60, r >>> 0);
  let esi = g.d(0x141184 + r * 4);
  let edi = g.d(0x14131c);
  for (let i = 0; i < 0x10; i++) g.m.w8(edi++, g.m.u8(esi++));
  esi = g.d(0x141318);
  const w = screen.fn89f60(g, esi);
  screen.fn89c6e(g, (0xa0 - (w >>> 1)) >>> 0, 0xa3, esi);
}

// FUN_0008a22a: 100 * (kills - losses) / kills (FUN_0008a1b5) + 100 * (par - time) / par
// (FUN_0008a138); signed IMUL / IDIV
function delta8a22a(g, eax, ebx, ecx) {
  const k = eax === 0 ? 1 : eax;
  g.setd(0x115782, k);
  const a = idiv(g, imul100((k - ebx) | 0), k | 0, 0x8a1cf);
  const par = g.d(0x140200 + g.b(0xf3d63) * 4);
  g.setd(0x115782, par);
  const b = idiv(g, imul100((par - ecx) | 0), par | 0, 0x8a14f);
  return (a + b) | 0;
}
const imul100 = (v) => BigInt(v | 0) * 100n;
function idiv(g, num, den, site) {
  if (den === 0) return g.divideError(site, 'score: IDIV by zero');
  const q = num / BigInt(den);
  if (q > 0x7fffffffn || q < -0x80000000n) return g.divideError(site, 'score: IDIV overflow');
  return Number(q);
}

// FUN_00089b62: the text lines of the list [0x1410f0] (x, y, string; x < 0: FUN_00089c6e at -x,
// else the big font FUN_00089d65 and the string 0x119daf at x 0xd4), until the word 0xffff
function lines89b62(g, list = 0x1410f0) { // FUN_00089add: the list [0x141118]
  let edi = g.d(list);
  for (;;) {
    const ax = g.m.u16(edi);
    const bx = g.m.u16(edi + 2);
    let esi = edi + 4;
    if (ax & 0x8000) {
      screen.fn89c6e(g, (-ax) & 0xffff, bx, esi); // NEG EAX: only AX reaches the sprite core 0x5a9cd
      esi = afterText(g, esi, special5da26);
    } else {
      esi = bigText89d65(g, ax, bx, esi);
      bigText89d65(g, 0xd4, bx, S(0x119daf));
    }
    edi = esi;
    if (g.m.u16(esi) === 0xffff) return;
  }
}

// FUN_00089ba1: the numbers of the table 0x11901c (x, y, digit count, pointer to the word value),
// until x = -1
function numbers89ba1(g, table = 0x11901c) { // FUN_00089b1d: the table 0x119042
  for (let esi = S(table); ; esi += 0xa) {
    const ax = g.m.u16(esi);
    const bx = g.m.u16(esi + 2);
    if (ax === 0xffff) return;
    digits69cfe(g, g.m.u16(g.m.u32(esi + 6)), g.m.u16(esi + 4));
    if (ax & 0x8000) screen.fn89c6e(g, (-ax) & 0xffff, bx, S(0xff397));
    else bigText89d65(g, ax, bx, S(0xff397));
  }
}

// FUN_00089a2f: the level time "h:mm:ss" at (EAX, EBX) in the big font
function clockText89a2f(g, eax, ebx, ecx) {
  const c = clock89abe(ecx);
  g.setd(0x13d78f, c.eax);
  g.setd(0x13d793, c.ebx);
  g.setd(0x13d78b, c.ecx);
  let edi = S(0x1a4208);
  digits69cfe(g, g.d(0x13d78b), 1);
  g.m.w8(edi++, g.b(0xff397));
  g.m.w8(edi++, 0x3a);
  digits69cfe(g, g.d(0x13d78f), 2);
  g.m.w8(edi++, g.b(0xff397));
  g.m.w8(edi++, g.b(0xff398));
  g.m.w8(edi++, 0x3a);
  digits69cfe(g, g.d(0x13d793), 2);
  g.m.w16(edi, g.w(0xff397));
  g.m.w8(edi + 2, 0);
  bigText89d65(g, eax, ebx, S(0x1a4208));
}

// FUN_0005def5: the big font's special characters (first match of the compare chain wins):
// [character, y offset 0x1cce99, advance added to 3 in 0x1d59bd, sprite]
const SPECIAL_5DEF5 = [[0x84, 4, 0xd, 0x1949], [0x94, 4, 0xb, 0x194a], [0x81, 4, 0xc, 0x194b], [0x85, 4, 0xd, 0x194c],
  [0x83, 4, 0xd, 0x1959], [0x87, 4, 0xb, 0x1958], [0x82, 4, 0xb, 0x194e], [0x8a, 4, 0xb, 0x194d], [0x88, 4, 0xb, 0x194f],
  [0x8b, 4, 0x8, 0x1950], [0x8c, 4, 0x7, 0x195a], [0x93, 4, 0xc, 0x1955], [0x96, 4, 0xc, 0x1954], [0xa3, 4, 0xc, 0x1953],
  [0xa0, 4, 0xd, 0x1957], [0xa1, 4, 0x7, 0x1951], [0xa2, 4, 0xc, 0x1956], [0x95, 4, 0xc, 0x1952], [0x97, 4, 0xc, 0x195b],
  [0x8e, 4, 0xd, 0x1949], [0x99, 4, 0xb, 0x194a], [0x9a, 4, 0xc, 0x194b], [0x80, 1, 0xb, 0x1958]];
function special5def5(g, dl) {
  g.setd(0x1cce99, 0);
  g.setd(0x1d59bd, 3);
  const e = SPECIAL_5DEF5.find((x) => x[0] === dl);
  if (!e) return null;
  g.setd(0x1cce99, e[1]);
  g.setd(0x1d59bd, g.d(0x1d59bd) + e[2]);
  return e[3];
}
// the special-character test of FUN_00089c6e (FUN_0005da26), side effects included
const special5da26 = (g, dl) => screen.fn5da26(g, dl);

// ESI after a string drawn by FUN_00089c6e / FUN_00089d65: past the first byte that is neither
// a special character (`special`, with its side effects, as the drawers call it) nor positive
function afterText(g, esi, special) {
  for (;;) {
    const dl = g.m.u8(esi++);
    if (special(g, dl) !== null) continue;
    if (((dl << 24) >> 24) <= 0) return esi;
  }
}

// FUN_00089d65: the string at ESI in the big font (sprites 0x1916..: A-Z/a-z, 0-9 from 0x1930,
// punctuation 0x193a..0x1940, widths 0x13cfc6) from AX, BX; returns ESI past the terminator
function bigText89d65(g, eax, ebx, esi) {
  g.setw(0x13d789, 0);
  for (;;) {
    const dl = g.m.u8(esi++);
    const sp = special5def5(g, dl);
    if (sp !== null) {
      screen.callPtr(g, 0xf42ec, eax, (ebx - g.d(0x1cce99)) >>> 0, sp);
      eax = (eax + g.d(0x1d59bd)) >>> 0;
      continue;
    }
    if (((dl << 24) >> 24) <= 0) return esi;
    let ecx;
    if (dl === 0x20) { eax = (eax + 0xa) >>> 0; continue; }
    if (dl >= 0x41 && dl <= 0x5a) ecx = dl - 0x41 + 0x1916;
    else if (dl >= 0x61 && dl <= 0x7a) ecx = dl - 0x61 + 0x1916;
    else if (dl >= 0x30 && dl <= 0x39) ecx = dl - 0x30 + 0x1a + 0x1916;
    else {
      ecx = { 0x2e: 0x193a, 0x2c: 0x193b, 0x3f: 0x193c, 0x22: 0x193d, 0x3a: 0x193f, 0x2d: 0x1940 }[dl];
      if (ecx === undefined) continue;
    }
    screen.callPtr(g, 0xf42ec, eax, ebx, (ecx + g.w(0x13d789)) & 0xffff);
    const width = g.b(0x13cfc6 + ecx - 0x1916);
    eax = ((eax & 0xffff0000) | ((eax + 3) & 0xffff)) >>> 0;
    eax = (eax + width) >>> 0;
  }
}

// FUN_0006edff: mouse position (INT 33h function 3, / 8; x2 first in VGA mode 2 without
// [0xff355]) into 0xf3cdb/0xf3cdd and the buttons into 0xfe968 (released buttons clear their
// click flags 0xfe97d / 0xfe97e)
function mouseStatus6edff(g) {
  const r = screen.fn6f339(g, 3);
  let cx = r.ecx & 0xffff;
  let dx = r.edx & 0xffff;
  if (g.b(0xff352) === 2 && g.b(0xff355) === 0) { cx = (cx << 1) & 0xffff; dx = (dx << 1) & 0xffff; }
  g.setw(0xf3cdb, cx >>> 3);
  g.setw(0xf3cdd, dx >>> 3);
  const bl = r.ebx & 0xff;
  g.setb(0xfe968, bl);
  if (!(bl & 1)) g.setb(0xfe97d, 0);
  if (!(bl & 2)) g.setb(0xfe97e, 0);
}

// FUN_0008a5cc: the level's best result in the high-score file (\hiscore\hisc.dat): score EAX,
// time BX:CX, rank EDX; written back when better (FUN_0008a57c)
function bestTime8a5cc(g, eax, ebx, ecx, edx) {
  g.setd(0xf4144, edx);
  if (!hiscoreLoad8a4ef(g)) return;
  const lv = g.b(0xf3d63);
  g.setd(0xf4138, g.d(0x14008b + lv * 4));
  if ((eax | 0) > (g.d(0xf4138) | 0)) {
    g.setd(0x14008b + lv * 4, eax);
    g.setw(0x140103 + lv * 4, ebx);
    g.setw(0x140105 + lv * 4, ecx);
    g.setd(0x14017b + lv * 4, g.d(0xf4144));
    hiscoreWrite8a57c(g);
  }
  freeTemp(g); // FUN_0006dd62
}

// FUN_0008a4ef: open the high-score file (defaults written when missing: gated); CF = failure
function hiscoreLoad8a4ef(g) {
  selectDir(g, 2); // FUN_00011579
  if ((fileExists(g, S(0x14007b), 2) & 0xffff) === 0xffff) {
    g.unsupported(0x8a50b, 'high-score file missing: defaults written (FUN_0008a598/0008a57c)');
    return false;
  }
  const h = openFile(g, S(0x14007b), 2);
  g.setw(0xf3d8f, h & 0xffff);
  if (h & 0x8000) return false;
  closeSprites(g); // FUN_0006e77c
  readWhole(g, S(0x14007b), 2, S(0x14008b)); // FUN_0006e70b
  return true;
}

// FUN_0008a57c -> FUN_00011c47: write 0x14008b..0x1401f3 to the high-score file (directory 2:
// open O_WRONLY|O_CREAT|O_TRUNC|O_BINARY, write, close)
function hiscoreWrite8a57c(g) {
  selectDir(g, 2); // FUN_00011cb3(2)
  const h = sys.createFile(g, S(0x14007b));
  if (h < 0) return;
  dos(g).write(h & 0xffff, g.m.get(S(0x14008b), 0x1401f3 - 0x14008b));
  sys.closeWatcom(g, h);
}
