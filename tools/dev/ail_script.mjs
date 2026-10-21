// Dev aid: record the answers of the sample handle allocator (AIL_allocate_sample_handle) and the
// status query (AIL_sample_status) the game's own code receives from the port's Miles model during
// N strict passes of a level (no input, 4 ticks per pass, as tests/unit/levelplay.test.js). The
// Unicorn oracle stubs the Miles API (constant handle, status 0); with
// `emu_m2.py ... --ail-returns FILE` it replays these answers (environment input: when a sample
// finishes is the sound card's DMA clock) so that the game's channel choice runs the same way.
//   node tools/dev/ail_script.mjs LEVEL N OUT.json [DUMP]
// With DUMP (a loop-head dump, tools/dev/level_run.mjs / poke_dump.mjs) the run starts from it instead of the
// level's first loop head (LEVEL is then unused).
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg, out, dump] = process.argv.slice(2);
let mem;
if (dump) {
  const { buildMemory } = await import(R + '/src/game/image.js');
  const { gameFile } = await import(R + '/tests/unit/fixtures.js');
  mem = buildMemory(await gameFile('hd:ZED.EXE')).mem;
  mem.set(0x21f000, new Uint8Array(fs.readFileSync(dump)));
} else {
  const { c, error } = await levelSetupFromCapture(Number(lv));
  if (error) throw error;
  mem = c.mem;
}
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
s.g.ailLog = [];
let p = 0;
for (; p < Number(nArg); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
}
fs.writeFileSync(out, JSON.stringify(s.g.ailLog.map(([n, v]) => (n === 'AIL_allocate_sample_handle' ? [0, v] : [1, v]))));
console.log(`level ${lv}: ${p} passes, ${s.g.ailLog.length} recorded answers`);
