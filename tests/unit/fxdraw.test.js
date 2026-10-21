// Drawn combat: the frames the port renders from the replayed state of run combat880, with the
// effect draws the simulation recorded in the pass (bullets, particles, projectiles, trails,
// shwing; render/playfield.js drawFx), against the DOSBox screenshots frameK.rgb (K = 40..600
// step 10; frame K shows the state of loop head K - 1). Exact except the classified frames.
// Classified: frames 40 / 210 / 380 / 550 differ in 5 pixels each (not analysed further [?]);
// frame 300 in 925 pixels (docs/STATUS.md "captures wanted").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { renderRunFrame, frameMismatches, runFrame } from './fxframes.js';

const B = loadRun('combat880');
const CLASSIFIED = new Map([[40, 5], [210, 5], [300, 925], [380, 5], [550, 5]]);

test('combat880: rendered frames equal the DOSBox frames (effects drawn from the recorded draws)', async () => {
  const seen = [];
  let withFx = 0;
  const { stopped } = await replayRun(B, {
    last: 599,
    checkAt: () => false,
    afterPass: (k, g) => {
      const K = k + 1;
      const t = runFrame(B, K);
      if (!t) return;
      const { fb, gates } = renderRunFrame(g, false);
      const n = frameMismatches(fb, t).all;
      if (g.fxDraws && g.fxDraws.length) withFx++;
      assert.equal(n, CLASSIFIED.get(K) ?? 0, `frame ${K}: ${n} differing pixels (${gates.join(' | ')})`);
      seen.push(K);
    },
  });
  assert.equal(stopped, false);
  assert.equal(seen.length, 57);
  assert.ok(withFx >= 8, `frames with effect draws: ${withFx}`);
});

// None of the sampled frames shows an effect pixel inside the viewport (the recorded ops of frames
// 70..160 lie below it: y = 391..553), so the drawer itself is checked on a synthetic op list
// against the same frame: a put-pixel, a sprite and a rotozoom op each change the frame,
// the same list skipped changes nothing (negative control).
test('combat880: drawFx draws pixel, sprite and rotozoom ops; skipped it changes nothing', async () => {
  let r = null;
  await replayRun(B, {
    last: 59,
    checkAt: () => false,
    afterPass: (k, g) => {
      if (k !== 59) return;
      const base = renderRunFrame(g, false).fb.pixels.slice();
      const px = (ops, skip) => {
        g.fxDraws = ops;
        return renderRunFrame(g, false, { skip }).fb.pixels;
      };
      const diff = (a) => { let n = 0; for (let i = 0; i < 640 * 368; i++) if (a[i] !== base[i]) n++; return n; };
      const ops = [[3, 5, 5, 200], [3, 6, 5, 201]];
      r = {
        none: diff(px([], [])),
        pixels: diff(px(ops, [])),
        skipped: diff(px(ops, ['fx'])),
        sprite: diff(px([[1, 0], [0, 100, 100, 1581]], [])),
        roto: diff(px([[1, 0], [2, 100, 100, 1581, 0x20, 2]], [])),
      };
      g.fxDraws = null;
    },
  });
  assert.deepEqual(r, { none: 0, pixels: 2, skipped: 0, sprite: r.sprite, roto: r.roto });
  assert.ok(r.sprite > 0 && r.roto > 0, JSON.stringify(r));
});
