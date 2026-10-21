// EXPLORATORY: the RNG debug ring (0x13a1e2, 16-byte entries: pass, caller - 0x1001f, [0xfe934],
// [0x11d530]; index [0x1d5afa]) of the port after N passes from a dump against an oracle snapshot:
// prints the entries before the ring index of both, newest last, decoded (caller static address).
//   node tools/dev/ring_cmp.mjs DUMP N SNAPSHOT.bin [COUNT]
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const { S } = await import(R + '/src/game/memory.js');
const [dump, nArg, snap, cnt = '24'] = process.argv.slice(2);
const LO = 0x21f000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
for (let p = 0; p < Number(nArg); p++) { s.addTicks(4); s.pass(); }
const o = new Uint8Array(fs.readFileSync(snap));
const ou32 = (live) => { const i = live - LO; return (o[i] | (o[i + 1] << 8) | (o[i + 2] << 16) | (o[i + 3] << 24)) >>> 0; };
const ring = S(0x13a1e2);
const pi = mem.u32(S(0x1d5afa)), oi = ou32(S(0x1d5afa));
console.log(`ring index port ${pi.toString(16)} oracle ${oi.toString(16)}`);
const show = (idx, get) => {
  const out = [];
  for (let k = Number(cnt); k > 0; k--) {
    const e = (idx - 0x10 * k) & 0x3ff;
    const pass = get(ring + e), ret = (get(ring + e + 4) + 0x1001f) >>> 0;
    out.push(`${pass.toString(16)}:${ret.toString(16)}`);
  }
  return out.join(' ');
};
console.log('port  ', show(pi, (a) => mem.u32(a)));
console.log('oracle', show(oi, ou32));
