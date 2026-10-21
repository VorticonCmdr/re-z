// The displayed frame drawn at draw time into the SVGA model (src/game/svga.js; Session option
// svga): the simulation's drawing code writes the pixels while the pass runs, swap_wait flips the
// pages, the frame is the page at the display start.
// 1. [reg] against DOSBox: from a loop-head capture whose two pages are seeded with the captured
//    frames k (displayed) and k-1 (back page), strict passes (4 ticks each) reproduce the captured
//    frames k+1.. in all 640x400 pixels and the DAC.
// 2. [oracle] against the in-game Unicorn oracle with its SVGA model (tools/oracle/emu_m2.py
//    --svga, validated on the same DOSBox frames: docs/evidence/playfield.md "SVGA model"): from
//    each campaign level's first loop head (both pages empty, as the oracle starts) the port's
//    frames equal the oracle's at the fixture loop heads (palette indices and DAC), all planets.
// Fixtures: local/captures/oracle/frames (meta.json: sha256 of the uncompressed files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { scenarioTick, rgbToIndices, rgbMismatches } from './svgaframes.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';
import { Svga } from '../../src/game/svga.js';
import { Playfield } from '../../src/render/playfield.js';

// ---- 1. DOSBox ------------------------------------------------------------------------------

const viewport = (x, y) => x < 544 && y < 368;

// seedBack: the capture for the back page, null = black
async function dosboxRun(run, k, n, { seedBack = k - 1, before } = {}) {
  const cur = await scenarioTick(run, k);
  const s = new Session(cur.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
  s.dac.set(cur.dac);
  s.svga.fill(s.g.d(0x131369), rgbToIndices(cur.rgb, cur.dac));
  if (seedBack !== null) {
    const back = await scenarioTick(run, seedBack, { withMem: false });
    s.svga.fill(s.g.d(0x131365), rgbToIndices(back.rgb, back.dac));
  }
  if (before) before(s);
  const out = [];
  for (let i = 1; i <= n; i++) {
    s.addTicks(4);
    s.pass();
    const want = await scenarioTick(run, k + i, { withMem: false });
    const fb = s.render();
    let dac = 0;
    for (let j = 0; j < 768; j++) if (s.dac[j] !== want.dac[j]) dac++;
    out.push({ frame: k + i, px: rgbMismatches(fb.pixels, s.dac, want.rgb), dac,
      view: rgbMismatches(fb.pixels, s.dac, want.rgb, viewport) });
  }
  return out;
}

const DOSBOX_RUNS = [
  ['idle_202', 203, 51], // 204..254
  ['idle_259', 256, 6], // 257..262
  ['idle_long', 86, 4], // 87..90
  ['idle_long', 109, 11], // 110..120
  ['idle_long', 478, 2], // 479, 480: a particle burst (do_pixel_fx)
  ['idle_long', 580, 2],
  ['idle_long', 683, 2],
];

for (const [run, k, n] of DOSBOX_RUNS) {
  test(`SVGA model: ${run} frames ${k + 1}..${k + n} equal the DOSBox frames (all pixels, DAC)`, async () => {
    const r = await dosboxRun(run, k, n);
    assert.deepEqual(r.filter((f) => f.px || f.dac), [], JSON.stringify(r.filter((f) => f.px || f.dac).slice(0, 4)));
  });
}

test('SVGA model negative controls: black back page, terrain skipped, one pass later, pointer', async () => {
  // a black back page: the pass redraws the whole viewport (exact) but only the flagged panel
  // strips (the rest of the panel stays black)
  const black = await dosboxRun('idle_202', 203, 1, { seedBack: null });
  assert.equal(black[0].view, 0);
  assert.ok(black[0].px > 10000, `black back page: ${black[0].px}`);
  // the same with the terrain drawer skipped: the viewport differs
  const draw = Playfield.prototype.drawTerrain;
  Playfield.prototype.drawTerrain = function () {};
  let r;
  try {
    r = await dosboxRun('idle_202', 203, 1, { seedBack: null });
  } finally {
    Playfield.prototype.drawTerrain = draw;
  }
  assert.ok(r[0].view > 100000, `terrain skipped: ${r[0].view}`);
  // the frame of loop head 205 compared with the capture of 204
  {
    const cur = await scenarioTick('idle_202', 203);
    const s = new Session(cur.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
    s.dac.set(cur.dac);
    for (let i = 0; i < 2; i++) { s.addTicks(4); s.pass(); }
    const want = await scenarioTick('idle_202', 204, { withMem: false });
    assert.ok(rgbMismatches(s.render().pixels, s.dac, want.rgb) > 100, 'one pass later');
  }
  // the pointer moved over the panel before the pass: only its two 16x16 boxes differ
  const moved = await dosboxRun('idle_202', 203, 1, { before: (s) => s.mouseEvent(1, 0, 600, 240) });
  assert.ok(moved[0].px > 0 && moved[0].px <= 2 * 256, `pointer moved: ${moved[0].px}`);
});

// ---- 2. oracle, all campaign levels ---------------------------------------------------------

const FDIR = path.join(DATA_ROOT, 'local/captures/oracle/frames');
let meta;
function fixtureMeta() {
  if (!meta) {
    const p = path.join(FDIR, 'meta.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (docs/evidence/playfield.md, "SVGA model")`);
    meta = JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return meta;
}
function fixture(name, kind = 'frames') {
  const p = path.join(FDIR, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing oracle fixture ${p}`);
  const b = zlib.gunzipSync(fs.readFileSync(p));
  if (crypto.createHash('sha256').update(b).digest('hex') !== fixtureMeta()[kind][name]) throw new Error(`SETUP FAILURE: ${p} checksum mismatch`);
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}

function frameDiff(s, o) {
  const px = s.render().pixels;
  let n = 0;
  for (let i = 0; i < 256000; i++) if (px[i] !== o[i]) n++;
  let dac = 0;
  for (let i = 0; i < 768; i++) if (s.dac[i] !== o[256000 + i]) dac++;
  return { n, dac };
}

async function levelSession(level) {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS(), svga: 'empty' });
  s.dacFromFadeState();
  return s;
}

for (let level = 1; level <= 20; level++) {
  test(`level ${level}: the displayed frames equal the oracle's SVGA frames`, async () => {
    const plan = fixtureMeta().plan[String(level)];
    const s = await levelSession(level);
    const bad = [];
    let p = 0;
    for (const k of plan) {
      for (; p < k; p++) { s.addTicks(4); s.pass(); }
      const name = `${String(level).padStart(2, '0')}_${k}.svga.gz`;
      const d = frameDiff(s, fixture(name));
      if (d.n || d.dac) bad.push(`loop head ${k}: ${d.n} px, ${d.dac} DAC bytes`);
    }
    assert.deepEqual(bad, []);
  });
}

test('oracle frames negative controls: another loop head, rings off, the loop-head renderer', async () => {
  // level 5: loop head 12 equals the oracle; the frame rendered from the loop-head state
  // instead (src/render/loophead.js, the path without the model) shows the lava animation one
  // step off there (background_animation writes the cells after do_scr; the adapter cannot
  // tell); loop head 99 against the oracle's 150
  {
    const s = await levelSession(5);
    for (let p = 0; p < 12; p++) { s.addTicks(4); s.pass(); }
    const o = fixture('05_12.svga.gz');
    assert.equal(frameDiff(s, o).n, 0);
    const px = s.render(true).pixels;
    let n = 0;
    for (let i = 0; i < 256000; i++) if (px[i] !== o[i]) n++;
    assert.ok(n > 50, `loop-head render: ${n}`);
    for (let p = 12; p < 99; p++) { s.addTicks(4); s.pass(); }
    assert.ok(frameDiff(s, fixture('05_150.svga.gz')).n > 1000);
  }
  // level 4: the production ring of the radar building (pass 308 on) is in the frame: without
  // it ([0xf3f68] = 1 for the last pass, the switch FUN_0004cf02 tests) the radar differs
  {
    const s = await levelSession(4);
    for (let p = 0; p < 331; p++) { s.addTicks(4); s.pass(); }
    s.g.setd(0xf3f68, 1);
    s.addTicks(4); s.pass();
    s.g.setd(0xf3f68, 0);
    const d = frameDiff(s, fixture('04_332.svga.gz'));
    assert.ok(d.n > 0 && d.n < 200, `ring skipped: ${d.n}`);
  }
});

test('production rings, the building-top sound, the speech message and the exploding objects: memory equal to the oracle (levels 4, 9, 20)', async () => {
  const NAMES = Object.keys(INGAME_CLASSES);
  for (const [level, n, counts] of [[4, 1036, [20, 0, 0, 0, 7460, 366, 0, 0, 3, 16, 1, 1]], [9, 666, [20, 0, 0, 0, 2842, 305, 0, 0, 3, 14, 1, 1]], [20, 516, [20, 0, 0, 0, 2627, 274, 0, 0, 3, 14, 1, 1]]]) {
    const s = await levelSession(level);
    for (let p = 0; p < n; p++) { s.addTicks(4); s.pass(); }
    const r = classifyIngame(s.g.m.u8a, fixture(`${String(level).padStart(2, '0')}_p${n}.emu.gz`, 'memory'), NAMES);
    assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `level ${level}: ${r.rest.length} unclassified differing bytes`);
    if (process.env.PRINT_COUNTS) console.log(level, JSON.stringify(NAMES.map((k) => r.counts[k])));
    if (counts) assert.deepEqual(NAMES.map((k) => r.counts[k]), counts, `level ${level}`);
  }
});

test('the frame before pass 0: the level start leaves both pages black (mode set, FUN_0003c469)', async () => {
  const sv = new Svga();
  sv.vram.fill(0xaa);
  const { c, error } = await levelSetupFromCapture(1, { perturb: (g) => { g.env.video.svga = sv; } });
  if (error) throw error;
  const shown = sv.display();
  assert.equal(shown.some((v) => v !== 0), false, 'displayed page');
  assert.equal(sv.vram.subarray(c.g.d(0x131365) << 16, (c.g.d(0x131365) << 16) + 256000).some((v) => v !== 0), false, 'back page');
  assert.equal(sv.start, (c.g.d(0x131369) << 16) >>> 0);
});
