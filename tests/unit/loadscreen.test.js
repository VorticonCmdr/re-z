// The loading screen of the level load as frames (src/game/screen.js fn88eb2Frames, src/game/level.js
// loadLevelFrames): the translated code draws the picture into the VGA model and fades the palette
// in step by step; the host (FrameRunner) takes one tick per yielded retrace instead of showing only
// the last picture [host: pacing; the pictures and fades are the translated code's, equal to the
// synchronous run]. The synchronous loadLevel (drive) runs the same code to the same state: the
// level tests compare that state with the oracle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { hostBoot, runUntil, press, click, menuReady, ticks } from './hostflow.js';

const at = (mx, my) => [mx * 2, my * 2];

async function loadingFrames(level) {
  const h = await hostBoot();
  const g = h.g;
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 3);
  ticks(h, 20);
  press(h, 1);
  runUntil(h, () => menuReady(g));
  click(h, ...at(268, 98)); // SVGA Off
  click(h, ...at(268, 115)); // Scenes Off
  if (level !== 1) g.setb(0x10cdd5, level);
  // New Game: press and release, then every host tick is observed
  h.input.mouseEvent(1, 0, ...at(68, 62));
  ticks(h, 6);
  h.input.mouseEvent(2, 1, ...at(68, 62));
  ticks(h, 6);
  h.input.mouseEvent(4, 0, ...at(68, 62));
  const frames = [];
  let last = null;
  for (let t = 0; t < 4000 && !h.runner.done; t++) {
    h.input.addTicks(1);
    h.runner.resume(1);
    const pic = crypto.createHash('sha1').update(h.vga.display()).digest('hex');
    const dac = Array.from(g.env.video.dac).reduce((a, b) => a + b, 0);
    const key = pic + ':' + dac;
    if (key !== last) frames.push({ t, pic, dac, loading: g.b(0x13d771) });
    last = key;
  }
  assert.ok(h.runner.done, 'the level was set up');
  return frames;
}

test('the loading screen is stepped: the picture appears and its palette fades in over several frames', async () => {
  const f = await loadingFrames(2);
  const during = f.filter((x) => x.loading !== 0);
  const pics = new Set(during.map((x) => x.pic));
  // the fade out of the menu picture, the loading picture, its 15-step fade in
  assert.ok(during.length >= 15, `${during.length} distinct frames while loading`);
  assert.ok(pics.size >= 2, 'at least two different pictures (the menu, the loading picture)');
  // the last loading picture is faded in completely: the palette brightness rises monotonically
  // over the final fade steps
  const last = during.filter((x) => x.pic === during[during.length - 1].pic);
  assert.ok(last.length >= 10, `${last.length} fade steps of the loading picture`);
  for (let i = 1; i < last.length; i++) assert.ok(last[i].dac >= last[i - 1].dac, `fade step ${i}`);
});

test('negative control: driven synchronously (the old behaviour) only the last picture is seen', async () => {
  const { EXT } = await import('../../src/game/level-ext.js');
  const { drive } = await import('../../src/game/flow.js');
  const orig = EXT.loadingScreenFrames;
  EXT.loadingScreenFrames = function* (g) { drive(orig(g)); };
  try {
    const during = (await loadingFrames(2)).filter((x) => x.loading !== 0);
    assert.ok(during.length < 5, `${during.length} frames`);
  } finally {
    EXT.loadingScreenFrames = orig;
  }
});
