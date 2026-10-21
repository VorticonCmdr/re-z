// EXPLORATORY: run a level strictly and, at the stop, list the sprite list entries (0xf4978..) whose
// colour byte selects a slot >= 9 (the drawer reads past the team colour table, playfield.js
// setColour). Usage: node tools/dev/sprite_colours.mjs LEVEL [passes]
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { S } = await import(R + '/src/game/memory.js');
const [lv, nArg] = process.argv.slice(2);
const { c } = await levelSetupFromCapture(Number(lv));
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
const g = s.g;
for (let p = 0; p < Number(nArg || 4000); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) {
    console.log(p, e.message);
    const end = g.d(0xf4010);
    const n = (end - S(0xf4978)) >> 3;
    for (let k = 0; k < n; k++) {
      const q = S(0xf4978) + k * 8;
      const w6 = g.m.u16(q + 6);
      if (w6 !== 0xffff && (w6 & 0x80) === 0 && (w6 & 0xf) >= 9) console.log('entry', k, [0, 2, 4, 6].map((o) => g.m.u16(q + o).toString(16)).join(' '));
    }
    break;
  }
}
