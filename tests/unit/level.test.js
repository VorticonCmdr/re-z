// Level initialisation against DOSBox captures (routine/segment level):
//   level_load : FUN_0005637a entry .. 0x56018
//   level_start: 0x56018 .. main-loop head 0x14741
//   chain      : level_load entry -> loadLevel -> startLevel -> level_start exit
// Remaining differing bytes outside tests/unit/level-exclusions.js are asserted exactly, so
// regressions and improvements both show up.
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './fixtures.js';
import assert from 'node:assert/strict';
import { loadCall, stackExclusion } from './calls.js';
import { exclusionMask, diffMasked, showRuns } from './level-exclusions.js';
import { nodeSyncFS } from './nodefs.js';
import { loadLevel, startLevel } from '../../src/game/level.js';
import { DOSBOX_VIDEO } from '../../src/game/screen-vesa.js';
import { referenceAudio, installMdiDriver } from '../../src/game/ail.js';

// Environment inputs of the presentation code (docs/evidence/level-init.md, Environment):
// the VBE ModeInfoBlock DOSBox returned (the SVGA library keeps a copy at static 0x1e6773; read
// from the level_start exit capture, never stored in the repository) and the retrace
// calibration word FUN_000824a7 measured in DOSBox.
// [obs] [0xf3d8d]: 0x1c after the level_load measurement, 0x10 after the level_start one
const RETRACE = { load: 0x1c, start: 0x10 };
let vbe;
function videoEnvironment(phase) {
  if (!vbe) {
    const out = fs.readFileSync(path.join(DATA_ROOT, 'local/captures/calls/level_start/call0.out.bin'));
    vbe = new Uint8Array(out.subarray(0x1e6773 + 0x1fe000 - 0x2ce000).subarray(0, 256));
  }
  return { ...DOSBOX_VIDEO, vbeModeInfo: vbe, retraceCalibration: RETRACE[phase] };
}

const EXPECTED = { load: 0, start: 0, chain: 0 };

async function run(name, test, fn, perturb) {
  const c = await loadCall(name, 0);
  c.g.env.fs = await nodeSyncFS();
  c.g.env.audio = referenceAudio();
  installMdiDriver(c.g); // HMDIDRIVER facts (outside the capture): the ported sequence API reads them
  c.g.env.video = videoEnvironment(test);
  if (perturb) perturb(c.g);
  fn(c.g); // strict: any untranslated original path throws
  const lo = parseInt(c.meta.range[0], 16);
  const mask = exclusionMask(lo, c.out.length, test, [stackExclusion(c.regs)]);
  return { c, d: diffMasked(c.mem, c.out, mask, lo) };
}

test('level_load (FUN_0005637a): differing bytes outside the documented exclusions', async () => {
  const { d } = await run('level_load', 'load', loadLevel);
  assert.equal(d.count, EXPECTED.load, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
});

test('level_start (0x56018..0x14741): differing bytes outside the documented exclusions', async () => {
  const { d } = await run('level_start', 'start', startLevel);
  assert.equal(d.count, EXPECTED.start, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
});

test('negative controls: a perturbed input is detected in both comparisons', async () => {
  // level_load: one byte of the level's LEVELS.DAT record (+0x7c, used by FUN_0004e104)
  const a = await run('level_load', 'load', loadLevel, (g) => g.setb(0xd2410 + 0xf0 * g.b(0xf3d63), g.b(0xd2410 + 0xf0 * g.b(0xf3d63)) ^ 0x40));
  assert.ok(a.d.count > 0, 'level_load perturbation not detected');
  // level_start: the RNG state word
  const b = await run('level_start', 'start', startLevel, (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1));
  assert.ok(b.d.count > 0, 'level_start perturbation not detected');
});

test('chain: level_load entry -> loadLevel -> startLevel compared with the level_start exit', async () => {
  const c = await loadCall('level_load', 0);
  c.g.env.fs = await nodeSyncFS();
  c.g.env.audio = referenceAudio();
  installMdiDriver(c.g);
  c.g.env.video = videoEnvironment('load');
  loadLevel(c.g);
  c.g.env.video.retraceCalibration = RETRACE.start;
  startLevel(c.g);
  const s = await loadCall('level_start', 0);
  const lo = parseInt(s.meta.range[0], 16);
  const mask = exclusionMask(lo, s.out.length, 'chain', [stackExclusion(c.regs), stackExclusion(s.regs)]);
  const d = diffMasked(c.mem, s.out, mask, lo);
  assert.equal(d.count, EXPECTED.chain, `differing bytes ${d.count}: ${showRuns(d.runs)}`);
});

// The XMIDI sequence API is ported (src/game/xmidi.js: AIL_allocate_sequence_handle,
// AIL_init_sequence, AIL_register_trigger_callback, AIL_start_sequence, ...): after the level
// chain the 8 HSEQUENCE records (0x404040, inside the heap exclusion above) equal the
// level_start exit except the playback progress of the playing record 0, which the original's
// XMIDI service (timer interrupt, not delivered by these call-level runs) had advanced by 116
// periods: event pointer +0x14, countdown +0x30, interval counter +0x34, beat / measure +0x5c
// / +0x60, beat step / fraction +0x68 / +0x6c, the controller log and indirect values
// +0xd4..+0x553 and the note queue +0x554..+0x6d7. Everything else (driver, status 4, chunk
// pointers TIMB / RBRN / EVNT, callbacks incl. the trigger callback 0x2314e, loop count,
// volume and tempo state, channel map, time per beat) is byte-exact.
async function sequenceChain(perturb) {
  const c = await loadCall('level_load', 0);
  c.g.env.fs = await nodeSyncFS();
  const timbres = [];
  c.g.env.audio = { ...referenceAudio(), mdiDriver: (fn, list) => { timbres.push([fn, list]); return { status: 1 }; } };
  installMdiDriver(c.g);
  if (perturb) perturb(c.g);
  c.g.env.video = videoEnvironment('load');
  loadLevel(c.g);
  c.g.env.video.retraceCalibration = RETRACE.start;
  startLevel(c.g);
  const s = await loadCall('level_start', 0);
  const lo = parseInt(s.meta.range[0], 16);
  const progress = (o) => [0x14, 0x30, 0x34, 0x5c, 0x60, 0x68, 0x6c].some((p) => o >= p && o < p + 4) || (o >= 0xd4 && o < 0x6d8);
  const diffs = [];
  let checked = 0;
  for (let i = 0; i < 8; i++) {
    const base = 0x404040 + i * 0x718;
    for (let o = 0; o < 0x718; o++) {
      if (i === 0 && progress(o)) continue;
      checked++;
      if (c.mem.u8(base + o) !== s.out[base + o - lo]) diffs.push(`HSEQUENCE ${i} +0x${o.toString(16)}`);
    }
  }
  return { c, diffs, checked, timbres };
}

test('HSEQUENCE records after the level chain: equal to the capture except playback progress', async () => {
  const { c, diffs, checked, timbres } = await sequenceChain();
  assert.deepEqual(diffs, []);
  assert.equal(c.mem.u32(0x404044), 4, 'record 0 playing');
  assert.equal(c.mem.u32(0x404060), 0x2314e + 0x20f000, 'trigger callback');
  assert.ok(checked > 8 * 0x718 - 0x640);
  // the driver got the TIMB lists of the two sequences the level loads (function 0x503)
  assert.equal(timbres.length, 2);
  assert.deepEqual([...timbres[0][1].subarray(0, 4)], [0x54, 0x49, 0x4d, 0x42]); // 'TIMB'
});

test('negative control: another default sequence volume (preference 0x1fe2e8) is detected', async () => {
  const { diffs } = await sequenceChain((g) => g.setd(0x1fe2e8, g.d(0x1fe2e8) + 1));
  assert.ok(diffs.includes('HSEQUENCE 0 +0x38') && diffs.includes('HSEQUENCE 0 +0x3c'), diffs.join(' '));
});
