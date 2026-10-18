// EXPLORATORY: list code bytes that differ between the relocated LE image and a full-RAM
// tick capture (self-modified code). Usage: node tools/dev/code_diff.mjs MEMFILE lo-hi (static hex)
import fs from 'node:fs';
import { buildMemory } from '../../src/game/image.js';
import { gameFile } from '../../tests/unit/fixtures.js';
import { S } from '../../src/game/memory.js';

const [file, range] = process.argv.slice(2);
const live = new Uint8Array(fs.readFileSync(file));
const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
const [lo, hi] = range.split('-').map((x) => parseInt(x, 16));
let run = null;
const flush = () => { if (run) console.log(`${run[0].toString(16)}..${run[1].toString(16)}`); run = null; };
for (let a = lo; a < hi; a++) {
  if (mem.u8(S(a)) !== live[S(a)]) {
    if (run && run[1] >= a - 4) run[1] = a + 1; else { flush(); run = [a, a + 1]; }
  }
}
flush();
