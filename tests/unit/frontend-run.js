// Shared by the front-end tests: the ported boot from ZED.EXE with the VGA hardware model
// (src/game/vga.js), stepped frame by frame (src/game/flow.js) until a condition holds.
import '../../src/game/level.js'; // module order: see src/game/bootlevel.js
import { gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { startBoot } from '../../src/game/bootlevel.js';
import { Vga } from '../../src/game/vga.js';
import { scriptedInput } from '../../src/game/boot-input.js';
import { S } from '../../src/game/memory.js';

// the films' keys of the boot capture, without the menu clicks: Esc for the publisher picture,
// E_logo after 16 frames, E_intro after 84 frames (src/game/boot-input.js captureScript)
const jvPlayed = (scene, n) => (g) => g.d(0x10cc39) === scene && g.d(0x11de40) !== 0 && (g.d(0x1e0f98) | 0) >= n;
export const FILM_KEYS = [{ key: 0x01 }, { key: 0x01, when: jvPlayed(2, 16) }, { key: 0x01, when: jvPlayed(3, 84) }];

// the main menu runs (its hot spot table is active)
export const inMenu = (g) => g.m.u32(S(0x1b10b8) + 0xc) === 0x54307 + 0x20f000;

// boot with `script` (scripted input, src/game/boot-input.js) and step: `until(g, yielded, count)`
// is checked at every frame yield; returns { g, vga, frames, steps } at the first true, with
// `steps` the generator to continue
export async function bootFrames({ script = FILM_KEYS, input, strict = true } = {}) {
  const vga = new Vga();
  const inp = input || scriptedInput(script, { idleLimit: 1e9 });
  const { g, frames } = startBoot({ zedExe: await gameFile('hd:ZED.EXE'), fs: await nodeSyncFS(), console: { write() {} },
    video: { vga }, input: inp, strict });
  return { g, vga, steps: frames, input: inp };
}

// advance `steps` until `pred(g, value)` (value = the yielded wait); throws after `limit` yields
export function stepUntil(run, pred, limit = 100000) {
  for (let n = 0; n < limit; n++) {
    const s = run.steps.next();
    if (s.done) throw new Error(`the boot ended (level ${s.value}) before the condition`);
    if (pred(run.g, s.value)) return s.value;
  }
  throw new Error(`condition not reached in ${limit} frames`);
}

// the n-th menu pass (counted at its swap yield) since the menu screen came up
export function toMenuPass(run, n) {
  let k = 0;
  stepUntil(run, (g, v) => v === 'swap' && inMenu(g) && ++k === n);
}

// the picture on the screen as RGB (DOSBox's DAC expansion)
export function screenRgb(run) {
  const pix = run.vga.display();
  const dac = run.g.env.video.dac;
  const out = new Uint8Array(320 * 200 * 3);
  for (let i = 0; i < pix.length; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round((dac[pix[i] * 3 + c] & 0x3f) * 255 / 63);
  return out;
}
