// EXPLORATORY (not a test): run a level (default 1) headlessly with scripted player input and
// list the gates reached (non-strict) or the strict stop.
//   node tools/dev/scen_run.mjs SCENARIO.mjs[#exportName] [passes] [strict=0] [level=1] [dumpFile]
// SCENARIO.mjs: `export default new Scenario()...` (tests/unit/scen.js). dumpFile: loop-head
// memory 0x21f000..0x860000 after the last pass (compare with the oracle's, tools/oracle/emu_m2.py
// --script from `node tools/dev/scen_run.mjs SCENARIO.mjs --script`).
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [scn, nArg, strictArg, lv = '1', dump] = process.argv.slice(2);
const [scnFile, scnName = 'default'] = scn.split('#');
const sc = (await import(path.resolve(scnFile)))[scnName];
const scriptMode = nArg === '--script';
if (nArg === '--start') { console.log(sc.start); process.exit(0); }
const N = scriptMode ? (sc.ev.reduce((a, e) => Math.max(a, e.p), 0) + 4) : Number(nArg || 600);
const strict = strictArg === '1';
if (process.env.EMIT) process.on('exit', () => console.log(JSON.stringify(sc.concrete().map((e) => e.raw ? [e.p, 'r', ...e.raw] : e.mouse ? [e.p, 'm', e.mouse.ax, e.mouse.bx, e.mouse.x, e.mouse.y] : [e.p, 'k', e.key]))));
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict, fs: await nodeSyncFS() });
const watch = (process.env.WATCH || '').split(',').filter(Boolean).map((w) => { const [a, n = 'b'] = w.split(':'); return [parseInt(a, 16), n]; });
const wlast = watch.map(() => -1);
if (sc.patch) sc.patch(s.g);
if (process.env.DUMPSTART) {
  for (let q = 0; q < sc.start; q++) { s.addTicks(s.ticksPerPass()); s.pass(); } fs.writeFileSync(process.env.DUMPSTART, s.g.m.u8a.subarray(0x21f000, 0x860000)); process.exit(0); }
s.g.ailLog = [];
let ailAt = 0;
const first = new Map(), count = new Map();
let seen = 0, p = 0;
for (; p < N; p++) {
  if (p === sc.start) ailAt = s.g.ailLog.length;
  sc.feed(s, p);
  s.addTicks(s.ticksPerPass());
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); break; }
  watch.forEach(([a, n], i) => { const v = n === 'd' ? s.g.d(a) : n === 'w' ? s.g.w(a) : s.g.b(a); if (v !== wlast[i]) { console.log(`pass ${p}: [${a.toString(16)}] ${wlast[i].toString(16)} -> ${v.toString(16)}`); wlast[i] = v; } });
  if (String(p) === process.env.PEEK) {
    const m = s.g.m, sx = s.g.w(0xf3f60), sy = s.g.w(0xf3f64);
    console.log(`pass ${p}: scroll ${sx},${sy} sel ${s.g.w(0xf3ce1)}`);
    for (let i = 0; i < 240; i++) { const e = 0x162e54 + 0x1fe000 + i * 0xb8; if (!(m.u8(e + 0x31) & 4)) continue;
      console.log(`  u${i} team${m.u8(e + 0x31) & 3} kind${m.u8(e + 0x30)} st${m.u8(e + 0x35).toString(16)} map ${m.u16(e + 0x2c)},${m.u16(e + 0x2e)} screen ${m.u16(e + 0x2c) - sx},${m.u16(e + 0x2e) - sy}`); }
  }
  if (process.env.HEADPREFIX) { // loop-head snapshots of the oracle (emu_m2.py --headsnaps; names in passes since the start)
    const n = p + 1 - sc.start;
    const f = process.env.HEADPREFIX + '.head_' + n + '.bin';
    if (fs.existsSync(f)) {
      const { classifyIngame } = await import(R + '/tests/unit/levels.js');
      const o = new Uint8Array(fs.readFileSync(f));
      const { rest } = classifyIngame(s.g.m.u8a, o);
      console.log('after ' + (p + 1) + ' passes: ' + rest.length + ' differing bytes outside the classes' + (rest.length ? ', first ' + rest.slice(0, 6).map((a) => (a < 0x2ce000 ? a - 0x20f000 : a < 0x402000 ? a - 0x1fe000 : a).toString(16)).join(' ') : ''));
    }
  }
  const rec = s.g.recoveries;
  for (; seen < rec.length; seen++) {
    const k = String(rec[seen]).slice(0, 160);
    if (!first.has(k)) first.set(k, p);
    count.set(k, (count.get(k) || 0) + 1);
  }
}
if (scriptMode) { console.log(sc.oracleScript()); process.exit(0); }
if (nArg === '--start') { console.log(sc.start); process.exit(0); }
if (p === N) console.log(`${N} passes${strict ? ' strict' : ''}`);
for (const [k, q] of [...first].sort((a, b) => a[1] - b[1])) console.log(String(q).padStart(5), String(count.get(k)).padStart(6) + 'x', k);
if (process.env.AILOUT) fs.writeFileSync(process.env.AILOUT, JSON.stringify(s.g.ailLog.slice(ailAt).map(([n, v]) => (n === 'AIL_allocate_sample_handle' ? [0, v] : [1, v]))));
if (dump) fs.writeFileSync(dump, s.g.m.u8a.subarray(0x21f000, 0x860000));
if (process.env.CMP) {
  const { classifyIngame } = await import(R + '/tests/unit/levels.js');
  const LO = 0x21f000;
  const o = new Uint8Array(fs.readFileSync(process.env.CMP));
  const a = s.g.m.u8a;
  const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
  const { counts, rest } = classifyIngame(a, o);
  const runs = [];
  for (const l of rest) {
    const last = runs[runs.length - 1];
    if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1;
    else runs.push([l, 1]);
  }
  console.log(`after ${p} passes vs oracle: ${rest.length} differing bytes outside the classes, ${runs.length} runs; classes ${JSON.stringify(counts)}`);
  for (const [l, k] of runs.slice(0, Number(process.env.SHOW || 40))) {
    console.log(`  static ${st(l).toString(16)} +${k}  port ${[...a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - LO, l - LO + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
  }
}
