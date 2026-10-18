// Whole-run replay of a run capture (tools/dosbox/capture_run.py): the run's own pass-0 loop
// head is the start state, the 70 Hz counter recorded at every main-loop step gives the tick
// schedule, and the loop-head dumps are the checkpoints. Shared by tests/unit/replay.test.js
// and tools/dev/replay_run.mjs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { runPass, STEPS } from '../../src/game/pass.js';
import { referenceAudio, installDigDriver } from '../../src/game/ail.js';
import { dosboxLowMemory } from '../../src/game/dos.js';
import { replayExclusions } from './segment.js';

const STEP_SITES = new Set(STEPS.map((x) => x[0]));
const ACC70 = S(0x144154); // accumulator of the 70 Hz Miles timer (slot 2)
const PIT_US = 5000; // [0x14425a] in the reference setup

export function loadRun(name) {
  const dir = path.join(DATA_ROOT, 'local/captures/runs', name);
  const ip = path.join(dir, 'index.json');
  if (!fs.existsSync(ip)) throw new Error(`SETUP FAILURE: missing run capture ${dir} (tools/dosbox/capture_run.py)`);
  const index = JSON.parse(fs.readFileSync(ip, 'utf8'));
  const schedule = JSON.parse(fs.readFileSync(path.join(dir, 'schedule.json'), 'utf8'));
  const start = new Uint8Array(fs.readFileSync(path.join(dir, 'start.bin')));
  if (crypto.createHash('sha256').update(start).digest('hex') !== index.start_sha256) {
    throw new Error('SETUP FAILURE: run start checksum mismatch');
  }
  const lo = parseInt(index.range[0], 16);
  const hi = parseInt(index.range[1], 16);
  const checkpoints = Object.keys(index.checkpoints).map(Number).sort((a, b) => a - b);
  const dump = (k) => {
    const b = new Uint8Array(fs.readFileSync(path.join(dir, `dump${k}.bin`)));
    if (crypto.createHash('sha256').update(b).digest('hex') !== index.checkpoints[k]) {
      throw new Error(`SETUP FAILURE: run dump ${k} checksum mismatch`);
    }
    return b;
  };
  return { name, dir, index, schedule, start, lo, hi, checkpoints, dump };
}

// Ticks of one pass: before each step site, inside swap_wait, and in the tail. Ticks recorded
// at stops that are not main-loop steps of the port (e.g. inline calls) carry over to the next
// step, so none are lost. A stop may also record the 70 Hz timer accumulator (third value):
// then the PIT interrupts after the last tick before that step are known too.
export function planPass(stops, startTick) {
  const before = new Map();
  const acc = new Map();
  let prev = startTick;
  let carry = 0;
  let swapInside = 0;
  let tail = 0;
  let afterLast = false; // after the last step 0x17724: the tail
  for (const [siteHex, rec] of stops) {
    const [tick, elapsed] = rec;
    const site = parseInt(siteHex, 16);
    if (site === 0x176bb) { // first stop after swap_wait: the counter restarted at 0
      swapInside = (elapsed - prev) & 0xff;
      carry += tick;
      prev = tick;
    } else {
      carry += (tick - prev) & 0xff;
      prev = tick;
    }
    if (site === 0x14741 || afterLast) {
      tail += carry;
      carry = 0;
      if (site === 0x14741 && rec.length > 2) acc.set(site, rec[2]);
      continue;
    }
    if (STEP_SITES.has(site)) {
      before.set(site, (before.get(site) || 0) + carry);
      carry = 0;
      if (rec.length > 2) acc.set(site, rec[2]);
      if (site === 0x17724) afterLast = true;
    }
  }
  tail += carry;
  return { before, swapInside, tail, acc };
}

// PIT interrupts between the port's state (after the ticks before `site`) and a recorded
// value of the 70 Hz accumulator: no tick may fall in between.
function pitGap(g, recorded) {
  const d = (recorded >>> 0) - g.m.u32(ACC70);
  if (d < 0 || d % PIT_US !== 0) throw new Error(`70 Hz accumulator ${recorded} not reachable from ${g.m.u32(ACC70)} without a tick`);
  return d / PIT_US;
}

// opts: strict (default true), last (passes), checkAt(k) -> bool (which checkpoints to
// compare), exclusions, onCheckpoint(k, diff), loopHeadAcc ('dump': at a checkpoint loop head
// the PIT interrupts after the last tick come from the dump's 70 Hz accumulator when the
// schedule does not record it; null: none)
export async function replayRun(run, opts = {}) {
  const { strict = true, checkAt = () => true, exclusions = replayExclusions(), loopHeadAcc = 'dump' } = opts;
  const last = Math.min(opts.last ?? run.schedule.length, run.schedule.length);
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(run.lo, run.start);
  const g = new Game(mem, { strict });
  let cur;
  let accDump = null;
  const u32 = (b, a) => (b[a - run.lo] | (b[a - run.lo + 1] << 8) | (b[a - run.lo + 2] << 16) | (b[a - run.lo + 3] << 24)) >>> 0;
  g.env = {
    timing: {
      ticksBefore: (_, site) => (site === 0x14741 ? cur.tail : cur.before.get(site) || 0),
      ticksElapsed: () => cur.swapInside,
      pitBefore: (gg, site) => {
        if (cur.acc.has(site)) return pitGap(gg, cur.acc.get(site));
        if (site === 0x14741 && accDump) return pitGap(gg, u32(accDump, ACC70));
        return 0;
      },
    },
    input: { takeMouseEvents: () => [] },
    audio: referenceAudio(),
    lowMemory: dosboxLowMemory(),
    video: { setDac() {}, framePixels: (x, y, w, h) => new Uint8Array(w * h) },
  };
  if (opts.wrapEnv) opts.wrapEnv(g.env, g);
  installDigDriver(g, opts.dig);
  const mask = exclusionMask(run.lo, run.hi, exclusions);
  const results = [];
  let tick0 = g.b(0xfe96a);
  for (let p = 0; p < last; p++) {
    cur = planPass(run.schedule[p], tick0);
    const k = p + 1;
    const check = run.checkpoints.includes(k) && checkAt(k);
    const expected = check ? run.dump(k) : null;
    accDump = loopHeadAcc === 'dump' ? expected : null;
    try {
      runPass(g);
    } catch (e) {
      results.push({ pass: p, stop: e.message });
      return { g, results, stopped: true };
    }
    tick0 = g.b(0xfe96a);
    if (check) {
      const d = diffRange(g.m, expected, run.lo, mask, g.m.u32(S(0x1a4200)) + 0x12);
      results.push({ checkpoint: k, ...d });
      if (opts.onCheckpoint) opts.onCheckpoint(k, d, g);
    }
  }
  return { g, results, stopped: false };
}

export function exclusionMask(lo, hi, exclusions) {
  const mask = new Uint8Array(hi - lo);
  for (const [a, b] of exclusions) mask.fill(1, Math.max(a, lo) - lo, Math.max(Math.min(b, hi), lo) - lo);
  return mask;
}

// differing bytes over the run's range minus the excluded ones and the pointer save-under
// (256 screen pixels at [0x1a4200] + 0x12, fed back by the original's pointer code, not
// replayed)
export function diffRange(m, expected, lo, mask, saveUnder) {
  let count = 0;
  const first = [];
  const live = m.u8a;
  for (let o = 0; o < mask.length; o++) {
    if (live[lo + o] === expected[o] || mask[o]) continue;
    const a = lo + o;
    if (a >= saveUnder && a < saveUnder + 256) continue;
    count++;
    if (first.length < 40) first.push([a, live[a], expected[o]]);
  }
  return { count, first };
}
