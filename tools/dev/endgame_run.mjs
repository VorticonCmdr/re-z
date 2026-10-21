// EXPLORATORY (not a test): a level from its first loop head (tests/unit/levels.js) with pokes,
// run in a Session (4 ticks per pass, no input) until the game ends the level, then the level end
// (Enter at the results screen's / mission report's 3rd poll) and the next level's set-up.
// Usage: node tools/dev/endgame_run.mjs LEVEL POKES [maxPasses=400] [strict=1] [dumpStart OUT]
//   POKES: comma list of hexaddr=hexvalue[:size] (static addresses; size 1/2/4, default 1)
//   dumpStart: write the start loop head (live 0x21f000..0x860000, after the pokes) to OUT
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { endgameSession, applyPokes } = await import(R + '/tests/unit/endgame.js');
const [lv, pokes, nArg, strictArg, dumpOut] = process.argv.slice(2);
const N = Number(nArg || 400);
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = await endgameSession(c, { strict: strictArg !== '0' });
applyPokes(s.g, pokes || '');
// MARKPOKE=ADDR:pokes: the pokes are applied the first time the CPU turn writes marker ADDR (the
// oracle's '@SITE#1:poke:...' event)
if (process.env.MARKPOKE) {
  const [a, pk] = process.env.MARKPOKE.split(':', 2).length === 2 ? [process.env.MARKPOKE.split(':')[0], process.env.MARKPOKE.slice(process.env.MARKPOKE.indexOf(':') + 1)] : [];
  let done = false;
  s.g.markHook = (x) => { if (!done && x === parseInt(a, 16)) { done = true; applyPokes(s.g, pk); } };
}
if (dumpOut) fs.writeFileSync(dumpOut, s.g.m.u8a.subarray(0x21f000, 0x860000));
let p = 0, r;
const seen = new Set();
const dumpAt = new Set((process.env.DUMP_AT || '').split(',').filter(Boolean).map(Number));
for (; p < N; p++) {
  if (dumpAt.has(p)) fs.writeFileSync(`${process.env.DUMP_DIR || '.'}/head_${p}.port.bin`, s.g.m.u8a.subarray(0x21f000, 0x860000));
  s.addTicks(4);
  try { r = s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); process.exit(1); }
  for (const k of s.g.recoveries) if (!seen.has(k)) { seen.add(k); console.log(`pass ${p}: (non-strict) ${k}`); }
  if (process.env.TRACE) console.log(p, s.g.d(0xf3f68).toString(16), s.g.m.u32(0x10d4d4 + 0x1fe000).toString(16));
  if (r === 'levelend') break;
}
console.log(`passes ${p + 1}, result ${r}`);
if (r !== 'levelend') process.exit(0);
const { level, polls } = await (await import(R + '/tests/unit/endgame.js')).runLevelEnd(s, 3, { reportKey: Number(process.env.REPORT_KEY || 0x13) });
console.log('level end ->', level, 'polls', polls, 'f3d63', s.g.b(0xf3d63));
if (process.env.DUMP_END) fs.writeFileSync(process.env.DUMP_END, s.g.m.u8a.subarray(0x21f000, 0x860000));
