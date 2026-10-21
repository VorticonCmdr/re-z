// EXPLORATORY: the port's SVGA model against DOSBox frames. Start at loop head K of a scenario
// capture with the displayed page = frame K and the back page = frame K-1 (RGB mapped to
// indices), run N strict passes (4 ticks each), compare frame K+i with the capture.
//   node tools/dev/svga_dosbox.mjs RUN K N
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { scenarioTick, rgbToIndices, rgbMismatches } = await import(R + '/tests/unit/svgaframes.js');
const { Session } = await import(R + '/src/host/session.js');
const { nodeSyncFS } = await import(R + '/tests/unit/nodefs.js');
const [run, kArg, nArg] = process.argv.slice(2);
const K = Number(kArg), N = Number(nArg);
const cur = await scenarioTick(run, K);
const prev = await scenarioTick(run, K - 1, { withMem: false });
const s = new Session(cur.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
s.dac.set(cur.dac);
s.svga.fill(s.g.d(0x131369), rgbToIndices(cur.rgb, cur.dac));
s.svga.fill(s.g.d(0x131365), rgbToIndices(prev.rgb, prev.dac));
for (let i = 1; i <= N; i++) {
  s.addTicks(4);
  s.pass();
  const want = await scenarioTick(run, K + i, { withMem: false });
  const fb = s.render();
  let dac = 0;
  for (let j = 0; j < 768; j++) if (s.dac[j] !== want.dac[j]) dac++;
  console.log(`frame ${K + i}: ${rgbMismatches(fb.pixels, s.dac, want.rgb)} px, dac ${dac}`);
}
