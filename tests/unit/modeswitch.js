// Shared by tests/unit/modeswitch.test.js and tools/dev/mkswitch_fixtures.mjs: a level that switches between SVGA and VGA in the game
// (Game Control: SVGA On / Off, FUN_0008bcf4 -> FUN_00081dbe / FUN_00081c84). The session holds both video models; the picture
// shown is the active mode's (src/host/session.js render). Active picture layout as the oracle's --shots files
// (tools/oracle/emu_m2.py --svga --vga): byte 0 = mode (0 SVGA 640x400, 1 VGA 320x200), the picture, the DAC.
import crypto from 'node:crypto';
import { levelSetupFromCapture } from './levels.js';
import { vgaLevel } from './vgaroute.js';
import { nodeSyncFS } from './nodefs.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';
import { Vga } from '../../src/game/vga.js';
import { runScript } from './ingame.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// level `level` at its first loop head in SVGA mode (as the oracle fixtures start), with a VGA model for the switch
export async function svgaStart(level) {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const fsys = await nodeSyncFS();
  const vga = new Vga();
  const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} }, video: { vga } });
  const s = new Session(c.mem, { env, fs: fsys, svga: 'empty' });
  s.dacFromFadeState();
  return { s, vga, startSha: sha(c.mem.u8a.subarray(0x21f000, 0x860000)) };
}

// level `level` at its first loop head in VGA mode (SVGA Off, the route of tests/unit/vgaroute.js), with an SVGA model for the switch
export async function vgaStart(level) {
  const { h, g, startSha } = await vgaLevel(level);
  const s = new Session(g.m, { env: g.env, svga: 'empty' });
  return { s, vga: h.vga, startSha };
}

export function activePicture(s, vga) {
  const g = s.g;
  const dac = g.env.video.dac || s.dac;
  if (g.b(0xff352) === 0) {
    const o = new Uint8Array(1 + 64000 + 768);
    o[0] = 1;
    o.set(vga.display(), 1);
    o.set(dac, 64001);
    return o;
  }
  const o = new Uint8Array(1 + 256000 + 768);
  o.set(s.svga.display(), 1);
  o.set(dac, 256001);
  return o;
}

export function pictureDiff(a, b) {
  if (a[0] !== b[0]) return { mode: [a[0], b[0]] };
  const n = a[0] === 1 ? 64000 : 256000;
  let px = 0, dac = 0;
  for (let i = 0; i < n; i++) if (a[1 + i] !== b[1 + i]) px++;
  for (let i = 0; i < 768; i++) if (a[1 + n + i] !== b[1 + n + i]) dac++;
  return { px, dac };
}

// runs the script to loop head `until`; `at(k, picture)` after every loop head k
export function runSwitch(s, vga, script, until, at) {
  return runScript(s, script, until, { ticks: 4, maxFrames: 400, at: (k) => at(k, activePicture(s, vga)) });
}
