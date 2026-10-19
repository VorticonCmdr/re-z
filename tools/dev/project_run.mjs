// EXPLORATORY: replay a run capture, then keep running non-strict for EXTRA synthetic passes
// (the tick pattern of the run's last pass, without accumulator / HSAMPLE values, nominal DMA
// clock) to see where the game goes: unit positions, states and hit points every STEP passes
// and the first pass of every untranslated path. Not evidence.
// Usage: Z_DATA_ROOT=... node tools/dev/project_run.mjs NAME EXTRA [STEP] [units,...]
import { loadRun, replayRun } from '../../tests/unit/replay.js';
import { S } from '../../src/game/memory.js';

const [name, extraArg, stepArg = '50', unitsArg = '0,1,2,16,17,18'] = process.argv.slice(2);
const run = loadRun(name);
const units = unitsArg.split(',').map(Number);
const lastPass = run.schedule.at(-1).map(([a, r]) => [a, r.slice(0, 2)]);
const strip = (p) => p.map(([a, r]) => [a, r.slice(0, 2)]);
const schedule = [...run.schedule.map(strip), ...Array.from({ length: +extraArg }, () => lastPass)];
const fake = { ...run, schedule, checkpoints: [] };
let pass = -1;
const seen = new Set();
const { g } = await replayRun(fake, {
  strict: false,
  dmaClock: 'nominal',
  loopHeadAcc: null,
  checkAt: () => false,
  wrapEnv: (env, gg) => {
    const t = env.timing.ticksBefore;
    env.timing.ticksBefore = (g2, site) => {
      if (site === 0x14741) {
        pass++;
        for (const r of gg.recoveries) if (!seen.has(r)) { seen.add(r); console.log(`pass ${pass}: ${r}`); }
        if (pass % +stepArg === 0) {
          const m = gg.m;
          console.log(pass, units.map((i) => {
            const u = S(0x162e54) + i * 0xb8;
            return `${i}:(${m.u16(u + 0x2c)},${m.u16(u + 0x2e)})s${m.u8(u + 0x35).toString(16)} hp${m.u8(u + 0x3a)}${m.u8(u + 0x31) & 4 ? '' : ' DEAD'}`;
          }).join(' '));
        }
      }
      return t(g2, site);
    };
  },
});
console.log('recoveries', g.recoveries.length);
