// EXPLORATORY: run level LEVEL strictly until the first untranslated path (or PASSES passes), then
// print the units (table 0x162e54, 0xb8 bytes) that pass the filter and the stop message.
//   node tools/dev/stop_units.mjs LEVEL PASSES 'u => m.u8(u+0x67)&0x20' [off:size ...]
// The filter gets u = the unit's live address and m = memory; fields default as in units.mjs.
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { S } = await import(R + '/src/game/memory.js');
const [lv, nArg, filt, ...specs] = process.argv.slice(2);
const { c, error } = await levelSetupFromCapture(Number(lv));
if (error) throw error;
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
let p = 0;
for (; p < Number(nArg); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
}
const m = s.g.m;
const f = eval(filt || '(u => true)');
const fields = specs.length ? specs : ['35:b', '5a:b', '5c:b', '30:b', '79:b', '2c:w', '2e:w', '31:b', '62:b', '67:b', '78:b', '3d:b'];
const cnt = Number(process.env.COUNT || 300);
for (let i = 0; i < cnt; i++) {
  const u = S(0x162e54) + i * 0xb8;
  if (!f(u)) continue;
  const out = fields.map((x) => {
    const [o, t] = x.split(':');
    const off = parseInt(o, 16);
    const v = t === 'b' ? m.u8(u + off) : t === 'w' ? m.u16(u + off) : m.u32(u + off);
    return `+${o}=${v.toString(16)}`;
  });
  console.log(`unit ${i} @${u.toString(16)}: ${out.join(' ')}`);
}
