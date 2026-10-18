// Replay a run capture (tools/dosbox/capture_run.py) in the port and compare the checkpoints.
// Usage: Z_DATA_ROOT=... node tools/dev/replay_run.mjs NAME [lastPass] [--loose] [--segment-ex]
//        [--no-loophead-acc]
// The run's own pass-0 loop head is the start state; its recorded 70 Hz counter at every
// main-loop step gives the tick schedule (tests/unit/replay.js). Strict unless --loose.
// Exclusions: the stack and the audio output (tests/unit/segment.js replayExclusions);
// --segment-ex uses the wider segment exclusions instead. At a checkpoint loop head the PIT
// interrupts after the last tick are taken from the dump's 70 Hz accumulator unless
// --no-loophead-acc.
import { loadRun, replayRun } from '../../tests/unit/replay.js';
import { segmentExclusions, replayExclusions } from '../../tests/unit/segment.js';

const args = process.argv.slice(2);
const [name, lastArg] = args.filter((a) => !a.startsWith('--'));
const run = loadRun(name);
const { results, g } = await replayRun(run, {
  strict: !args.includes('--loose'),
  last: lastArg ? +lastArg : undefined,
  exclusions: args.includes('--segment-ex') ? segmentExclusions() : replayExclusions(),
  loopHeadAcc: args.includes('--no-loophead-acc') ? null : 'dump',
  onCheckpoint: (k, d) => {
    const buckets = new Map();
    for (const [a] of d.first) buckets.set(a >> 8 << 8, (buckets.get(a >> 8 << 8) || 0) + 1);
    console.log(`loop head ${k}: ${d.count} differing bytes`);
    if (process.env.DETAIL && d.count) {
      console.log('   live port/orig ' + d.first.map(([a, x, y]) => `${a.toString(16)}:${x.toString(16)}/${y.toString(16)}`).join(' '));
    }
  },
});
for (const r of results) if (r.stop) console.log(`pass ${r.pass}: STOP ${r.stop}`);
if (args.includes('--loose')) {
  const counts = new Map();
  for (const r of g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
  for (const [r, c] of counts) console.log(`  ${c}x ${r}`);
}
