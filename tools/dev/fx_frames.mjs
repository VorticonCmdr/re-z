// EXPLORATORY (not a test): replay run combat880 strictly and compare the displayed frames with
// the DOSBox frames (frameK.rgb/.dac, K = 40..600 step 10). frameK is the frame the port renders
// at loop head K-1 (tests/unit/fxframes.js; the capture's screenshot lags one pass). Rendered
// with the draws the simulation recorded in the pass (g.fxDraws); prints the mismatching pixels
// (viewport / whole frame) and the drawing gates that fired (renderer non-strict).
//   node tools/dev/fx_frames.mjs [first=40] [last=600] [outDir]
// outDir: writes kK.ppm (port | original | difference) for frames with mismatches.
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
await import(R + '/src/game/level.js');
const { loadRun, replayRun } = await import(R + '/tests/unit/replay.js');
const { renderRunFrame, frameMismatches, runFrame } = await import(R + '/tests/unit/fxframes.js');
const [a0, a1, outDir] = process.argv.slice(2);
const first = Number(a0 || 40), last = Number(a1 || 600);
const run = loadRun('combat880');
await replayRun(run, {
  last: last - 1,
  checkAt: () => false,
  afterPass: (k, g) => {
    const K = k + 1;
    if (K < first || K > last) return;
    const t = runFrame(run, K);
    if (!t) return;
    const { fb, gates } = renderRunFrame(g, false);
    const mm = frameMismatches(fb, t);
    const ops = g.fxDraws ? g.fxDraws.length : 0;
    console.log(`frame ${K} (loop head ${k}): viewport ${mm.viewport}, frame ${mm.all}, fx ops ${ops}${gates.length ? '  gates: ' + [...new Set(gates)].join(' | ') : ''}`);
    if (outDir && mm.all) fs.writeFileSync(path.join(outDir, `k${K}.ppm`), mm.ppm());
  },
});
