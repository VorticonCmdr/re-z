// EXPLORATORY: replay a run capture strictly and print static addresses (byte/word/dword) at
// every loop head of a pass range, to place a divergence between two checkpoints.
// Usage: Z_DATA_ROOT=... node tools/dev/watch_replay.mjs NAME FIRST LAST ADDR[:b|w|d] ...
import { loadRun, replayRun } from '../../tests/unit/replay.js';
import { S } from '../../src/game/memory.js';

const [name, first, last, ...addrs] = process.argv.slice(2);
const run = loadRun(name);
const spec = addrs.map((a) => {
  const [x, k = 'd'] = a.split(':');
  return [parseInt(x, 16), k];
});
const rd = (g, a, k) => (k === 'b' ? g.m.u8(S(a)) : k === 'w' ? g.m.u16(S(a)) : g.m.u32(S(a)));
let pass = -1;
await replayRun(run, {
  last: +last,
  checkAt: () => false,
  wrapEnv: (env, g) => {
    const t = env.timing.ticksBefore;
    env.timing.ticksBefore = (gg, site) => {
      if (site === 0x14741) {
        pass++;
        if (pass >= +first) console.log(pass, spec.map(([a, k]) => `${a.toString(16)}=${rd(g, a, k).toString(16)}`).join(' '));
      }
      return t(gg, site);
    };
  },
});
