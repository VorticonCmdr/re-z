// EXPLORATORY (not a test): scripted player strategies on a level, delivered as real INT 33h mouse
// events (and keys) in a strict Session, with the events logged in the oracle's script syntax
// (L<k>:mouse:AX,BX,CX,DX | L<k>:make:SCAN | L<k>:brk:SCAN; k = 1 is the start loop head), so the same
// script can be replayed by tools/oracle/emu_m2.py (--script) and compared (tools/dev/strat_cmp.mjs).
//
//   node tools/dev/strat.mjs STRATEGY [maxPasses=20000] [level=1]
//     env: START=DUMP (a loop-head dump instead of the level set-up), OUT=script file,
//          DUMP_AT=p1,p2 DUMP_DIR=dir (port memory before those passes), QUIET=1, EVERY=n status interval,
//          NONSTRICT=1 (list gates instead of stopping)
//
// A strategy is a generator function in tools/dev/strategies.mjs: function* (c) { ... yield* c.wait(n) ... };
// every `yield` is one pass. The context c: c.g (Game), c.p (pass number), c.unit(i), c.click(sx, sy),
// c.rclick, c.scrollTo(vx, vy), c.selectUnit(i), c.moveTo(mx, my), c.key(scan), c.status().
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { endgameSession } = await import(R + '/tests/unit/endgame.js');
const strategies = await import(R + '/tools/dev/strategies.mjs');
const { Contexts } = await import(R + '/tools/dev/strat_ctx.mjs');

const [name, nArg, lvArg] = process.argv.slice(2);
const N = Number(nArg || 20000);
const level = Number(lvArg || 1);
let s;
if (process.env.START) {
  const { buildMemory } = await import(R + '/src/game/image.js');
  const { gameFile } = await import(R + '/tests/unit/fixtures.js');
  const mem = buildMemory(await gameFile('hd:ZED.EXE')).mem;
  mem.set(0x21f000, new Uint8Array(fs.readFileSync(process.env.START)));
  s = await endgameSession({ mem, g: { env: { video: {} } } }, { strict: !process.env.NONSTRICT });
} else {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  s = await endgameSession(c, { strict: !process.env.NONSTRICT });
}
const ctx = new Contexts(s);
let gen;
if (name === 'script') {
  // SCRIPTFILE: events in the oracle's syntax; delivered at their loop heads
  const evs = fs.readFileSync(process.env.SCRIPTFILE, 'utf8').trim().split(';').filter(Boolean).map((e) => { const [w, kind, val] = e.split(':'); return { k: +w.slice(1), kind, val }; });
  gen = (function* () {
    for (;;) {
      for (const ev of evs.filter((e) => e.k === ctx.p + 1)) {
        if (ev.kind === 'mouse') { const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0)); ctx.push(ax, bx, cx, dx); } else if (ev.kind === 'make') ctx.keyDown(parseInt(ev.val, 0)); else ctx.keyUp(parseInt(ev.val, 0) & 0x7f);
      }
      yield;
    }
  })();
} else {
  if (!strategies[name]) throw new Error(`no strategy ${name}: ${Object.keys(strategies).join(', ')}`);
  gen = strategies[name](ctx);
}
// COMPARE=prefix: the oracle's PREFIX.head_N.bin at the loop heads in HEADS are compared (outside the classes), and
// PREFIX.emu.bin (or END=file) at the end (after the level end when the game ended the level)
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const cmpMem = (label, file) => {
  const o = new Uint8Array(fs.readFileSync(file));
  const r = classifyIngame(s.g.m.u8a, o, Object.keys(INGAME_CLASSES));
  const runs = [];
  for (const l of r.rest) { const last = runs[runs.length - 1]; if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1; else runs.push([l, 1]); }
  const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
  console.log(`COMPARE ${label}: ${r.rest.length} differing bytes outside the classes ${JSON.stringify(Object.keys(INGAME_CLASSES).map((k) => r.counts[k]))}`);
  for (const [l, k] of runs.slice(0, Number(process.env.SHOW || 20))) console.log(`  static ${st(l).toString(16)} +${k}  port ${[...s.g.m.u8a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - 0x21f000, l - 0x21f000 + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
  return r.rest.length;
};
const heads = new Set((process.env.HEADS || '').split(',').filter(Boolean).map(Number));
const dumpAt = new Set((process.env.DUMP_AT || '').split(',').filter(Boolean).map(Number));
const every = Number(process.env.EVERY || 500);
let done = false;
let result = 'continue';
let p = 0;
const seen = new Set();
for (; p < N; p++) {
  ctx.p = p;
  if (dumpAt.has(p)) fs.writeFileSync(`${process.env.DUMP_DIR || '.'}/head_${p}.port.bin`, s.g.m.u8a.subarray(0x21f000, 0x860000));
  if (process.env.COMPARE && heads.has(p)) cmpMem(`head ${p}`, `${process.env.COMPARE}.head_${p}.bin`);
  if (!done) { const r = gen.next(); if (r.done) done = true; }
  s.addTicks(4);
  try { result = s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); for (const u of ctx.units()) if (u.order || u.state === 0x45 || u.w95) console.log('  unit', u.i, JSON.stringify(u)); break; }
  for (const k of s.g.recoveries) if (!seen.has(k)) { seen.add(k); console.log(`pass ${p}: (non-strict) ${k}`); }
  if (process.env.TRACE) {
    const [tu, a, b, st] = process.env.TRACE.split(':').map(Number);
    if (p >= a && p <= b && p % (st || 1) === 0) { const u = ctx.unit(tu); console.log('T', p, `u${tu} type ${u.type.toString(16)} team ${u.team} st ${u.state.toString(16)} @${u.x},${u.y} hp ${ctx.hp(u).join('/')} a5 ${u.a5.toString(16)} act ${u.active} ord ${u.order}`); }
  }
  if (process.env.STAT && p === Number(process.env.STAT.split(':')[1])) {
    const su = Number(process.env.STAT.split(':')[0]);
    const rec = s.g.m.u32(0x1fe000 + 0x162e54 + 0xb8 * su + 8);
    console.log('STAT', su, 'type', ctx.unit(su).type.toString(16), [...s.g.m.get(rec, 0x40)].map((x) => x.toString(16).padStart(2, '0')).join(' '));
  }
  if (process.env.NEAR) {
    const [a, b, x, y, r] = process.env.NEAR.split(':').map(Number);
    if (p >= a && p <= b) {
      const out = [];
      for (const u of ctx.units()) if (Math.hypot(u.x - x, u.y - y) < r) out.push(`${u.i}:t${u.type.toString(16)}k${u.kind}tm${u.team}@${u.x},${u.y}s${u.state.toString(16)}`);
      const objs = [];
      for (let i = 0; i < 200; i++) { const e = 0x1fe000 + 0x1b188c + i * 0x28; const ox = s.g.m.u16(e); if (ox === 0xffff) continue; const oy = s.g.m.u16(e + 2); if (Math.hypot(ox - x, oy - y) < r) objs.push(`o${i}@${ox},${oy}`); }
      console.log('N', p, out.join(' '), '|', objs.join(' '));
    }
  }
  if (!process.env.QUIET && p % every === 0) console.log(p, ctx.status(), process.env.BRIEF ? ctx.brief() : '');
  if (result === 'levelend') break;
}
console.log(`stopped at pass ${p} (${result}) ${ctx.status()}`);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, ctx.script());
if (result === 'levelend') {
  const { runLevelEnd } = await import(R + '/tests/unit/endgame.js');
  const r = await runLevelEnd(s, 3, { reportKey: Number(process.env.REPORT_KEY || 0x13) });
  console.log('level end ->', r.level, 'polls', r.polls, 'swaps', r.swaps, 'level now', s.g.b(0xf3d63));
  if (process.env.COMPARE) cmpMem('end', process.env.END || `${process.env.COMPARE}.emu.bin`);
} else if (process.env.COMPARE) {
  cmpMem('end', process.env.END || `${process.env.COMPARE}.emu.bin`);
}
