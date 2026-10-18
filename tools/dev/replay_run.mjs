// Replay a run capture (tools/dosbox/capture_run.py) in the port and compare the checkpoints.
// Usage: Z_DATA_ROOT=... node tools/dev/replay_run.mjs NAME [lastPass] [--loose]
// The run's own pass-0 loop head is the start state; its recorded 70 Hz counter at every
// main-loop step gives the tick schedule. Strict unless --loose.
import fs from 'node:fs';
import path from 'node:path';
import { buildMemory } from '../../src/game/image.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { runPass, STEPS } from '../../src/game/pass.js';

const STEP_SITES = new Set(STEPS.map((x) => x[0]));
import { referenceAudio, installDigDriver } from '../../src/game/ail.js';
import { dosboxLowMemory } from '../../src/game/dos.js';
import { segmentExclusions } from '../../tests/unit/segment.js';

const ROOT = process.env.Z_DATA_ROOT || path.resolve(new URL('../..', import.meta.url).pathname);
const [name, lastArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const loose = process.argv.includes('--loose');
const dir = path.join(ROOT, 'local/captures/runs', name);
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
const schedule = JSON.parse(fs.readFileSync(path.join(dir, 'schedule.json'), 'utf8'));
const lo = parseInt(index.range[0], 16);
const hi = parseInt(index.range[1], 16);
const { mem } = buildMemory(new Uint8Array(fs.readFileSync(path.join(ROOT, 'game/Z/ZED.EXE'))));
mem.set(lo, new Uint8Array(fs.readFileSync(path.join(dir, 'start.bin'))));
const g = new Game(mem, { strict: !loose });
const ex = segmentExclusions();

// per pass: ticks before each step site, inside swap_wait, and in the tail. Ticks recorded at
// stops that are not main-loop steps of the port (e.g. inline calls) carry over to the next
// step, so none are lost.
function plan(p, startTick) {
  const stops = schedule[p];
  const before = new Map();
  let prev = startTick;
  let carry = 0;
  let swapInside = 0;
  let tail = 0;
  let afterLast = false; // after the last step 0x17724: the tail
  for (const [siteHex, [tick, elapsed]] of stops) {
    const site = parseInt(siteHex, 16);
    if (site === 0x176bb) { // first stop after swap_wait: the counter restarted at 0
      swapInside = (elapsed - prev) & 0xff;
      carry += tick;
      prev = tick;
    } else {
      carry += (tick - prev) & 0xff;
      prev = tick;
    }
    if (site === 0x14741 || afterLast) { tail += carry; carry = 0; continue; }
    if (STEP_SITES.has(site)) {
      before.set(site, (before.get(site) || 0) + carry);
      carry = 0;
      if (site === 0x17724) afterLast = true;
    }
  }
  tail += carry;
  return { before, swapInside, tail };
}

let tick0 = g.b(0xfe96a);
let cur;
g.env = {
  timing: {
    ticksBefore: (_, site) => (site === 0x14741 ? cur.tail : cur.before.get(site) || 0),
    ticksElapsed: () => cur.swapInside,
  },
  input: { takeMouseEvents: () => [] },
  audio: referenceAudio(),
  lowMemory: dosboxLowMemory(),
  video: { setDac() {}, framePixels: (x, y, w, h) => new Uint8Array(w * h) },
};
installDigDriver(g);
const last = Math.min(+(lastArg || schedule.length), schedule.length);
const checkpoints = Object.keys(index.checkpoints).map(Number).sort((a, b) => a - b);
for (let p = 0; p < last; p++) {
  cur = plan(p, tick0);
  try {
    runPass(g);
  } catch (e) {
    console.log(`pass ${p}: STOP ${e.message}`);
    break;
  }
  tick0 = g.b(0xfe96a);
  if (checkpoints.includes(p + 1)) {
    const d = fs.readFileSync(path.join(dir, `dump${p + 1}.bin`));
    let n = 0;
    const buckets = new Map();
    const su = g.m.u32(S(0x1a4200)) + 0x12; // pointer save-under: screen pixels, not replayed
    for (let a = lo; a < hi; a++) {
      if (a >= su && a < su + 256) continue;
      if (ex.some(([l, h]) => a >= l && a < h)) continue;
      if (g.m.u8(a) !== d[a - lo]) { n++; const k = (a - 0x1fe000) >> 8 << 8; buckets.set(k, (buckets.get(k) || 0) + 1); }
    }
    const top = [...buckets].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, c]) => `${k.toString(16)}:${c}`).join(' ');
    console.log(`loop head ${p + 1}: ${n} differing bytes${n ? ' (static page:count ' + top + ')' : ''}`);
    if (process.env.DETAIL && n) {
      const det = [];
      for (let a = lo; a < hi && det.length < 40; a++) {
        if (a >= su && a < su + 256) continue;
        if (ex.some(([l, h]) => a >= l && a < h)) continue;
        if (g.m.u8(a) !== d[a - lo]) det.push(`${(a - 0x1fe000).toString(16)}:${g.m.u8(a).toString(16)}/${d[a - lo].toString(16)}`);
      }
      console.log('   port/orig ' + det.join(' '));
    }
  }
}
if (loose) {
  const counts = new Map();
  for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
  for (const [r, c] of counts) console.log(`  ${c}x ${r}`);
}
