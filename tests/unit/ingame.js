// In-game sessions for the input/UI tests: a Session started at a run capture's loop-head dump
// (local/captures/runs/<run>/dump<k>.bin, the capture range 0x21f000..) with the boot
// environment (DOS state, files, video BIOS answers), driven by loop-head events in the oracle's
// script syntax (tools/oracle/emu_m2.py --script, tools/dev/ingame_oracle.mjs):
//   L<k>:mouse:AX,BX,CX,DX | L<k>:make:SCAN | L<k>:brk:SCAN   (k = 1 is the dump's loop head)
// Dialog frames do not count as loop heads; their events are given as F<n> (n-th dialog frame
// of the run, counted from 1) and go in before that frame.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import '../../src/game/level.js';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';

export const LO = 0x21f000;

export function dumpPath(run, k) {
  const p = path.join(DATA_ROOT, 'local/captures/runs', run, `dump${k}.bin`);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: capture missing: ${p}`);
  return p;
}

export async function sessionAtDump(file, opts = {}) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(LO, new Uint8Array(fs.readFileSync(file)));
  for (const [a, v] of opts.poke || []) mem.w8(a + (a >= 0xd0000 ? 0x1fe000 : 0x20f000), v); // static, byte
  const fsys = await nodeSyncFS();
  const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} }, ...opts.envOpts });
  const s = new Session(mem, { env, fs: fsys, ...opts.session });
  s.dacFromFadeState();
  return s;
}

export function parseScript(script) {
  return script.split(';').filter(Boolean).map((e) => {
    const [when, kind, val] = e.split(':');
    return { at: when[0], k: +when.slice(1), kind, val };
  });
}

function apply(s, ev) {
  if (ev.kind === 'mouse') {
    const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
    s.mouse.push({ mouse: { ax, bx, cx, dx } });
  } else if (ev.kind === 'make' || ev.kind === 'brk') s.keyEvent(parseInt(ev.val, 0));
  else throw new Error(`event kind ${ev.kind}`);
}

export const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// Runs to loop head `until` (or until the level is left); `at(k, s)` is called after each
// rendered loop head k (and `frame(n, s)` after dialog frame n). Returns the last result.
export function runScript(s, script, until, { at, frame, maxFrames = Infinity, ticks = null } = {}) {
  const evs = typeof script === 'string' ? parseScript(script) : script;
  s.render();
  if (at) at(1, s);
  let k = 1;
  let n = 0;
  let r = 'continue';
  while (k < until) {
    if (s.inDialog) {
      for (const ev of evs) if (ev.at === 'F' && ev.k === n + 1) apply(s, ev);
    } else {
      for (const ev of evs) if (ev.at === 'L' && ev.k === k) apply(s, ev);
    }
    s.addTicks(ticks === null ? s.ticksPerPass() : ticks); // ticks: a fixed host time per frame (the oracle's --swapticks N)
    r = s.pass();
    if (r === 'exit') break;
    s.render();
    if (r === 'modal') {
      n++;
      if (frame) frame(n, s);
      if (n >= maxFrames) break;
    } else {
      k++;
      if (at) at(k, s);
    }
  }
  return { r, k, n };
}

// a left click at screen pixel (x, y) as three loop-head events from loop head k: move, press
// at k + 1, release at k + 2 (INT 33h driver units = pixel * 4)
export function click(k, x, y, prefix = 'L') {
  const cx = x * 4, dy = y * 4;
  return `${prefix}${k}:mouse:1,0,${cx},${dy};${prefix}${k + 1}:mouse:2,1,${cx},${dy};${prefix}${k + 2}:mouse:4,0,${cx},${dy};`;
}
