// Level set-up of any level from the level_load capture's entry state with [0xf3d63] = level
// (the byte the front end's New Game / Replay Level path sets before CALL 0x5637a), shared by
// tests/unit/levels.test.js and tools/dev/level_cmp.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { loadCall, stackExclusion } from './calls.js';
import { exclusionMask } from './level-exclusions.js';
import { nodeSyncFS } from './nodefs.js';
import { loadLevel, startLevel } from '../../src/game/level.js';
import { DOSBOX_VIDEO } from '../../src/game/screen-vesa.js';
import { referenceAudio, installMdiDriver } from '../../src/game/ail.js';

export const RETRACE = { load: 0x1c, start: 0x10 };
let vbe;
export function videoEnvironment(phase) {
  if (!vbe) {
    const out = fs.readFileSync(path.join(DATA_ROOT, 'local/captures/calls/level_start/call0.out.bin'));
    vbe = new Uint8Array(out.subarray(0x1e6773 + 0x1fe000 - 0x2ce000).subarray(0, 256));
  }
  return { ...DOSBOX_VIDEO, vbeModeInfo: vbe, retraceCalibration: RETRACE[phase] };
}

// Returns { c (loadCall result, c.g at the main-loop head), error (strict stop or null) }.
export async function levelSetupFromCapture(level, { strict = true, perturb } = {}) {
  const c = await loadCall('level_load', 0);
  c.g.strict = strict;
  c.g.env.fs = await nodeSyncFS();
  c.g.env.audio = referenceAudio();
  installMdiDriver(c.g);
  c.g.env.video = videoEnvironment('load');
  c.g.setb(0xf3d63, level);
  if (perturb) perturb(c.g);
  let error = null;
  try {
    loadLevel(c.g);
    c.g.env.video.retraceCalibration = RETRACE.start;
    startLevel(c.g);
  } catch (e) {
    if (!e.where) throw e;
    error = e;
  }
  return { c, error };
}

// Byte classes where the oracle (tools/oracle/emu_call.py) models the environment differently
// from the port: they are counted per class, not compared.
const D = 0x1fe000;
export const ORACLE_CLASSES = [
  { name: 'retrace', lo: 0xf3d8d + D, hi: 0xf3d8f + D, reason: 'retrace calibration word: the oracle measures its own port-0x3da poll model (0x1c), the port takes the DOSBox value 0x10' },
  { name: 'ailHandle', lo: 0x1e0fc4 + D, hi: 0x1e0fc8 + D, reason: 'sequence handle: the oracle stubs AIL_allocate_sequence_handle (0x8e8000), the port allocates the record at 0x404040 as Miles did' },
  ...[[0x1e643c, 3], [0x1e64b8, 1], [0x1e651d, 2], [0x1e6890, 4]].map(([a, n]) => ({ name: 'videoDetect', lo: a + D, hi: a + D + n,
    reason: 'SVGA library detection strings and VBE answers ("yes", "A", 04 02, "VGA"): the oracle models no VBE BIOS strings' })),
  { name: 'ailTimb', lo: 0x1fe3b0 + D, hi: 0x1fe5b0 + D, reason: 'TIMB chunk copy of AIL_init_sequence (src/game/xmidi.js, up to 0x200 bytes): the oracle stubs the Miles API; longer TIMB lists than level 1 reach past the DOSBox exclusion 0x1fe3e9' },
  { name: 'dpmiHeader', lo: 0x855000, hi: 0x855008, reason: 'DOS/4GW bookkeeping at the start of the freed DPMI block (DOSBox: 00 00 00 00 00 ab 07 00)' },
];

export function levelOracleDiff(c, o) {
  const lo = parseInt(c.meta.range[0], 16);
  const mask = exclusionMask(lo, o.length, 'chain', [stackExclusion(c.regs)]);
  const classes = {};
  const cls = new Int16Array(o.length).fill(-1);
  ORACLE_CLASSES.forEach((k, i) => {
    for (let a = Math.max(k.lo, lo); a < Math.min(k.hi, lo + o.length); a++) cls[a - lo] = i;
  });
  let count = 0;
  const runs = [];
  let start = -1;
  let last = -10;
  const m = c.mem.u8a;
  for (let i = 0; i < o.length; i++) {
    if (m[lo + i] === o[i]) continue;
    if (mask[i]) { classes.exclusion = (classes.exclusion || 0) + 1; continue; }
    if (cls[i] >= 0) { const n = ORACLE_CLASSES[cls[i]].name; classes[n] = (classes[n] || 0) + 1; if (process.env.SHOWCLS === n) console.log(n, (lo + i).toString(16), m[lo + i].toString(16), o[i].toString(16)); continue; }
    count++;
    const a = lo + i;
    if (a > last + 1) {
      if (start >= 0) runs.push([start, last - start + 1]);
      start = a;
    }
    last = a;
  }
  if (start >= 0) runs.push([start, last - start + 1]);
  return { lo, count, runs, classes };
}

// The oracle's end state of a level's set-up (local/captures/oracle/levels/NN.emu.bin, written by
// tools/oracle/emu_call.py level_load 14741 --poke f3d63=NN --full; docs/evidence/levels.md).
// A missing or altered fixture is a setup failure.
export function oracleLevelEnd(level, kind = 'emu.bin') {
  const dir = path.join(DATA_ROOT, 'local/captures/oracle/levels');
  const metaPath = path.join(dir, 'meta.json');
  const file = path.join(dir, `${String(level).padStart(2, '0')}.${kind}`);
  if (!fs.existsSync(metaPath) || !fs.existsSync(file)) {
    throw new Error(`SETUP FAILURE: missing oracle level fixture ${file}\n` +
      'Regenerate with tools/oracle/emu_call.py (docs/evidence/levels.md, "Oracle fixtures").');
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const buf = fs.readFileSync(file);
  const h = crypto.createHash('sha256').update(buf).digest('hex');
  if (h !== meta.levels[level]?.[kind]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

// ---- whole-state comparisons with the in-game oracle (tools/oracle/emu_m2.py --ingame, from live
// 0x21f000): tests/unit/nextlevel.test.js, tools/dev/level_pass_cmp.mjs
const LO = 0x21f000;
const D1 = 0x20f000; // obj1 static -> live
const D3 = 0x1fe000; // obj3 static -> live
// classes (live ranges) where the oracle models the environment differently from the port
export const INGAME_CLASSES = {
  // the LE fixups of types 2 / 6 (selector words; local/le/ZED.fixups.json): DOS/4GW's selectors
  // in the oracle, the object numbers in the port's image
  codeSel: [0x1391b, 0x13927, 0x42baa, 0x42bb6, 0x48643, 0x6e4dd, 0x6e5dc, 0x6e85a, 0x6e985, 0x6f3bd].map((a) => [a + D1, a + D1 + 2]),
  // [0xf3d8d] retrace calibration (the oracle's port-0x3da model)
  retrace: [[0xf3d8d + D3, 0xf3d8f + D3]],
  // INT 33h function 3 (the results screen's wait): the oracle's mouse model position
  mouse: [[0xf3cdb + D3, 0xf3cdf + D3]],
  // Watcom run-time stdio / heap data (the oracle emulates stdio at the library boundary)
  stdio: [[0x143c00 + D3, 0x143d40 + D3], [0x1fc600 + D3, 0x1fca20 + D3], [0x1fe14c + D3, 0x1fe152 + D3]],
  // Miles AIL: driver state, the DIG service's last-mix flag 0x1fe378, XMIDI state and the TIMB copy, the C heap (sequence records), the
  // Watcom heap segment of the HSAMPLEs / mixer and its end sentinel (the oracle stubs the API)
  ail: [[0x144150 + D3, 0x144156 + D3], [0x144188 + D3, 0x14418a + D3], [0x1fe370 + D3, 0x1fe5b0 + D3],
    [0x402000, 0x40a000], [0x84c000, 0x855000]],
  // the stack below [0xf4034] (the original's frames)
  stack: [[0x3fd000, 0x401630]],
  // DOS/4GW bookkeeping at the freed DPMI block
  dpmiHeader: [[0x855000, 0x855008]],
  // ---- in-game passes only (tools/dev/level_pass_cmp.mjs): pixels of the displayed frame
  // (pointer save-under 0xf4870, page-copy piece 0x1a4208), the interrupted code's return address
  // 0x13a5e2 (ISR), the mixer's last-call statics 0x144f74.. (flags, pointers, step), the game's sample channel table
  // 0x1e47ac.. (sample handles and status: the oracle stubs the sample API), the BIOS output byte
  // 0x1e6491 (INT 10h), ESPs saved by stack-walking code (0x1f23fc router, 0x1fb138 flood fill:
  // the oracle's entry ESP)
  pixels: [[0xf4870 + D3, 0xf4970 + D3]],
  isr: [[0x13a5e2 + D3, 0x13a5e6 + D3]],
  mixer: [[0x144f74 + D3, 0x144f94 + D3], [0x1e47ac + D3, 0x1e4890 + D3],
    // the channels the game keeps for its looped samples (water 0x11d731, factory 0x11d73a) and
    // the XMIDI trigger callback's flag 0x11de8e (the port runs the XMIDI service) and the queued
    // branch flag 0x11de7c it clears (FUN_0002314e; level 14 pass 1067)
    [0x11d731 + D3, 0x11d732 + D3], [0x11d73a + D3, 0x11d73b + D3], [0x11de8e + D3, 0x11de92 + D3],
    [0x11de7c + D3, 0x11de80 + D3],
    [0x134471 + D3, 0x134472 + D3], // the channel of the last one-shot effect sample (playSample)
    // the per-channel stop flags 0x10cc06 + channel (FUN_000229b5 and the looped-sample stops)
    [0x10cc06 + D3, 0x10cc10 + D3]],
  bios: [[0x1e6491 + D3, 0x1e6492 + D3]],
  esp: [[0x1f23fc + D3, 0x1f2400 + D3], [0x1fb138 + D3, 0x1fb13c + D3]],
};
export const INGAME_ONLY_PASSES = ['pixels', 'isr', 'mixer', 'bios', 'esp'];

// counts of the differing bytes per class (names: the classes used) and the unclassified ones
export function classifyIngame(mem, o, names = Object.keys(INGAME_CLASSES)) {
  const cls = new Int8Array(o.length).fill(-1);
  names.forEach((k, i) => { for (const [a, b] of INGAME_CLASSES[k]) cls.fill(i, Math.max(a, LO) - LO, Math.max(Math.min(b, LO + o.length) - LO, 0)); });
  const counts = Object.fromEntries(names.map((k) => [k, 0]));
  const rest = [];
  for (let i = 0; i < o.length; i++) {
    if (mem[LO + i] === o[i]) continue;
    if (cls[i] >= 0) counts[names[cls[i]]]++;
    else rest.push(LO + i);
  }
  return { counts, rest };
}

