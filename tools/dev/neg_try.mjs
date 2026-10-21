// EXPLORATORY: is a perturbation detected? Runs a level for N passes strictly, flips the given bytes after
// pass P (0-based) and counts the bytes differing from the oracle fixture outside the classes.
//   node tools/dev/neg_try.mjs LEVEL N FIXTURE PASS ADDR[:b|w|d] [ADDR...]   (hex static addresses; XOR 1)
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [lv, nArg, fixture, pArg, ...specs] = process.argv.slice(2);
const DATA = process.env.Z_DATA_ROOT || R;
const o = new Uint8Array(fs.readFileSync(path.join(DATA, 'local/captures/oracle/play', fixture)));
const { c } = await levelSetupFromCapture(Number(lv));
const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
const g = s.g;
for (let p = 0; p < Number(nArg); p++) {
  s.addTicks(4);
  s.pass();
  if (p === Number(pArg)) {
    for (const sp of specs) {
      if (sp === 'flameobj') { // the last burning-ground object (types 0x47..0x4d) created: its +0x22 flipped
        const { S } = await import(R + '/src/game/memory.js');
        let last = null;
        for (let i = 0; i < 0xc8; i++) {
          const e = S(0x1b188c) + i * 0x28;
          if (g.m.u16(e) & 0x8000) continue;
          const t = (g.m.u32(e + 4) - S(0xd5974)) / 0x19;
          if (t >= 0x47 && t <= 0x4d) last = e;
        }
        console.log('flame object', last);
        if (last) g.m.w8(last + 0x22, g.m.u8(last + 0x22) ^ 1);
        continue;
      }
      const [a, k = 'b'] = sp.split(':');
      const addr = parseInt(a, 16);
      if (k === 'd') g.setd(addr, g.d(addr) ^ 1); else if (k === 'w') g.setw(addr, g.w(addr) ^ 1); else g.setb(addr, g.b(addr) ^ 1);
    }
  }
}
const r = classifyIngame(g.m.u8a, o, Object.keys(INGAME_CLASSES));
console.log(`${specs.join(',')} after pass ${pArg}: ${r.rest.length} differing bytes outside the classes`);
