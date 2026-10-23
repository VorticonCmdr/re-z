// EXPLORATORY: the live units of each level at its start (after PASSES idle passes): index, team, kind (+0x30), class (+0x79),
// state (+0x35), flags (+0x31), map position, so scripted player sessions can target each kind.
//   node tools/dev/levelunits.mjs [level ...] [--passes=N] [--team=0|1|all]
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const args = process.argv.slice(2);
const opt = (n, d) => { const a = args.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : d; };
const levels = args.filter((x) => !x.startsWith('--')).map(Number);
const passes = Number(opt('passes', 2));
const team = opt('team', '0');
for (const lv of levels.length ? levels : Array.from({ length: 20 }, (_, i) => i + 1)) {
  const { c, error } = await levelSetupFromCapture(lv);
  if (error) { console.log(`level ${lv}: ${error.message}`); continue; }
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
  for (let p = 0; p < passes; p++) { s.addTicks(s.ticksPerPass()); s.pass(); }
  const m = s.g.m;
  const rows = [];
  for (let i = 0; i < 240; i++) {
    const e = 0x162e54 + 0x1fe000 + i * 0xb8;
    const f = m.u8(e + 0x31);
    if (!(f & 4)) continue;
    const t = f & 3;
    if (team !== 'all' && t !== Number(team)) continue;
    rows.push(`u${i}:t${t} k${m.u8(e + 0x30).toString(16)} c${m.u8(e + 0x79).toString(16)} s${m.u8(e + 0x35).toString(16)} f${f.toString(16)} (${m.u16(e + 0x2c)},${m.u16(e + 0x2e)})`);
  }
  console.log(`level ${lv}: scroll ${s.g.w(0xf3f60)},${s.g.w(0xf3f64)} ${rows.length} units\n  ${rows.join('\n  ')}`);
}
