// EXPLORATORY: do_robots (site 0x15634) on a pass capture in strict mode, tolerating listed
// gates (recorded with the unit index), then per-unit and shared-region diff counts.
// Usage: node tools/dev/robots.mjs PASS [--tolerate=hex,hex] [--show=unit]
import { runStepSegment, segmentExclusions } from '../../tests/unit/segment.js';
import { diffMemory } from '../../tests/unit/calls.js';
import { S } from '../../src/game/memory.js';
import '../../src/game/subsys/index.js';
import { doRobots } from '../../src/game/subsys/robots.js';

const args = process.argv.slice(2);
const tol = (args.find((a) => a.startsWith('--tolerate=')) || '--tolerate=').slice(11).split(',').filter(Boolean).map((x) => parseInt(x, 16));
const show = args.find((a) => a.startsWith('--show='));
const [pass] = args.filter((a) => !a.startsWith('--'));
const skipped = [];
let err = null;
const { g, expected, lo } = await runStepSegment(pass, 0x15634, (game) => {
  const strict = game.unsupported.bind(game);
  game.unsupported = (where, detail) => {
    if (tol.includes(where)) { skipped.push(`${where.toString(16)}@${game.b(0xfe980)}`); return; }
    strict(where, detail);
  };
  try { doRobots(game); } catch (e) { err = `${e.message} (unit ${game.b(0xfe980)})`; }
});
if (err) console.log('STOPPED:', err);
console.log('skipped:', skipped.join(' '));
const d = diffMemory(g.m, expected, segmentExclusions(), lo);
const addrs = [];
for (const [a, n] of d.runs) for (let i = 0; i < n; i++) if (g.m.u8(a + i) !== expected[a + i - lo]) addrs.push(a + i);
const per = new Map();
for (const a of addrs) {
  const st = a - 0x1fe000;
  let k;
  if (st >= 0x162e54 && st < 0x162e54 + 240 * 0xb8) k = `unit ${Math.floor((st - 0x162e54) / 0xb8)}`;
  else if (st >= 0xd7adb && st < 0xf3cdb) k = 'waypoints';
  else if (st >= 0x1857a4 && st < 0x1857a4 + 240 * 0x48) k = 'groups';
  else k = st.toString(16);
  per.set(k, (per.get(k) || 0) + 1);
}
console.log(`total ${addrs.length}:`, [...per].map(([k, n]) => `${k}:${n}`).join(' '));
if (show) {
  const u = parseInt(show.slice(7));
  const base = S(0x162e54) + u * 0xb8;
  for (const a of addrs) if (a >= base && a < base + 0xb8) console.log(`  +${(a - base).toString(16)} port ${g.m.u8(a).toString(16)} orig ${expected[a - lo].toString(16)}`);
}
