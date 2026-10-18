import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { loadCapture } from './captures.js';
import { Jmp2 } from '../../src/formats/jmp2.js';
import { gammaTable, applyGamma, PaletteFader } from '../../src/formats/palette.js';
import { parseOptions } from '../../src/formats/options.js';

test('OPTIONS.CFG gamma level of the shipped install', async () => {
  const o = parseOptions(await gameFile('hd:OPTIONS.CFG'));
  assert.equal(o.gamma, 2);
  assert.equal(o.svga, 1);
});

for (const cap of ['level1_start', 'level1_topleft']) {
  test(`${cap}: fade-from-black of gamma(DESERT.PAL) equals the live VGA DAC exactly`, async () => {
    const c = loadCapture(cap);
    const pal = new Jmp2(await gameFile('cd:Z/MAIN.PAC')).get('DESERT.PAL');
    const o = parseOptions(await gameFile('hd:OPTIONS.CFG'));
    const f = new PaletteFader();
    f.fadeTo(applyGamma(pal, gammaTable(o.gamma)), 15);
    let n = 0;
    while (f.step()) n++;
    assert.equal(n, 17, '2 wait steps + 15 fade steps');
    assert.deepEqual(Array.from(f.dac()), Array.from(c.dac));
  });
}

test('negative control: a different gamma level does not match the DAC', async () => {
  const c = loadCapture('level1_start');
  const pal = new Jmp2(await gameFile('cd:Z/MAIN.PAC')).get('DESERT.PAL');
  const f = new PaletteFader();
  f.fadeTo(applyGamma(pal, gammaTable(3)), 15);
  while (f.step());
  assert.notDeepEqual(Array.from(f.dac()), Array.from(c.dac));
  // and skipping the fade (plain gamma) is also detected
  assert.notDeepEqual(Array.from(applyGamma(pal, gammaTable(2))), Array.from(c.dac));
});
