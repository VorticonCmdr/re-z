// EXPLORATORY: with `// ZT` trace lines inserted (globalThis.__zt hooks), run a level strictly and print, per
// traced function, the passes (loop-head counter [0xf3f78]) in which it ran: count, first, last 3.
//   node tools/dev/trace_passes.mjs LEVEL PASSES
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg] = process.argv.slice(2);
const { c } = await levelSetupFromCapture(Number(lv));
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
let pass = 0;
const seen = new Map();
globalThis.__zt = (name) => { const a = seen.get(name) || []; if (a[a.length - 1] !== pass) a.push(pass); seen.set(name, a); };
for (; pass < Number(nArg); pass++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`stop at pass ${pass}: ${e.message}`); break; }
}
for (const [n, a] of seen) console.log(n.padEnd(22), String(a.length).padStart(5), 'first', a[0], 'last', a.slice(-3).join(','));
