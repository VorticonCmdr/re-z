// A level in VGA mode (SVGA Off) reached the way the player does it: the ported boot, the films
// skipped, the menu with SVGA Off and Scenes Off, New Game (or Replay Level's choice: [0x10cdd5] =
// the level, as FUN_00093062 leaves it). Shared by tests/unit/vga.test.js.
import crypto from 'node:crypto';
import { hostBoot, runUntil, press, click, menuReady, ticks } from './hostflow.js';
import { Session } from '../../src/host/session.js';

const at = (mx, my) => [mx * 2, my * 2];

export async function vgaLevel(level) {
  const h = await hostBoot();
  const g = h.g;
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 3);
  ticks(h, 20);
  press(h, 1);
  runUntil(h, () => menuReady(g));
  click(h, ...at(268, 98)); // SVGA Off
  click(h, ...at(268, 115)); // Scenes Off
  if (level !== 1) g.setb(0x10cdd5, level);
  click(h, ...at(68, 62)); // New Game
  runUntil(h, () => h.runner.done);
  if (g.b(0xff352) !== 0 || g.b(0xf3d63) !== level) throw new Error(`level ${g.b(0xf3d63)}, VGA flag ${g.b(0xff352)}`);
  const startSha = crypto.createHash('sha256').update(g.m.u8a.subarray(0x21f000, 0x860000)).digest('hex');
  const s = new Session(g.m, { env: g.env });
  return { h, g, s, startSha };
}

// the displayed 320x200 picture and the DAC in the oracle's snapshot layout
export function vgaSnapshot(h, g) {
  const out = new Uint8Array(64000 + 768);
  out.set(h.vga.display());
  out.set(g.env.video.dac, 64000);
  return out;
}

export function runPasses(s, n, from = 0, each = null) {
  for (let p = from; p < n; p++) {
    s.addTicks(4);
    s.pass();
    if (each) each(p + 1);
  }
}
