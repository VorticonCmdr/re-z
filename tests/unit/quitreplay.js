// Replay of a quit / pause capture (tools/dosbox/capture_quit.py): the run's own loop head
// Q-1 is the start state; every stop of the original from there on is in stops.json in order:
// [static eip, [0xfe96a], [0xfe96d], slot-2 accumulator, [0xf3f13], extra]. The port runs
// strictly with an environment that delivers exactly what the original took between its
// stops:
//   - main-loop passes: the tick schedule of tests/unit/replay.js planPass (ticks before each
//     step, inside swap_wait, in the tail), the INT 9 deliveries of the pass at its loop head;
//   - from the first time point of a leave path (0x178a0 quit keys, 0x180ed pause) on: a
//     cursor over the stops. Each time point the translated code passes (src/game/timepoint.js:
//     the dialogs' swap calls and returns, the teardown, the front end, the level set-up), each
//     retrace wait (env.frame: the next retrace wait's RET), each swap wait (SVGA: the stop
//     after its wait loop 0x816ff; VGA: 0x817f1) and AIL_delay (its RET 0xacb11) moves the
//     cursor to the next stop at that address: the ticks between are applied (70 Hz ticks with
//     their PIT interrupts), the keyboard (0x6e5d4: AL) and mouse (0x11ec3: AX..DX) interrupts
//     logged on the way are delivered in order, then the PIT interrupts after the last tick
//     (slot-2 accumulator). Interrupts taken at a paused stop (input injected there) belong
//     to that stop.
// Ticks between two stops: the recorded counters minus the port's (the port has run the same
// code, so a counter reset by the code is reset in the port too): max of the [0xf3f13] and
// [0xfe96a] differences, each of which a reset can only lower.
// Every cursor move checks [0xfe96a] and [0xf3f13] against the stop it reaches (timing.errors).
// Dev aids (tools/dev/quit_replay.mjs): QUIT_PARTIAL=1 reads a capture still being written (no
// stops checksum yet), QUIT_TRACE=1 prints every cursor move, PORT_OUT=prefix writes the port's
// memory at every dump.
import '../../src/game/level.js'; // module order: see src/game/bootlevel.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { STEPS, runPass, runModalFrame } from '../../src/game/pass.js';
import { gameTick, pitInterruptsWithoutTick, pitInterrupt } from '../../src/game/miles.js';
import { keyEvent, mouseEvent } from '../../src/game/input.js';
import { installDigDriver, restoreDriverLinks } from '../../src/game/ail.js';
import { dosboxLowMemory, DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { bootEnvironment, restartLevel } from '../../src/game/bootlevel.js';
import { bootAudio, withMdiImage, BOOT_DRIVERS } from '../../src/game/boot-input.js';
import { planPass, recordedDmaClock, exclusionMask } from './replay.js';
import { replayExclusions } from './segment.js';

export const LOOP = 0x14741;
export const KEYIRQ = 0x6e5d4;
export const HANDLER = 0x11ec3;
const ACC70 = S(0x144154);
const PIT_US = 5000;
const RETRACE_RETS = new Set([0x824a6, 0x82475, 0x814bb]);
const FRAMEWAIT_SITES = new Set([0x82445, 0x82475, 0x82476, 0x824a6, 0x814a5, 0x814bb, 0x816ff, 0x81712, 0x817f1, 0xacad5, 0xacb11]);
const STEP_SITES = new Set(STEPS.map((x) => x[0]));
const LEAVE_POINTS = new Set([0x178a0, 0x180ed]);
// time points without a recorded stop: the code resets the tick counter [0xf3f13] there
const RESET_POINTS = new Set([0x513c6, 0x13e0b]);
// time points inside main-loop steps (tick counter reads)
const INNER_POINTS = new Set([0x36b1f, 0x2cee9, 0xa1355, 0xa149c, 0xa2c08, 0xa2c75, 0xa2d4f]);
// time points a cursor move may not pass (the port reaches each of them itself)
const BOUNDARIES = new Set([0x14741, 0x8b317, 0x8b47e, 0x8b480, 0x892cf, 0x13ae4, 0x5130d, 0x5159c, 0x55e16, 0x56018, 0x180ed, 0x18223, 0x81c9b, 0x81d36]);

export function loadQuit(name) {
  const dir = path.join(DATA_ROOT, 'local/captures/quit', name);
  const ip = path.join(dir, 'index.json');
  if (!fs.existsSync(ip)) throw new Error(`SETUP FAILURE: missing quit capture ${dir} (tools/dosbox/capture_quit.py)`);
  const index = JSON.parse(fs.readFileSync(ip, 'utf8'));
  const raw = fs.readFileSync(path.join(dir, 'stops.json'));
  if (!(process.env.QUIT_PARTIAL === '1' && !index.stops_sha256) && crypto.createHash('sha256').update(raw).digest('hex') !== index.stops_sha256) throw new Error('SETUP FAILURE: stops.json checksum mismatch');
  const stops = JSON.parse(raw).map(([e, fe96a, fe96d, acc, f3f13, extra]) => ({ site: parseInt(e, 16), fe96a, fe96d, acc, f3f13, extra }));
  const lo = parseInt(index.range[0], 16);
  const hi = parseInt(index.range[1], 16);
  const dump = (tag) => {
    const d = index.dumps[tag];
    if (!d) throw new Error(`SETUP FAILURE: no dump ${tag}`);
    const b = new Uint8Array(fs.readFileSync(path.join(dir, d.file)));
    if (crypto.createHash('sha256').update(b).digest('hex') !== d.sha256) throw new Error(`SETUP FAILURE: dump ${tag} checksum mismatch`);
    return b;
  };
  const isInt = (s) => s.site === KEYIRQ || s.site === HANDLER;
  // loop-head stops (not repeats)
  const heads = [];
  stops.forEach((s, i) => { if (s.site === LOOP && !s.extra.repeat) heads.push(i); });
  return { name, dir, index, stops, lo, hi, dump, isInt, heads };
}

const hsArray = (hs) => {
  if (!hs) return undefined;
  const a = Array.from({ length: 16 }, () => [0, 0]);
  for (const [i, st, pos] of hs) a[i] = [st, pos];
  return a;
};

// the stops after stop index `from` up to and including stop `to` as a capture_run schedule
// entry (main-loop call sites and the loop head; interrupts, repeats and frame waits left out)
export function passSchedule(cap, from, to) {
  const out = [];
  for (let i = from + 1; i <= to; i++) {
    const s = cap.stops[i];
    if (cap.isInt(s) || s.extra.repeat || FRAMEWAIT_SITES.has(s.site)) continue;
    const rec = [s.fe96a, s.fe96d, s.acc];
    const hs = hsArray(s.extra.hs);
    if (hs) rec.push(hs);
    out.push([`0x${s.site.toString(16)}`, rec]);
  }
  return out;
}

// The recorded environment. `onPoint(site, stopIndex, g)` is called after every cursor move.
// Negative controls: retraceTicks false = the ticks of the retrace waits are not taken there
// (they come with the next time point); skipPoints = time points ignored (their ticks come with
// the next one); lockedPending false = PIT interrupts are never placed inside an API lock.
export function recordedTiming(cap, g, { onPoint, startHead = 0, retraceTicks = true, skipPoints = [], lockedPending = true } = {}) {
  const st = cap.stops;
  const errors = [];
  const passes = [];
  const timerStops = [];
  const resets = [];
  const missing = new Set();
  const pitCounts = [];
  const lockedPits = [];
  const seqStarts = [];
  let seqDiff = null;
  const inner = [];
  let innerFrom = 0;
  const recorded = new Set(st.map((s) => s.site));
  let mode = 'pass';
  let cursor = cap.heads[startHead]; // stop index of the state the port is in
  let cur = null; // planPass of the current pass
  let passEnd = -1; // stop index where the current pass's planned part ends
  let curSite = 0;
  let target = null;
  let skipPit = false;
  let pendingInput = [];

  const nextHeadAfter = (i) => cap.heads.find((h) => h > i);
  function planFrom(head) {
    // the pass from loop head stop `head`: up to the next loop head, or up to a leave path's
    // first time point when it comes first
    const next = nextHeadAfter(head);
    let end = next === undefined ? st.length - 1 : next;
    for (let i = head + 1; i < end; i++) if (LEAVE_POINTS.has(st[i].site) && !st[i].extra.repeat) { end = i; break; }
    passEnd = end;
    cursor = head;
    cur = planPass(passSchedule(cap, head, end), g.b(0xfe96a));
    innerFrom = head + 1;
    // the keyboard / mouse interrupts of the planned part go to the loop head
    pendingInput = [];
    for (let i = head + 1; i < end; i++) {
      const s = st[i];
      if (s.site === KEYIRQ) pendingInput.push({ key: s.extra.al, at: i, last: s.extra.last });
      else if (s.site === HANDLER) pendingInput.push({ mouse: { ax: s.extra.ax, bx: s.extra.bx, cx: s.extra.cx, dx: s.extra.dx }, at: i });
    }
    passes.push({ head, end, input: pendingInput.map(({ key, mouse, at, last }) => ({ key, mouse, at, last })) });
  }

  function ticksTo(s) {
    const d1 = (s.f3f13 - g.d(0xf3f13)) | 0;
    const d2 = (s.fe96a - g.b(0xfe96a)) | 0;
    return Math.max(d1, d2, 0);
  }
  function applyTo(i) {
    const s = st[i];
    target = s.extra.hs ? hsArray(s.extra.hs) : null;
    const n = ticksTo(s);
    for (let k = 0; k < n; k++) gameTick(g);
  }
  function deliver(s) {
    if (s.site === KEYIRQ) keyEvent(g, s.extra.al);
    else mouseEvent(g, { ax: s.extra.ax, bx: s.extra.bx, cx: s.extra.cx, dx: s.extra.dx });
  }
  // the PIT interrupts after the last tick: from the whole Miles timer table when the stop
  // recorded it (extra.tt: accumulators of every running timer; also while the 70 Hz timer is
  // not running), else from the 70 Hz timer's accumulator
  function pitTo(s) {
    if (s.extra.tt) { pitTable(s); return; }
    const d = (s.acc >>> 0) - g.m.u32(ACC70);
    if (d < 0 || d % PIT_US !== 0) {
      errors.push({ stop: cursor, site: s.site.toString(16), error: `accumulator ${s.acc} not reachable from ${g.m.u32(ACC70)}` });
      return;
    }
    pitInterruptsWithoutTick(g, d / PIT_US);
  }
  function tableEqual(tt) {
    for (let k = 0; k < 16; k++) {
      const st2 = tt[k * 4] | (tt[k * 4 + 1] << 8);
      if (st2 !== 2) continue;
      const o = 0x40 + k * 4;
      const acc = (tt[o] | (tt[o + 1] << 8) | (tt[o + 2] << 16) | (tt[o + 3] << 24)) >>> 0;
      if (g.d(0x14410c + k * 4) !== 2 || g.d(0x14414c + k * 4) !== acc) return false;
    }
    return true;
  }
  // The PIT interrupts up to a stop: as many as make every running timer's accumulator equal
  // to the recorded one; of these, the last k fell inside an AIL API lock (taken and released
  // between the stops) when the stop shows callbacks still due (the pending counts 0x1441cc):
  // inside the lock they only count (src/game/miles.js), the next unlocked interrupt runs them.
  function pitTable(s) {
    const tt = Buffer.from(s.extra.tt, 'hex');
    const u32 = (o) => (tt[o] | (tt[o + 1] << 8) | (tt[o + 2] << 16) | (tt[o + 3] << 24)) >>> 0;
    const us = g.d(0x14425a);
    const run = [];
    for (let k = 0; k < 16; k++) if (g.d(0x14410c + k * 4) === 2 && u32(k * 4) === 2) run.push(k);
    // arithmetic: the accumulators after i interrupts, the wraps of each interrupt
    const acc = run.map((k) => g.d(0x14414c + k * 4));
    const per = run.map((k) => g.d(0x14418c + k * 4));
    const wraps = [];
    let n = -1;
    for (let i = 0; i <= 400; i++) {
      if (run.every((k, j) => acc[j] === u32(0x40 + k * 4))) { n = i; break; }
      const w = [];
      run.forEach((k, j) => { acc[j] += us; if (acc[j] >= per[j]) { acc[j] -= per[j]; w.push(j); } });
      wraps.push(w);
    }
    if (n < 0) { errors.push({ stop: cursor, site: s.site.toString(16), error: 'timer table not reached within 400 PIT interrupts' }); return; }
    const want = run.map((k) => u32(0xc0 + k * 4));
    const have = run.map((k) => g.d(0x1441cc + k * 4));
    let locked = -1;
    for (let k = 0; k <= n && locked < 0; k++) {
      const p = have.slice();
      for (let i = n - k; i < n; i++) for (const j of wraps[i]) p[j]++;
      if (k > 0 && !lockedPending) break;
      if (k < n && have.some((v) => v)) continue; // due callbacks would run at an unlocked interrupt
      if (p.every((v, j) => v === want[j])) locked = k;
    }
    if (locked < 0 && !lockedPending) locked = 0;
    if (locked < 0) { errors.push({ stop: cursor, site: s.site.toString(16), error: 'pending timer callbacks not reproducible' }); return; }
    for (let i = 0; i < n - locked; i++) {
      if (pitInterrupt(g) > 0) { errors.push({ stop: cursor, site: s.site.toString(16), error: 'a 70 Hz tick inside the PIT gap' }); return; }
    }
    if (locked) {
      g.setd(0x144262, g.d(0x144262) + 1);
      for (let i = 0; i < locked; i++) pitInterrupt(g);
      g.setd(0x144262, g.d(0x144262) - 1);
      lockedPits.push({ stop: cursor, site: s.site.toString(16), n: locked });
    }
    pitCounts.push(n);
  }
  // the recorded head of the first MIDI sequence record (extra.sq, newer captures): the first
  // stop where the port's differs (diagnostics: timing.seqDiff)
  function checkSeq(i) {
    const s = st[i];
    if (!s.extra.sq || seqDiff) return;
    const want = Buffer.from(s.extra.sq, 'hex');
    for (let k = 0; k < want.length; k++) {
      if (g.m.u8(0x404040 + k) !== want[k]) { seqDiff = { stop: i, site: s.site.toString(16), offset: k, port: g.m.u8(0x404040 + k), orig: want[k] }; return; }
    }
  }
  function check(i) {
    checkSeq(i);
    const s = st[i];
    if (g.b(0xfe96a) !== s.fe96a || g.d(0xf3f13) !== s.f3f13) {
      errors.push({ stop: i, site: s.site.toString(16), port: [g.b(0xfe96a), g.d(0xf3f13)], orig: [s.fe96a, s.f3f13] });
    }
  }
  // move the cursor to stop j: ticks and interrupts on the way, the PIT gap at j, then the
  // interrupts taken at j while it was paused (followed by a repeat of j)
  function advance(j) {
    for (let i = cursor + 1; i <= j; i++) {
      const s = st[i];
      if (cap.isInt(s)) { applyTo(i); deliver(s); }
    }
    applyTo(j);
    pitTo(st[j]);
    check(j);
    let k = j + 1;
    while (k < st.length && cap.isInt(st[k])) k++;
    if (k < st.length && k > j + 1 && st[k].site === st[j].site && st[k].extra.repeat) {
      for (let i = j + 1; i < k; i++) { applyTo(i); deliver(st[i]); }
      applyTo(k);
      pitTo(st[k]);
      j = k;
    }
    cursor = j;
    if (process.env.QUIT_TRACE) console.log(`  cursor -> ${j} 0x${st[j].site.toString(16)} fe96a ${g.b(0xfe96a)} f3f13 ${g.d(0xf3f13)} clk ${g.b(0x1d5b05)}:${g.w(0x1d5b03)} sq ${Buffer.from(g.m.u8a.subarray(0x404040, 0x404080)).toString("hex")}`);
  }
  function findNext(pred, what) {
    for (let i = cursor + 1; i < st.length; i++) {
      const s = st[i];
      if (cap.isInt(s) || s.extra.repeat) continue;
      if (pred(s)) return i;
      // the port announces these itself: passing one means it skipped original code
      if (BOUNDARIES.has(s.site)) throw new Error(`replay: looking for a stop ${what} after stop ${cursor}, passed 0x${s.site.toString(16)} at ${i}`);
    }
    throw new Error(`replay: no stop ${what} after stop ${cursor}`);
  }
  // 0xb2381, the status store of AIL_start_sequence (no stop recorded there): whether the first
  // PIT interrupt of the gap to the next stop fell before it. The next stop's recorded head of
  // the sequence record (extra.sq, record 0x404040 only) counts the service periods the
  // sequence got (+0x34); when that is one less than the MIDI service's periods in the gap (by
  // the timer accumulators), the interrupts up to the service's first period come first.
  function seqStatusPoint(seq) {
    if (mode !== 'cursor' || seq !== 0x404040) return;
    let j = cursor + 1;
    while (j < st.length && (cap.isInt(st[j]) || st[j].extra.repeat)) j++;
    const s = st[j];
    if (!s || !s.extra.sq || !s.extra.tt) return;
    const tt = Buffer.from(s.extra.tt, 'hex');
    const sq = Buffer.from(s.extra.sq, 'hex');
    const count = sq.readUInt32LE(0x34);
    if (sq.readUInt32LE(4) !== 4) return;
    const slot = [...Array(15).keys()].find((k) => g.d(0x1440cc + k * 4) === S(0xb0cc0) && g.d(0x14410c + k * 4) === 2);
    if (slot === undefined) return;
    const us = g.d(0x14425a), per = g.d(0x14418c + slot * 4), want = tt.readUInt32LE(0x40 + slot * 4);
    let acc = g.d(0x14414c + slot * 4);
    let wraps = 0, first = -1;
    for (let i = 0; i < 400 && acc !== want; i++) { acc += us; if (acc >= per) { acc -= per; wraps++; if (first < 0) first = i; } }
    if (acc !== want || first < 0 || count !== wraps - 1) return;
    for (let i = 0; i <= first; i++) pitInterrupt(g);
    seqStarts.push({ stop: cursor, pits: first + 1 });
  }
  function at(gg, site, arg) {
    if (skipPoints.includes(site)) return;
    if (site === 0xb2381) { seqStatusPoint(arg); return; }
    if (mode === 'pass' && INNER_POINTS.has(site)) { innerPoint(site); return; }
    if (RESET_POINTS.has(site)) {
      // the code resets [0xf3f13] here (no stop recorded): of the ticks up to the next stop,
      // those before the reset are the [0xfe96a] difference minus the counter at that stop
      if (mode !== 'cursor') return;
      const s = st[cursor + 1];
      const n = ((s.fe96a - g.b(0xfe96a)) | 0) - s.f3f13;
      if (n < 0) throw new Error(`replay: counter reset 0x${site.toString(16)}: stop ${cursor + 1} has more ticks after it than in all`);
      for (let k = 0; k < n; k++) gameTick(g);
      resets.push({ site, stop: cursor + 1, ticks: n });
      return;
    }
    if (mode === 'pass') {
      if (!LEAVE_POINTS.has(site)) return; // the pass schedule covers the pass
      if (st[passEnd].site !== site) throw new Error(`replay: time point 0x${site.toString(16)} not at the end of the planned pass (stop ${passEnd})`);
      // the ticks of the tail up to this point (planPass: after the last step)
      for (let n = cur.tail; n > 0; n--) gameTick(g);
      target = st[passEnd].extra.hs ? hsArray(st[passEnd].extra.hs) : null;
      cursor = passEnd;
      pitTo(st[passEnd]);
      check(passEnd);
      mode = 'cursor';
      g.env.frame = frame; // retrace waits: the recorded frames
      if (onPoint) onPoint(site, cursor, g);
      return;
    }
    if (!recorded.has(site)) { missing.add(site); return; } // a capture without this stop
    const j = findNext((s) => s.site === site, `at 0x${site.toString(16)}`);
    advance(j);
    if (onPoint) onPoint(site, cursor, g);
  }
  // a point inside a main-loop step (planned pass): the ticks recorded between the step's stop
  // and this stop are taken here instead of before the next step
  function innerPoint(site) {
    let i = innerFrom;
    while (i < passEnd && !(st[i].site === site && !st[i].extra.repeat)) i++;
    if (i >= passEnd) return; // not recorded in this pass (a capture without this stop)
    innerFrom = i + 1;
    let prev = i - 1;
    while (prev > cursor && (cap.isInt(st[prev]) || st[prev].extra.repeat || FRAMEWAIT_SITES.has(st[prev].site))) prev--;
    const n = (st[i].fe96a - st[prev].fe96a) & 0xff;
    let next = i + 1;
    while (next < passEnd && !STEP_SITES.has(st[next].site)) next++;
    const ns = st[next].site;
    if (!STEP_SITES.has(ns) || (cur.before.get(ns) || 0) < n) throw new Error(`replay: inner point 0x${site.toString(16)} at stop ${i}: ${n} ticks not before step 0x${ns.toString(16)}`);
    cur.before.set(ns, cur.before.get(ns) - n);
    for (let k = 0; k < n; k++) gameTick(g);
    if (st[i].extra.tt) pitTable(st[i]); // and the PIT interrupts after the last tick
    inner.push({ site, stop: i, ticks: n });
  }
  function frame() {
    if (mode !== 'cursor') throw new Error('replay: retrace wait during a planned pass');
    const j = findNext((s) => RETRACE_RETS.has(s.site), 'at a retrace wait RET');
    if (!retraceTicks) { cursor = j; return; }
    advance(j);
  }
  // the next loop head: back to the planned passes
  function toLoopHead() {
    const j = findNext((s) => s.site === LOOP, 'at the loop head');
    advance(j);
    mode = 'pass';
    delete g.env.frame;
    planFrom(j);
    if (onPoint) onPoint(LOOP, j, g);
  }

  planFrom(cursor);
  const timing = {
    errors,
    passes,
    get mode() { return mode; },
    get cursor() { return cursor; },
    toLoopHead,
    frame,
    at,
    // the 70 Hz callback stops: every tick up to the next stop came before (the next stop must
    // show the timer service stopped: accumulator 0)
    timerStop: () => {
      if (mode !== 'cursor') throw new Error('replay: 70 Hz timer released during a planned pass');
      const s = st[cursor + 1];
      // the game's timer (slot of the callback 0x6e84c) must be stopped at that stop: its status
      // in the recorded timer table, else (older captures) the accumulator the restart cleared
      let running;
      if (s.extra.tt) {
        const tt = Buffer.from(s.extra.tt, 'hex');
        const slot = [...Array(16).keys()].find((k) => g.d(0x1440cc + k * 4) === S(0x6e84c));
        running = slot !== undefined && (tt[slot * 4] | (tt[slot * 4 + 1] << 8)) === 2;
      } else running = s.acc !== 0;
      if (running) throw new Error(`replay: timer released, but stop ${cursor + 1} shows it running`);
      const n = Math.max((s.fe96a - g.b(0xfe96a)) | 0, 0);
      for (let k = 0; k < n; k++) gameTick(g);
      timerStops.push({ stop: cursor + 1, ticks: n });
    },
    timerStops,
    resets,
    lockedPits,
    seqStarts,
    get seqDiff() { return seqDiff; },
    inner,
    missing,
    ticksBefore: (gg, site) => {
      if (mode === 'cursor') {
        if (site !== LOOP) throw new Error(`replay: step 0x${site.toString(16)} in cursor mode`);
        toLoopHead();
        skipPit = true;
        return 0;
      }
      curSite = site;
      target = cur.hs.get(site) || null;
      if (site === LOOP) {
        const n = cur.tail;
        return n;
      }
      return cur.before.get(site) || 0;
    },
    pitInLock: () => {
      if (mode === 'cursor') return 0;
      const n = cur.lock.get(curSite) || 0;
      cur.lock.delete(curSite);
      if (n) target = cur.hsNext.get(curSite) || null;
      return n;
    },
    ticksElapsed: (gg) => {
      if (mode === 'cursor') {
        const j = findNext((s) => s.site === 0x816ff, 'at the SVGA swap wait');
        advance(j);
        return 0;
      }
      target = cur.hs.get(0x176bb) || null;
      return cur.swapInside;
    },
    pitBefore: (gg, site) => {
      if (skipPit) { skipPit = false; return 0; }
      if (mode === 'cursor') return 0;
      if (site === LOOP) {
        // the end of a planned pass: the cursor moves to the next loop head
        const s = st[passEnd];
        const d = (s.acc >>> 0) - g.m.u32(ACC70);
        if (d < 0 || d % PIT_US !== 0) throw new Error(`replay: accumulator at loop head stop ${passEnd}`);
        // after the PIT gap the port is at that loop head; the test calls loopHead() then
        nextPass = passEnd;
        return d / PIT_US;
      }
      if (cur.acc.has(site)) {
        const d = (cur.acc.get(site) >>> 0) - g.m.u32(ACC70);
        if (d < 0 || d % PIT_US !== 0) throw new Error(`replay: 70 Hz accumulator at 0x${site.toString(16)}`);
        return d / PIT_US;
      }
      return 0;
    },
    // called by the test at each loop head reached by runPass
    loopHead: () => {
      if (nextPass === null) throw new Error('replay: loop head without a planned pass end');
      const h = nextPass;
      nextPass = null;
      check(h);
      planFrom(h);
      if (onPoint) onPoint(LOOP, h, g);
    },
    takeEvents: () => {
      const out = pendingInput.map(({ key, mouse }) => (mouse ? { mouse } : { key }));
      pendingInput = [];
      return out;
    },
    target: () => target,
  };
  let nextPass = null;
  return timing;
}

// A Game at the capture's loop head `tag` with the recorded environment and the boot's
// environment for the way back (DOS, VBE answers, Miles driver loaders).
export async function replayGame(cap, { startTag, startHead = 0, onPoint, framePixels, retraceTicks, skipPoints, lockedPending } = {}) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(cap.lo, cap.dump(startTag));
  const g = new Game(mem, { strict: true });
  const timing = recordedTiming(cap, g, { onPoint, startHead, retraceTicks, skipPoints, lockedPending });
  const dac = new Uint8Array(768);
  const env = bootEnvironment({ fs: await nodeSyncFS(), dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  delete env.frame;
  const audio = recordedDmaClock(g, () => timing.target());
  // the MIDI driver file where the front end's re-install reads it (src/game/boot-input.js)
  env.audio = bootAudio(undefined, withMdiImage(await gameFile('hd:SBPRO2.MDI')));
  g.env = {
    ...env,
    timing,
    input: { takeEvents: () => timing.takeEvents() },
    audio: { ...env.audio, ...audio },
    lowMemory: dosboxLowMemory(),
    // the DAC the port uploads (6-bit components), compared with the capture's DAC reads
    // (both paths: the fader's per-entry uploads and the block writes of FUN_0008269d, dac)
    video: { ...env.video, dac, setDac: (i, r, gg, b) => { dac[i * 3] = r; dac[i * 3 + 1] = gg; dac[i * 3 + 2] = b; },
      framePixels: framePixels || ((x, y, w, h) => new Uint8Array(w * h)) },
  };
  g.dac = dac;
  installDigDriver(g);
  // the install's links in the DPMI block (not in the capture range): service timer handles,
  // descriptor shutdown callbacks
  restoreDriverLinks(g, BOOT_DRIVERS);
  // the installed Miles drivers keep DOS handle 6 open since the first start-up [obs:
  // src/game/boot-input.js bootAudio]; the sound restart of the front end closes and reopens it
  g.env.ailHandle = 6;
  return { g, timing };
}

// stop index -> dump tag
export function dumpStops(cap) {
  const m = new Map();
  for (const [tag, d] of Object.entries(cap.index.dumps)) m.set(d.stop === 0 ? 0 : d.stop - 1, tag);
  return m;
}

// Run a capture through the port: pass Q-1 (planned), pass Q with the keys, the dialog frames
// (runModalFrame), then either the way back (restartLevel with the recorded frame driver; the
// new level's loop heads 0..2) or the game again (loop heads Q+1..Q+3). Every dump is compared
// when the replay reaches its stop: byte for byte over the capture range minus `exclusions`.
export async function replayCapture(cap, { exclusions = replayExclusions(), classes = quitClasses, log = () => {}, wrap, retraceTicks, skipPoints, lockedPending } = {}) {
  const tags = dumpStops(cap);
  const compares = [];
  const mask = exclusionMask(cap.lo, cap.hi, exclusions);
  const startTag = tags.get(cap.heads[0]);
  let g;
  const onPoint = (site, i) => {
    const tag = tags.get(i);
    if (!tag || tag === startTag) return;
    if (process.env.PORT_OUT) fs.writeFileSync(`${process.env.PORT_OUT}.${tag}.bin`, g.m.u8a.subarray(cap.lo, cap.hi));
    const want = cap.dump(tag);
    const cls = classes(g);
    const m2 = mask.slice();
    const hidden = {};
    for (const { lo, hi, cls: c } of cls) {
      let n = 0;
      for (let a = Math.max(lo, cap.lo); a < Math.min(hi, cap.hi); a++) {
        if (!mask[a - cap.lo] && !m2[a - cap.lo] && g.m.u8a[a] !== want[a - cap.lo]) n++;
        m2[a - cap.lo] = 1;
      }
      hidden[c] = (hidden[c] || 0) + n;
    }
    const d = diffRuns(g.m.u8a, want, cap.lo, m2);
    const dacFile = path.join(cap.dir, `dac_${tag}.bin`);
    if (fs.existsSync(dacFile)) {
      const want = new Uint8Array(fs.readFileSync(dacFile));
      if (want.length !== 768) throw new Error(`SETUP FAILURE: ${dacFile} is not 768 bytes`);
      let n = 0;
      for (let k = 0; k < 768; k++) if (g.dac[k] !== want[k]) n++;
      d.dac = n;
    }
    compares.push({ tag, stop: i, site, hidden, ...d });
    log(`dump ${tag}: ${d.count}`);
  };
  const r0 = await replayGame(cap, { startTag, onPoint, retraceTicks, skipPoints, lockedPending });
  g = r0.g;
  const timing = r0.timing;
  if (wrap) wrap(g, timing);
  const out = { compares, timing, g, frames: 0, result: null };
  try {
    const pass = () => {
      const r = runPass(g);
      if (r === 'continue') timing.loopHead();
      return r;
    };
    if (pass() !== 'continue') throw new Error('pass Q-1 did not continue');
    let r = pass();
    while (r === 'modal') {
      out.frames++;
      r = runModalFrame(g);
      if (out.frames > 500) throw new Error('dialog did not end');
    }
    out.result = r;
    if (typeof r === 'object' && r && r.exit) {
      out.level = restartLevel(g, r, { input: { frame: timing.frame } });
      timing.toLoopHead();
      for (let k = 0; k < 2; k++) if (pass() !== 'continue') throw new Error('new level pass');
    } else {
      // back in the game: the dialog's tail ended at the next loop head (timing.toLoopHead)
      for (let k = 0; k < 2; k++) if (pass() !== 'continue') throw new Error('pass after the dialog');
    }
  } catch (e) {
    out.stop = e.stack || String(e);
  }
  return out;
}

// Bytes the quit replays compare but do not reproduce, by class (live addresses); the tests
// assert how many differing bytes each class hides at every dump.
//   pointer: the pointer save-under ([0x1a4200] + 0x12, 256 bytes): screen pixels the pointer
//     code reads from video memory (not captured; as tests/unit/replay.js);
//   page: the scratch buffer 0x1a4208 (1 KB) through which FUN_0003dc2c copies the displayed
//     page to the draw page (FUN_00017ee0: the dialogs and the pause): it keeps the last piece,
//     pixels of video memory (later code reuses the buffer's first bytes);
//   vga: [0xfe96f..0xfe973], [0xfe975]: VGA graphics controller / sequencer registers the VGA
//     pointer redraw and the loading-picture tick read (FUN_0008153d, FUN_000815b4: port reads,
//     hardware state; env.video.vga is not modelled) [static: src/game/timer.js];
//   stack: the run-time's stack, from its limit [0x143e60] = live 0x3fd64a to the top of obj3
//     (tests/unit/boot-exclusions.js; the port does not model stack contents);
//   stdio: the Watcom C stdio the port does not model (src/game/stdio.js): its heap blocks after
//     the 8 HSEQUENCE records, live 0x407880..0x40a000 (stdio buffers: they hold bytes of
//     COPTIONS.XMI, SFX.LST, JFX.LST and CLICK5R.RAW in quit120 [obs]) and the heap pointers of
//     the library data 0x143cba..0x143cd5 (they point into those blocks) [obs];
//   dma: the mixer's statics of its last call (FUN_000bd1d0: source pointer and end, build
//     buffer bounds, resampling step) 0x144f78..0x144f93: which sample the last mix of a
//     service handled depends on when the sound card's DMA moved to the other half (host time
//     in the captures: tests/unit/replay.js recordedDmaClock only makes the sample states equal
//     to the recorded ones at every stop) [as tests/unit/replay500.test.js].
export function quitClasses(g) {
  const save = g.m.u32(S(0x1a4200)) + 0x12;
  return [
    { lo: save, hi: save + 256, cls: 'pointer' },
    { lo: S(0x1a4208), hi: S(0x1a4208) + 0x400, cls: 'page' },
    { lo: S(0xfe96f), hi: S(0xfe974), cls: 'vga' },
    { lo: S(0xfe975), hi: S(0xfe976), cls: 'vga' },
    { lo: 0x3fd64a, hi: 0x401630, cls: 'stack' },
    { lo: 0x407880, hi: 0x40a000, cls: 'stdio' },
    { lo: S(0x143cba), hi: S(0x143cd5), cls: 'stdio' },
    { lo: S(0x144f78), hi: S(0x144f94), cls: 'dma' },
  ];
}

export function diffRuns(live, expected, lo, mask) {
  let count = 0;
  const runs = [];
  const first = [];
  let start = -1;
  let last = -100;
  for (let o = 0; o < expected.length; o++) {
    if (mask[o] || live[lo + o] === expected[o]) continue;
    count++;
    if (first.length < 400) first.push([lo + o, live[lo + o], expected[o]]);
    const a = lo + o;
    if (a > last + 8) {
      if (start >= 0) runs.push([start, last - start + 1]);
      start = a;
    }
    last = a;
  }
  if (start >= 0) runs.push([start, last - start + 1]);
  return { count, runs, first };
}
