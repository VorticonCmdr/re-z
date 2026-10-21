// Dev aid: the first loop head where the port leaves the in-game oracle. The oracle run writes
// loop-head snapshots (tools/oracle/emu_m2.py ... --headsnaps N1,N2,... --out PREFIX ->
// PREFIX.head_N.bin); the port runs from the same dump and compares at each of them
// (tests/unit/levels.js classes), printing the counts and the first differing runs.
//   node tools/dev/level_bisect.mjs DUMP PREFIX MAXPASS
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { buildMemory } = await import(R + '/src/game/image.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const { gameFile } = await import(R + '/tests/unit/fixtures.js');
const { classifyIngame } = await import(R + '/tests/unit/levels.js');
const [dump, prefix, maxArg] = process.argv.slice(2);
const LO = 0x21f000;
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
mem.set(LO, new Uint8Array(fs.readFileSync(dump)));
const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
const st = (l) => (l < 0x2ce000 ? l - 0x20f000 : l < 0x402000 ? l - 0x1fe000 : l);
for (let p = 0; p <= Number(maxArg); p++) {
  const f = `${prefix}.head_${p}.bin`;
  if (fs.existsSync(f)) {
    const o = new Uint8Array(fs.readFileSync(f));
    let { rest } = classifyIngame(mem.u8a, o);
    // IGNORE=lo-hi[,lo-hi] (static hex): bytes of the oracle's stubbed Miles (e.g. speech state 11d738-11d73c)
    for (const r of (process.env.IGNORE || '').split(',').filter(Boolean)) {
      const [a, b] = r.split('-').map((x) => parseInt(x, 16) + (parseInt(x, 16) >= 0xd0000 ? 0x1fe000 : 0x20f000));
      rest = rest.filter((l) => l < a || l >= b);
    }
    console.log(`loop head ${p}: ${rest.length} differing bytes outside the classes`);
    if (rest.length) {
      const runs = [];
      for (const l of rest) {
        const last = runs[runs.length - 1];
        if (last && l - (last[0] + last[1]) < 4) last[1] = l - last[0] + 1;
        else runs.push([l, 1]);
      }
      for (const [l, k] of runs.slice(0, 30)) console.log(`  static ${st(l).toString(16)} +${k}  port ${[...mem.u8a.slice(l, l + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}  oracle ${[...o.slice(l - LO, l - LO + Math.min(k, 8))].map((x) => x.toString(16)).join(' ')}`);
      if (process.env.PORT_OUT) fs.writeFileSync(process.env.PORT_OUT, mem.u8a.slice(LO, 0x860000));
      break;
    }
  }
  if (p === Number(maxArg)) break;
  s.addTicks(4);
  s.pass();
}
