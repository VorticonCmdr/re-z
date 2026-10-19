// EXPLORATORY: the projectile arc tables [0x138d58 + i*4] and the angle constants of FUN_00012131
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { buildMemory } = await import(R + '/src/game/image.js');
const { S } = await import(R + '/src/game/memory.js');
const { mem } = buildMemory(new Uint8Array(fs.readFileSync(path.join(process.env.Z_DATA_ROOT || R, 'game/Z/ZED.EXE'))));
for (const a of [0x1467ba, 0x1467c2, 0x1467ca, 0x1467d2]) console.log(a.toString(16), Buffer.from(mem.u8a.subarray(S(a), S(a) + 8)).readDoubleLE(0));
for (let i = 0; i < 5; i++) {
  const p = mem.u32(S(0x138d58) + i * 4);
  const st = (p >= 0x21f000 && p < 0x2ce000) ? p - 0x20f000 : p - 0x1fe000;
  console.log(i, st.toString(16), Array.from(mem.u8a.subarray(S(st), S(st) + 40)).join(','));
}
