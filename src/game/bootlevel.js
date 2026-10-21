// bootToLevel: from the user's ZED.EXE and game files to the running level, as the original
// runs it: DOS/4GW start-up and C main (boot.js), game main up to the new-game loop
// (boot-main.js), the intro films and the menus (frontend.js, scripted input), then the level
// set-up level_load (FUN_0005637a) and level_start (0x56018 .. main-loop head 0x14741).
//
// The environment answers what DOSBox answered in the reference run (docs/evidence/boot.md):
// DOS/4GW (dos4gw.js), the DOS file system over env.fs, the VESA BIOS (screen-vesa.js), Miles
// (sound.js), the mouse driver and the user's input (boot-input.js). Everything can be
// overridden through `env`.
import './level.js'; // first: screen.js and level-ext.js import each other through level.js
import { loadLevelFrames, startLevelFrames } from './level.js';
import { Game } from './core.js';
import { buildMemory } from './image.js';
import { bootToMain } from './boot.js';
import { DOS4GW_REFERENCE, writeFreeMemory, dosboxMouse } from './dos4gw.js';
import { mainInit, mainLoopHeadFrames, writeOptions } from './boot-main.js';
import { levelTeardownFrames } from './subsys/leave.js';
import { frontEndFrames, newGame } from './frontend.js';
import { levelEndFrames } from './levelend.js';
import { drive } from './flow.js';
import { DOSBOX_VIDEO, dosboxVbeModeInfo } from './screen-vesa.js';
import { scriptedInput, BOOT_CAPTURE_SCRIPT, bootAudio, newGameScript } from './boot-input.js';
import { timePoint } from './timepoint.js';
import { fn825e4Frames } from './screen.js';

// [obs] the retrace calibration word FUN_000824a7 measured in DOSBox ([0xf3d8d]): 0x1c in
// level_load, 0x10 in level_start (docs/evidence/level-init.md); 0x34 when the level teardown
// switches back to VGA (FUN_00081c84; quit captures quit120 and an earlier run, kept through the
// front end)
export const RETRACE = { load: 0x1c, start: 0x10, teardown: 0x34 };

// The environment of the reference run; `env` overrides any part. Required: env.fs (SyncFS).
// env.video is merged into the reference video environment (e.g. { vga: new Vga() } adds the
// VGA hardware model, src/game/vga.js). Both DAC upload paths (screen.js and fly_fade's
// setDac) end in video.dac.
export function bootEnvironment(env = {}) {
  const input = env.input || scriptedInput(env.script || BOOT_CAPTURE_SCRIPT);
  const video = { ...DOSBOX_VIDEO, vbeModeInfo: dosboxVbeModeInfo(), retraceCalibration: RETRACE.load, dac: new Uint8Array(768), ...(env.video || {}) };
  if (!video.setDac) video.setDac = (i, r, gg, b) => { video.dac[i * 3] = r; video.dac[i * 3 + 1] = gg; video.dac[i * 3 + 2] = b; };
  return {
    boot: DOS4GW_REFERENCE,
    mouse: { int33: dosboxMouse },
    audio: bootAudio(),
    frame: input.frame,
    input,
    ...env,
    video,
  };
}

// game main (0x137b8) to the start-level call 0x55e16 (CALL 0x5637a), frame-stepped
// (src/game/flow.js: the publisher picture, the films and the menus yield per frame). Returns
// 'level', or 'quit' when the player chose Quit to Dos (the program ends).
export function* mainToLevelCallFrames(g) {
  mainInit(g);
  yield* mainLoopHeadFrames(g);
  return frontEndResult(g, yield* frontEndFrames(g));
}
function frontEndResult(g, r) {
  if (r !== 'level' && r !== 'quit') g.unsupported(0x55e16, `front end ended without starting a level (${r})`);
  return r;
}
export function mainToLevelCall(g) {
  const r = drive(mainToLevelCallFrames(g));
  if (r !== 'level') g.unsupported(0x55e16, `front end ended without starting a level (${r})`);
}

// the level set-up after the start-level call: level_load and level_start. The level code runs
// with the environment of the level comparisons: its frame waits are modelled by the video
// environment (swapTicks), not by the boot input driver.
function* levelSetup(g) {
  g.env.frame = undefined;
  yield* loadLevelFrames(g); // the loading screen yields per retrace of its fades
  g.env.video.retraceCalibration = RETRACE.start;
  yield* startLevelFrames(g);
}

// The boot as frames: { g, frames } where `frames` runs DOS/4GW start-up, main, the front end
// (yielding per frame) and the level set-up, and returns the level number started ('quit' when
// the player quit to DOS in the menu). env.zedExe:
// the bytes of ZED.EXE; env.fs: SyncFS over the game files. `levelNo`: when given, the level the
// menu path must start (a check for scripted input); without it any level the player starts
// (New Game, Replay Level) is set up.
export function startBoot(env, levelNo = null) {
  const e = bootEnvironment(env);
  const { mem } = buildMemory(e.zedExe);
  writeFreeMemory(mem, e.boot);
  const g = new Game(mem, { strict: env.strict !== false, env: e });
  function* frames() {
    bootToMain(g);
    if ((yield* mainToLevelCallFrames(g)) === 'quit') return 'quit';
    if (levelNo !== null && g.b(0xf3d63) !== levelNo) g.unsupported(0x55e16, `level ${levelNo} (the menu path starts level ${g.b(0xf3d63)})`);
    yield* levelSetup(g);
    return g.b(0xf3d63);
  }
  return { g, frames: frames() };
}

// Returns the Game at the main-loop head of level `levelNo`.
export function bootToLevel(env, levelNo = 1) { // levelNo: checked (scripted input)
  const { g, frames } = startBoot(env, levelNo);
  drive(frames);
  return g;
}

// The level end by the game (src/game/levelend.js, 0x1a3a5, entered from do_fort_sequence's
// 0x126d8 with ESP = [0xf4034] and [0x1d5b05] = 1) and, after the enemy fort was taken, the next
// level: JMP 0x55cec (New Game: the sound restart, SVGA, [0xf3d63] from [0x10cdd5] when a level
// was replayed) and the level set-up, as at the first start. Returns { level } at the next level's
// main-loop head, the level end's { exit, code } for the new-game loop head (after level 20,
// without [0xff381]), or null when a gated branch was reached (non-strict).
export function* nextLevelFrames(g) {
  const r = yield* levelEndFrames(g);
  if (!r || r.exit) return r;
  yield* newGame(g); // 0x55cec
  timePoint(g, 0x55e16);
  yield* loadLevelFrames(g);
  g.env.video.retraceCalibration = RETRACE.start;
  timePoint(g, 0x56018);
  yield* startLevelFrames(g);
  return { level: g.b(0xf3d63) };
}

// The level end as the host session runs it (src/host/session.js levelEndFrames): 0x1a3a5 and
// the level it leads to. With `input` (a frame driver: src/host/frontend.js HostInput, or
// scriptedInput) the frame waits of the level end (fades, films, the results screen's
// key wait) and of the front end go to it. JMP 0x55cec (the next level, or the same level after a
// defeat with [0xff381]) sets up that level; an exit to the new-game loop head 0x13ae4 (codes
// 0x2e defeat without a retry, 0x2f after level 20, 0x30) runs 0x13ae4 (no teardown 0x892cf on
// this way: the JMP comes straight from 0x1a3a5) and the front end, where the player starts a
// level again (default input there: New Game as soon as the menu is ready). Returns the level
// number set up, 'quit' (Quit to Dos in the menu) or null (a
// gated branch, non-strict). The results screen's wait has no frame wait in the original; with
// a frame driver each of its iterations takes one frame of it ([approx, host]: input and the
// 70 Hz timer between the iterations).
export function* levelEndToNextFrames(g, { input = null } = {}) {
  const saved = g.env.frame;
  if (input) g.env.frame = input.frame;
  let r;
  try {
    const it = levelEndFrames(g);
    for (;;) {
      const s = it.next();
      if (s.done) { r = s.value; break; }
      if (s.value === 'poll' && g.env.frame) g.env.frame(g);
      yield s.value;
    }
    if (!r) return null;
    if (r.next) yield* newGame(g); // 0x55cec
    else {
      if (!input) g.env.frame = scriptedInput(newGameScript()).frame; // New Game when the menu is ready
      timePoint(g, 0x13ae4);
      yield* mainLoopHeadFrames(g); // 0x13ae4
      if (frontEndResult(g, yield* frontEndFrames(g)) === 'quit') return 'quit'; // 0x5130d
    }
  } finally {
    g.env.frame = saved;
  }
  timePoint(g, 0x55e16);
  yield* loadLevelFrames(g);
  g.env.video.retraceCalibration = RETRACE.start;
  timePoint(g, 0x56018);
  yield* startLevelFrames(g);
  return g.b(0xf3d63);
}

// After the player left the level (runPass / runModalFrame returned `exit`, src/game/subsys/
// leave.js): OPTIONS.CFG (FUN_0001eae4), [0x11598d] = the exit code, the teardown FUN_000892cf,
// JMP 0x13ae4 (new-game loop head; the intro is skipped: [0x1e02b7] = 1), the front end with
// `input` (default: New Game as soon as the menu is ready), then the level set-up as in
// bootToLevel. Frame waits go to the input driver while the front end runs. Returns the
// level number started. Frame-stepped (the front end yields per frame); restartLevel runs it to
// the end.
export function restartLevel(g, exit, opts) { return drive(restartLevelFrames(g, exit, opts)); }
export function* restartLevelFrames(g, exit, { input = scriptedInput(newGameScript()) } = {}) {
  if (exit && exit.exit === 0x5637a) return yield* restartSameLevelFrames(g); // Ctrl+R
  if (!exit || exit.exit !== 0x13ae4) throw new Error('restartLevel: not an exit to the new-game loop head');
  if (exit.from !== 'quit') g.unsupported(0x13ae4, `exit from ${exit.from}`);
  const saved = { frame: g.env.frame, retrace: g.env.video.retraceCalibration };
  g.env.frame = input.frame;
  g.env.video.retraceCalibration = RETRACE.teardown;
  try {
    writeOptions(g); // FUN_0001eae4
    g.setd(0x11598d, exit.code);
    timePoint(g, 0x892cf);
    yield* levelTeardownFrames(g); // FUN_000892cf
    timePoint(g, exit.code === 0x2b ? 0x18214 : 0x17916); // JMP 0x13ae4 after the teardown
    timePoint(g, 0x13ae4);
    yield* mainLoopHeadFrames(g); // 0x13ae4
    if (frontEndResult(g, yield* frontEndFrames(g)) === 'quit') return 'quit'; // 0x5130d
  } finally {
    g.env.frame = saved.frame;
  }
  timePoint(g, 0x55e16);
  yield* loadLevelFrames(g);
  g.env.video.retraceCalibration = RETRACE.start;
  timePoint(g, 0x56018);
  yield* startLevelFrames(g);
  return g.b(0xf3d63);
}

// Ctrl+R confirmed (0x18639): OPTIONS.CFG (FUN_0001eae4), [0x1d5f4c] = 0, the fade to black
// (FUN_000825e4, frame-stepped), CALL 0x5637a (the level loaded again) and JMP 0x56018 (started)
function* restartSameLevelFrames(g) {
  writeOptions(g);
  g.setb(0x1d5f4c, 0);
  yield* fn825e4Frames(g, 0x300);
  timePoint(g, 0x55e16);
  g.env.video.retraceCalibration = RETRACE.load;
  yield* loadLevelFrames(g);
  g.env.video.retraceCalibration = RETRACE.start;
  timePoint(g, 0x56018);
  yield* startLevelFrames(g);
  return g.b(0xf3d63);
}
