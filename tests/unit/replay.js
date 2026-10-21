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
import { gameTick } from '../../src/game/miles.js';
import { dosboxLowMemory } from '../../src/game/dos.js';
import { replayExclusions } from './segment.js';

const STEP_SITES = new Set(STEPS.map((x) => x[0]));
// Time points inside main-loop steps where the original reads a 70 Hz counter (the port calls
// timePoint there): a run that records a stop at one of them (capture_run.py INNER) has the
// ticks between the step's stop and that stop delivered at the read instead of before the next
// step. 0x36b1f panel clock, 0x2cee9 speech state start (0x2cf42 its phrase counter reset,
// 0x2cff0 the face's read of that counter),
// 0x2d04f/0x2d05c and 0x2d0b8/0x2d0c5
// the two face timers, 0x2d2d8 / 0x2d235 the scope opening / closing.
export const INNER_POINTS = new Set([0x36b1f, 0x2cee9, 0x2cf42, 0x2cff0, 0x2d04f, 0x2d05c, 0x2d0b8, 0x2d0c5, 0x2d2d8, 0x2d235]);
const ACC70 = S(0x144154); // accumulator of the 70 Hz Miles timer (slot 2)
const PIT_US = 5000; // [0x14425a] in the reference setup
const SLOT2_PERIOD = 14285; // [0x144194]: period of the 70 Hz timer (slot 2) [obs: r260 start]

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
  // mouse events, delivered at the loop head of their pass (capture_run.py ACTIONS)
  const ep = path.join(dir, 'events.json');
  const events = fs.existsSync(ep) ? JSON.parse(fs.readFileSync(ep, 'utf8')) : [];
  return { name, dir, index, schedule, start, lo, hi, checkpoints, dump, events };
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
  // PIT interrupts inside the AIL API lock (src/game/miles.js apiLock): between two stops
  // the slot-2 accumulator wrapped while the 70 Hz counter stayed, so the callback was
  // deferred; they are delivered at the lock taken in the earlier stop's step
  const lock = new Map();
  const hs = new Map(); // site -> recorded HSAMPLE [status, position] at its stop
  const hsNext = new Map(); // step site -> the states at the following stop
  let last = null; // [step site, tick, acc] of the previous step stop
  let lastHsSite = null;
  const inner = []; // {site, n, prev (the step it was recorded in), next, hs}
  let prevStep = 0x14741;
  for (const [siteHex, rec] of stops) {
    const [tick, elapsed] = rec;
    const site = parseInt(siteHex, 16);
    if (rec.length > 3 && (STEP_SITES.has(site) || site === 0x14741 || site === 0x176bb)) {
      hs.set(site, rec[3]);
      if (lastHsSite !== null) hsNext.set(lastHsSite, rec[3]);
      lastHsSite = site;
    }
    if (rec.length > 2 && STEP_SITES.has(site) && site !== 0x176bb) {
      if (last && last[1] === tick && rec[2] < last[2]) {
        const d = rec[2] + SLOT2_PERIOD - last[2];
        if (d % PIT_US !== 0) throw new Error(`accumulator ${rec[2]} at 0x${site.toString(16)} not reachable from ${last[2]}`);
        lock.set(last[0], (lock.get(last[0]) || 0) + d / PIT_US);
      }
      last = [site, tick, rec[2]];
    }
    if (site === 0x176bb) { // first stop after swap_wait: the counter restarted at 0
      swapInside = (elapsed - prev) & 0xff;
      carry += tick;
      prev = tick;
    } else {
      carry += (tick - prev) & 0xff;
      prev = tick;
    }
    if (INNER_POINTS.has(site) && !afterLast && site !== 0x14741) {
      inner.push({ site, n: carry, prev: prevStep, next: null, hs: rec.length > 3 ? rec[3] : null });
      carry = 0;
      continue;
    }
    if (site === 0x14741 || afterLast) {
      tail += carry;
      carry = 0;
      if (site === 0x14741 && rec.length > 2) acc.set(site, rec[2]);
      continue;
    }
    if (STEP_SITES.has(site)) {
      for (const e of inner) if (e.next === null) e.next = site;
      prevStep = site;
      before.set(site, (before.get(site) || 0) + carry);
      carry = 0;
      if (rec.length > 2) acc.set(site, rec[2]);
      if (site === 0x17724) afterLast = true;
    }
  }
  tail += carry;
  return { before, swapInside, tail, acc, lock, hs, hsNext, inner };
}

// PIT interrupts between the port's state (after the ticks before `site`) and a recorded
// value of the 70 Hz accumulator: no tick may fall in between.
function pitGap(g, recorded) {
  const d = (recorded >>> 0) - g.m.u32(ACC70);
  if (d < 0 || d % PIT_US !== 0) throw new Error(`70 Hz accumulator ${recorded} not reachable from ${g.m.u32(ACC70)} without a tick`);
  return d / PIT_US;
}

// The DMA clock of a run that records the HSAMPLE states (status, play position) at every
// stop: the captures' DMA follows host time, so instead of the nominal 92.88 ms per half the
// card moves to the other half at a PIT interrupt exactly when a playing sample's state in the
// port still differs from the state recorded at the stop the interrupts lead to (the next step
// stop; inside a step, for interrupts in the API lock, the stop after it). Between stops only
// timer callbacks run, none of which reads sample state, so mixing at the first interrupts of
// a gap equals mixing anywhere in it.
export function recordedDmaClock(g, targetOf) {
  const base = referenceAudio();
  let half = g.d(0x1fe370) & 1;
  return {
    ...base,
    callDriver: () => 0,
    pitInterrupt: () => {
      const t = targetOf();
      if (!t) return;
      let playing = false;
      for (let i = 0; i < t.length; i++) {
        const h = 0x84c038 + i * 0x894;
        if (g.m.u32(h + 4) !== 4) continue;
        playing = true;
        if (t[i][0] !== 4 || t[i][1] !== g.m.u32(h + 0x18)) {
          half ^= 1;
          return;
        }
      }
      // no sample playing: the card keeps running at host speed, so the idle mixes follow
      // (until the service stops the DMA after the third) [obs: r500b mixer flags 0x144f74 =
      // 0x10 at loop heads 270..340 after two samples ended together]
      if (!playing && g.m.u32(g.d(0x1e4888) + 0x54) !== 0) half ^= 1;
    },
    dmaHalf: () => half,
    dmaPosition: () => ({ running: false, half, us: 0, halfUs: 92880 }),
  };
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
  let curSite = 0;
  let target = null;
  // the sound card's DMA clock: from the recorded sample states when the run has them
  const recordedDma = (opts.dmaClock ?? (run.schedule.some((p) => p.some(([, r]) => r.length > 3)) ? 'recorded' : 'nominal')) === 'recorded';
  let accDump = null;
  const u32 = (b, a) => (b[a - run.lo] | (b[a - run.lo + 1] << 8) | (b[a - run.lo + 2] << 16) | (b[a - run.lo + 3] << 24)) >>> 0;
  g.env = {
    timing: {
      ticksBefore: (_, site) => {
        curSite = site;
        target = cur.hs.get(site) || null;
        // ticks recorded at an inner time point the port did not pass stay before this step
        let left = 0;
        for (const e of cur.inner) if (!e.used && e.next === site) { e.used = true; left += e.n; }
        return (site === 0x14741 ? cur.tail : cur.before.get(site) || 0) + left;
      },
      at: (gg, site) => {
        if (!INNER_POINTS.has(site)) return;
        const e = cur.inner.find((x) => !x.used && x.site === site && x.prev === curSite);
        if (!e) return; // not recorded (a capture without this stop)
        e.used = true;
        if (e.hs) target = e.hs;
        for (let n = e.n; n > 0; n--) gameTick(gg);
      },
      pitInLock: () => {
        const n = cur.lock.get(curSite) || 0;
        cur.lock.delete(curSite);
        if (n) target = cur.hsNext.get(curSite) || null; // inside the step: aiming at its end
        return n;
      },
      ticksElapsed: () => {
        target = cur.hs.get(0x176bb) || null; // the ticks inside swap_wait: its first stop after
        return cur.swapInside;
      },
      pitBefore: (gg, site) => {
        if (cur.acc.has(site)) return pitGap(gg, cur.acc.get(site));
        if (site === 0x14741 && accDump) return pitGap(gg, u32(accDump, ACC70));
        return 0;
      },
    },
    input: {
      takeMouseEvents: () => {
        const out = run.events.filter((e) => e.pass === curPass).map(({ ax, bx, cx, dx }) => ({ ax, bx, cx, dx }));
        curPass = -1; // once per pass
        return out;
      },
    },
    audio: recordedDma ? recordedDmaClock(g, () => target) : referenceAudio(),
    lowMemory: dosboxLowMemory(),
    video: { setDac() {}, framePixels: (x, y, w, h) => new Uint8Array(w * h) },
  };
  if (opts.wrapEnv) opts.wrapEnv(g.env, g);
  installDigDriver(g, opts.dig);
  const mask = exclusionMask(run.lo, run.hi, exclusions);
  const results = [];
  let tick0 = g.b(0xfe96a);
  let curPass = 0;
  for (let p = 0; p < last; p++) {
    curPass = p;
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
    if (opts.afterPass) opts.afterPass(k, g); // loop head k reached (any pass)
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
