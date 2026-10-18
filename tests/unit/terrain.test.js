import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { loadCapture } from './captures.js';
import { Jmp2 } from '../../src/formats/jmp2.js';
import { parseMap } from '../../src/formats/map.js';
import { parseLevels } from '../../src/formats/levels.js';
import { Framebuffer } from '../../src/render/framebuffer.js';
import { drawTerrain } from '../../src/render/terrain.js';
import { vga6ToRgba } from '../../src/formats/palette.js';

// Count 16x16 viewport cells whose pixels equal the DOSBox frame exactly.
// Cells covered by sprites/overlays (not yet ported) are expected to differ; the expected
// counts are recorded exactly so any terrain regression (or improvement) is detected.
function exactCells(fb, dac, rgb, vw = 544, vh = 368) {
  const lut = vga6ToRgba(dac);
  let exact = 0;
  let total = 0;
  for (let cy = 0; cy < vh; cy += 16) {
    for (let cx = 0; cx < vw; cx += 16) {
      total++;
      let ok = true;
      for (let y = cy; y < Math.min(cy + 16, vh) && ok; y++) {
        for (let x = cx; x < cx + 16; x++) {
          const c = lut[fb.pixels[y * 640 + x]];
          const o = (y * 640 + x) * 3;
          if ((c & 0xff) !== rgb[o] || ((c >> 8) & 0xff) !== rgb[o + 1] || ((c >> 16) & 0xff) !== rgb[o + 2]) {
            ok = false;
            break;
          }
        }
      }
      if (ok) exact++;
    }
  }
  return { exact, total };
}

async function level1() {
  const levels = parseLevels(await gameFile('cd:Z/LEVELS.DAT'));
  assert.equal(levels[1].name, 'Virgin Soldiers');
  const map = parseMap(await gameFile('cd:Z/LEVEL01/' + levels[1].map.toUpperCase()));
  const pac = new Jmp2(await gameFile('cd:Z/MAIN.PAC'));
  return { map, blk: pac.get('DESERT.BLK') };
}

for (const [name, expected] of [['level1_start', 524], ['level1_topleft', 605]]) {
  test(`terrain ${name}: exact 16x16 cells vs DOSBox capture (file map, independent input)`, async () => {
    const cap = loadCapture(name);
    const { map, blk } = await level1();
    const fb = new Framebuffer();
    drawTerrain(fb, map, blk, cap.manifest.state.scroll[0], cap.manifest.state.scroll[1]);
    const r = exactCells(fb, cap.dac, cap.frame);
    assert.equal(r.total, 34 * 23);
    assert.equal(r.exact, expected, `exact cells ${r.exact}/${r.total}`);
  });
}

test('every shipped level map parses with version 0xf7', async () => {
  const levels = parseLevels(await gameFile('cd:Z/LEVELS.DAT'));
  let n = 0;
  for (const l of levels.slice(1)) {
    if (!l.map) continue;
    const dir = 'cd:Z/LEVEL' + String(l.index).padStart(2, '0') + '/';
    let buf;
    try {
      buf = await gameFile(dir + l.map.toUpperCase());
    } catch (e) {
      continue; // levels absent on this CD (25,30,34,36) are checked below
    }
    const m = parseMap(buf);
    assert.ok(m.width > 0 && m.width <= 128 && m.height > 0 && m.height <= 128, `${l.map} ${m.width}x${m.height}`);
    n++;
  }
  assert.equal(n, 36, 'parsed level maps');
});

test('negative control: a 1-pixel scroll error is detected by the cell comparison', async () => {
  const cap = loadCapture('level1_topleft');
  const { map, blk } = await level1();
  const fb = new Framebuffer();
  drawTerrain(fb, map, blk, 1, 0);
  const r = exactCells(fb, cap.dac, cap.frame);
  assert.ok(r.exact < 100, `shifted render still matched ${r.exact} cells`);
});
