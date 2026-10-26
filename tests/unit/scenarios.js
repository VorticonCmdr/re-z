// Input scenarios in the middle of a level [oracle]: the port runs PASSES passes of a level without input (strict, 4 ticks per pass),
// then a script of INT 33h / keyboard events at the loop heads (tests/unit/ingame.js syntax, L<k>: k = 1 the first head after the
// PASSES passes) while the displayed picture and DAC are hashed at every loop head (sha1 of the picture + DAC, as emu_m2.py --framehash).
// The oracle starts from the port's state after the PASSES passes (tools/dev/scenario_start.mjs: memory, video memory / VGA state) with the
// same script (tools/dev/mkscenario_fixtures.mjs).
import crypto from 'node:crypto';
import { levelSetupFromCapture } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { vgaLevel } from './vgaroute.js';
import { Session } from '../../src/host/session.js';
import { runScript } from './ingame.js';
import { pokeNow } from './pokefix.js';

// pokeFn(session) -> [[static address, hex bytes], ...] (tests/unit/pokefix.js): changes to the memory after the passes, for scenarios that force a rare drawing state (tests/unit/displaypokes.js)
export async function scenarioStart(kind, level, passes, pokeFn = null) {
  let s, h = null;
  if (kind === 'svga') {
    const { c, error } = await levelSetupFromCapture(level);
    if (error) throw error;
    s = new Session(c.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
    s.dacFromFadeState();
  } else {
    const r = await vgaLevel(level);
    h = r.h;
    s = r.s;
  }
  for (let p = 0; p < passes; p++) { s.addTicks(4); s.pass(); }
  if (pokeFn) pokeNow(s.g.m, pokeFn(s));
  return { s, h };
}

// the sha1 of the displayed picture + DAC in the oracle's --framehash layout
export function pictureHash(kind, s, h) {
  const h1 = crypto.createHash('sha1');
  if (kind === 'svga') {
    h1.update(s.svga.display());
    h1.update(s.dac);
  } else {
    h1.update(h.vga.display());
    h1.update(s.g.env.video.dac);
  }
  return h1.digest('hex');
}

// the displayed picture + DAC bytes (SVGA 640x400 or VGA 320x200)
export function pictureBytes(kind, s, h) {
  if (kind === 'svga') return Buffer.concat([Buffer.from(s.svga.display()), Buffer.from(s.dac)]);
  return Buffer.concat([Buffer.from(h.vga.display()), Buffer.from(s.g.env.video.dac)]);
}

// runs the script from the start state to loop head `until`, returns the hashes by head (k = 1 the start); `keep`: heads whose
// picture bytes are kept in `pictures`
export async function runScenario(kind, level, passes, script, until, keep = new Set(), pokeFn = null) {
  const { s, h } = await scenarioStart(kind, level, passes, pokeFn);
  const hashes = new Map();
  const pictures = new Map();
  const note = (k) => {
    hashes.set(k, pictureHash(kind, s, h));
    if (keep.has(k)) pictures.set(k, pictureBytes(kind, s, h));
  };
  note(1);
  const r = runScript(s, script, until, { ticks: 4, maxFrames: 500, at: note });
  return { s, h, hashes, pictures, r };
}
