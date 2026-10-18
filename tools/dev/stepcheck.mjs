// EXPLORATORY: run registered step(s) in strict mode on a pass capture and print the diff.
// Usage: node tools/dev/stepcheck.mjs PASS SITE [SITE...] [--tolerate=hex,hex] [--timer-end]
import { stepDiff, strictEnv, withEnv, segmentOf } from '../../tests/unit/segment.js';
import { loadPass } from '../../tests/unit/passes.js';
import '../../src/game/subsys/index.js';
import { IMPL, STEPS } from '../../src/game/pass.js';
import { TIMER_ISR_STATIC } from '../../tests/unit/segment.js';
import { S } from '../../src/game/memory.js';

const args = process.argv.slice(2);
const tol = (args.find((a) => a.startsWith('--tolerate=')) || '--tolerate=').slice(11).split(',').filter(Boolean).map((x) => parseInt(x, 16));
const timerEnd = args.includes('--timer-end');
const [passName, ...sites] = args.filter((a) => !a.startsWith('--'));
for (const sh of sites) {
  const site = parseInt(sh, 16);
  const step = STEPS.find((s) => s[0] === site);
  const impl = IMPL.get(step[1]);
  const skipped = [];
  try {
    let endState = null;
    if (timerEnd) {
      const pass = loadPass(passName);
      endState = pass.stateAt(segmentOf(pass, site) + 1);
      var lo = pass.lo;
    }
    const d = await stepDiff(passName, site, withEnv((g) => {
      const strict = g.unsupported.bind(g);
      g.unsupported = (where, detail) => {
        if (tol.includes(where)) { skipped.push(`${where.toString(16)} ${detail}`); return; }
        strict(where, detail);
      };
      if (endState) for (const a of TIMER_ISR_STATIC) g.m.w8(S(a), endState[S(a) - lo]);
      return impl(g);
    }, strictEnv()));
    const show = d.runs.slice(0, 60).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
    console.log(`0x${site.toString(16)}: ${d.count} bytes ${show}`);
  } catch (e) {
    console.log(`0x${site.toString(16)}: ${e.message}`);
  }
  if (skipped.length) console.log('  skipped:', skipped.join('; '));
}
