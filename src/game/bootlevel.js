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
import { loadLevel, startLevel } from './level.js';
import { Game } from './core.js';
import { buildMemory } from './image.js';
import { bootToMain } from './boot.js';
import { DOS4GW_REFERENCE, writeFreeMemory, dosboxMouse } from './dos4gw.js';
import { mainInit, mainLoopHead, writeOptions } from './boot-main.js';
import { levelTeardown } from './subsys/leave.js';
import { frontEnd } from './frontend.js';
import { DOSBOX_VIDEO, dosboxVbeModeInfo } from './screen-vesa.js';
import { scriptedInput, BOOT_CAPTURE_SCRIPT, bootAudio, newGameScript } from './boot-input.js';
import { timePoint } from './timepoint.js';

// [obs] the retrace calibration word FUN_000824a7 measured in DOSBox ([0xf3d8d]): 0x1c in
// level_load, 0x10 in level_start (docs/evidence/level-init.md); 0x34 when the level teardown
// switches back to VGA (FUN_00081c84; quit captures quit120 and an earlier run, kept through the
// front end)
export const RETRACE = { load: 0x1c, start: 0x10, teardown: 0x34 };

// The environment of the reference run; `env` overrides any part. Required: env.fs (SyncFS).
export function bootEnvironment(env = {}) {
  const input = env.input || scriptedInput(env.script || BOOT_CAPTURE_SCRIPT);
  return {
    boot: DOS4GW_REFERENCE,
    mouse: { int33: dosboxMouse },
    video: { ...DOSBOX_VIDEO, vbeModeInfo: dosboxVbeModeInfo(), retraceCalibration: RETRACE.load, setDac() {} },
    audio: bootAudio(),
    frame: input.frame,
    input,
    ...env,
  };
}

// game main (0x137b8) to the start-level call 0x55e16 (CALL 0x5637a)
export function mainToLevelCall(g) {
  mainInit(g);
  mainLoopHead(g);
  const r = frontEnd(g);
  if (r !== 'level') g.unsupported(0x55e16, `front end ended without starting a level (${r})`);
}

// env.zedExe: the bytes of ZED.EXE; env.fs: SyncFS over the game files. Returns the Game at the
// main-loop head of level `levelNo` (only level 1, the New Game level, is reachable with the
// reference menu input; other levels need the level-select input, not translated).
export function bootToLevel(env, levelNo = 1) {
  const e = bootEnvironment(env);
  const { mem } = buildMemory(e.zedExe);
  writeFreeMemory(mem, e.boot);
  const g = new Game(mem, { strict: env.strict !== false, env: e });
  bootToMain(g);
  mainToLevelCall(g);
  if (g.b(0xf3d63) !== levelNo) g.unsupported(0x55e16, `level ${levelNo} (the menu path starts level ${g.b(0xf3d63)})`);
  // the level code runs with the environment of the level comparisons: its frame waits are
  // modelled by the video environment (swapTicks), not by the boot input driver
  g.env.frame = undefined;
  loadLevel(g);
  g.env.video.retraceCalibration = RETRACE.start;
  startLevel(g);
  return g;
}

// After the player left the level (runPass / runModalFrame returned `exit`, src/game/subsys/
// leave.js): OPTIONS.CFG (FUN_0001eae4), [0x11598d] = the exit code, the teardown FUN_000892cf,
// JMP 0x13ae4 (new-game loop head; the intro is skipped: [0x1e02b7] = 1), the front end with
// `input` (default: New Game as soon as the menu is ready), then the level set-up as in
// bootToLevel. Frame waits go to the input driver while the front end runs. Returns the
// level number started.
export function restartLevel(g, exit, { input = scriptedInput(newGameScript()) } = {}) {
  if (!exit || exit.exit !== 0x13ae4) throw new Error('restartLevel: not an exit to the new-game loop head');
  if (exit.from !== 'quit') g.unsupported(0x13ae4, `exit from ${exit.from}`);
  const saved = { frame: g.env.frame, retrace: g.env.video.retraceCalibration };
  g.env.frame = input.frame;
  g.env.video.retraceCalibration = RETRACE.teardown;
  try {
    writeOptions(g); // FUN_0001eae4
    g.setd(0x11598d, exit.code);
    timePoint(g, 0x892cf);
    levelTeardown(g); // FUN_000892cf
    timePoint(g, exit.code === 0x2b ? 0x18214 : 0x17916); // JMP 0x13ae4 after the teardown
    timePoint(g, 0x13ae4);
    mainLoopHead(g); // 0x13ae4
    const r = frontEnd(g); // 0x5130d
    if (r !== 'level') g.unsupported(0x55e16, `front end ended without starting a level (${r})`);
  } finally {
    g.env.frame = saved.frame;
  }
  timePoint(g, 0x55e16);
  loadLevel(g);
  g.env.video.retraceCalibration = RETRACE.start;
  timePoint(g, 0x56018);
  startLevel(g);
  return g.b(0xf3d63);
}
