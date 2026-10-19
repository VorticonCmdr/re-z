// Dev aid: replay a quit / pause capture (tools/dosbox/capture_quit.py) through the port and
// print the differences at every dump, summarised by runs (tests/unit/quitreplay.js).
// Usage: Z_DATA_ROOT=... node tools/dev/quit_replay.mjs NAME [SHOW=40]
import '../../src/game/level.js';
import { loadQuit } from '../../tests/unit/quitreplay.js';
import { replayCapture } from '../../tests/unit/quitreplay.js';

const [name] = process.argv.slice(2);
const cap = loadQuit(name);
const res = await replayCapture(cap, { log: (s) => console.log(s) });
const stat = (live) => (live < 0x2ce000 ? live - 0x20f000 : live < 0x402000 ? live - 0x1fe000 : live);
for (const c of res.compares) {
  console.log(`== ${c.tag} (stop ${c.stop}): ${c.count} differing bytes`);
  for (const [a, n] of c.runs.slice(0, Number(process.env.SHOW || 40))) {
    const v = c.first.filter(([x]) => x >= a && x < a + n).slice(0, 8).map(([, p, o]) => `${p.toString(16)}/${o.toString(16)}`).join(' ');
    console.log(`  live ${a.toString(16)} (static ${stat(a).toString(16)}) +${n}  port/orig ${v}`);
  }
}
console.log('result', res.result, 'dialog frames', res.frames, 'timing errors', res.timing.errors.length, 'first sequence difference', JSON.stringify(res.timing.seqDiff));
for (const e of res.timing.errors.slice(0, 20)) console.log('  ', JSON.stringify(e));
if (res.stop) console.log('STOPPED', res.stop);
for (const c of res.compares) console.log(c.tag, JSON.stringify(c.hidden), c.dac === undefined ? "" : `dac ${c.dac}`);
