// Rendering the displayed frame from a replayed game state (as src/host/session.js render():
// loop-head adapter, building and effect draws recorded by the simulation during the pass) and
// comparing it with a DOSBox frame (.rgb 640x400x3 + .dac).
import fs from 'node:fs';
import path from 'node:path';
import { MemorySprites, Playfield, VIEW_W, VIEW_H } from '../../src/render/playfield.js';
import { drawStateFromLoopHead } from '../../src/render/loophead.js';
import { Framebuffer } from '../../src/render/framebuffer.js';
import { vga6ToRgba } from '../../src/formats/palette.js';

// g: the game after the pass (loop-head memory); strict: gates throw. Returns { fb, gates,
// ambiguous, pf }. opts.skip: renderer subsystems to skip (negative controls); opts.tweak(pf).
export function renderRunFrame(g, strict = true, opts = {}) {
  const sprites = new MemorySprites(g);
  const { mem, ambiguous } = drawStateFromLoopHead(g.m, sprites, { prev: opts.prev });
  const pf = new Playfield(mem, sprites, { strict });
  pf.buildingDraws = g.buildingDraws || new Map();
  pf.fxDraws = g.fxDraws || null;
  for (const s of opts.skip || []) pf.skip.add(s);
  if (opts.tweak) opts.tweak(pf);
  const fb = new Framebuffer();
  pf.render(fb);
  return { fb, gates: pf.g.recoveries.map(String), ambiguous, pf };
}

// mismatching pixels after mapping the indices through the captured DAC
export function frameMismatches(fb, t) {
  const lut = vga6ToRgba(t.dac);
  let all = 0, viewport = 0;
  const bad = new Uint8Array(640 * 400);
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < 640; x++) {
      const c = lut[fb.pixels[y * 640 + x]];
      const o = (y * 640 + x) * 3;
      if ((c & 0xff) !== t.rgb[o] || ((c >> 8) & 0xff) !== t.rgb[o + 1] || ((c >> 16) & 0xff) !== t.rgb[o + 2]) {
        all++;
        bad[y * 640 + x] = 1;
        if (x < VIEW_W && y < VIEW_H) viewport++;
      }
    }
  }
  // port | original | difference (red), 1920x400 binary PPM
  const ppm = () => {
    const W = 1920;
    const head = Buffer.from(`P6\n${W} 400\n255\n`);
    const px = Buffer.alloc(W * 400 * 3);
    for (let y = 0; y < 400; y++) {
      for (let x = 0; x < 640; x++) {
        const c = lut[fb.pixels[y * 640 + x]];
        const o = (y * 640 + x) * 3;
        const p = (y * W + x) * 3;
        px[p] = c & 0xff; px[p + 1] = (c >> 8) & 0xff; px[p + 2] = (c >> 16) & 0xff;
        px[p + 1920] = t.rgb[o]; px[p + 1921] = t.rgb[o + 1]; px[p + 1922] = t.rgb[o + 2];
        if (bad[y * 640 + x]) { px[p + 3840] = 255; } else { px[p + 3840] = t.rgb[o] >> 2; px[p + 3841] = t.rgb[o + 1] >> 2; px[p + 3842] = t.rgb[o + 2] >> 2; }
      }
    }
    return Buffer.concat([head, px]);
  };
  return { all, viewport, bad, ppm };
}

// DOSBox frame K of a run directory (frameK.rgb / frameK.dac), or null
export function runFrame(run, K) {
  const p = path.join(run.dir, `frame${K}.rgb`);
  if (!fs.existsSync(p)) return null;
  return { rgb: new Uint8Array(fs.readFileSync(p)), dac: new Uint8Array(fs.readFileSync(path.join(run.dir, `frame${K}.dac`))) };
}
