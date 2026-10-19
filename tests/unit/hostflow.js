// Shared by the host front-end tests: the boot driven like the browser does it (src/host/
// frontend.js HostInput + FrameRunner, src/ui/game.js runFlow), with host time given in ticks.
import '../../src/game/level.js'; // module order: see src/game/bootlevel.js
import { gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { startBoot } from '../../src/game/bootlevel.js';
import { Vga } from '../../src/game/vga.js';
import { HostInput, FrameRunner } from '../../src/host/frontend.js';
import { S } from '../../src/game/memory.js';

export const inMenu = (g) => g.m.u32(S(0x1b10b8) + 0xc) === 0x54307 + 0x20f000;
export const menuReady = (g) => inMenu(g) && g.b(0xfe974) === 1 && g.w(0x1fc3dc) === 0;

// audio: an environment audio provider (default: the boot's reference Miles answers), e.g.
// new SoundOutput({ rate }).provider(bootAudio()) to observe the sound output
export async function hostBoot({ strict = true, audio } = {}) {
  const input = new HostInput();
  const vga = new Vga();
  const { g, frames } = startBoot({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} },
    video: { vga }, input, mouse: { int33: input.int33 }, strict, ...(audio ? { audio } : {}) });
  return { g, vga, input, runner: new FrameRunner(g, frames, input) };
}

// give host time tick by tick until `pred()` or the runner is done; returns the ticks used
export function runUntil(h, pred, limit = 20000) {
  for (let t = 0; t < limit; t++) {
    if (pred()) return t;
    if (h.runner.done) throw new Error(`front end finished (${h.runner.value}) before the condition`);
    h.input.addTicks(1);
    h.runner.resume();
  }
  throw new Error(`condition not reached in ${limit} ticks`);
}

// a key press and release (scan code) as the browser sends them
export function press(h, scan) { h.input.keyEvent(scan); h.input.keyEvent(scan | 0x80); }

// let `n` ticks of host time pass
export function ticks(h, n) {
  for (let t = 0; t < n && !h.runner.done; t++) {
    h.input.addTicks(1);
    h.runner.resume();
  }
}

// a left click at canvas (640x400) position x, y: move, press and release a few ticks apart
export function click(h, x, y, gap = 6) {
  h.input.mouseEvent(1, 0, x, y);
  ticks(h, gap);
  h.input.mouseEvent(2, 1, x, y);
  ticks(h, gap);
  h.input.mouseEvent(4, 0, x, y);
  ticks(h, gap);
}
