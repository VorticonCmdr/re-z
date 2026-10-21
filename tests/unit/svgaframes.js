// Helpers for the SVGA-model frame tests (tests/unit/frames.test.js): DOSBox loop-head
// captures as Session start states with their screen pages, and RGB comparisons.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { buildMemory } from '../../src/game/image.js';
import { Memory } from '../../src/game/memory.js';
import { vga6ToRgba } from '../../src/formats/palette.js';

const LO = 0x2ce000;
const HI = 0x880000;
const SCN = path.join(DATA_ROOT, 'local/captures/scenarios');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

let base;
const indexCache = new Map();
function scenarioIndex(run) {
  if (!indexCache.has(run)) {
    const p = path.join(SCN, run, 'index.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dosbox/capture_scenario.py ${run})`);
    indexCache.set(run, JSON.parse(fs.readFileSync(p, 'utf8')));
  }
  return indexCache.get(run);
}
function readScn(run, name, want) {
  const p = path.join(SCN, run, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dosbox/capture_scenario.py ${run})`);
  const b = new Uint8Array(fs.readFileSync(p));
  if (want && sha(b) !== want) throw new Error(`SETUP FAILURE: checksum mismatch ${p}`);
  return b;
}

// loop head k of a scenario capture: { mem (port Memory at the loop head), rgb, dac }
export async function scenarioTick(run, k, { withMem = true } = {}) {
  const ix = scenarioIndex(run).ticks[String(k)];
  if (!ix) throw new Error(`SETUP FAILURE: no tick ${k} in ${run}`);
  const rgb = readScn(run, `tick${k}.rgb`, ix.rgb_sha256);
  const dac = readScn(run, `tick${k}.dac`);
  if (!withMem) return { rgb, dac };
  if (!base) base = buildMemory(await gameFile('hd:ZED.EXE')).mem;
  const raw = readScn(run, `tick${k}.mem`, ix.mem_sha256).subarray(0, HI - LO);
  const mem = new Memory(base.u8a.length);
  mem.u8a.set(base.u8a);
  mem.set(LO, raw);
  return { mem, rgb, dac };
}

// DOSBox's DAC expansion (src/formats/palette.js) as [r, g, b] per index
function expand(dac) {
  const lut = vga6ToRgba(dac);
  return Array.from(lut, (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff]);
}

// a 640x400 RGB capture as palette indices: the first index of the DAC with that colour (the
// captures hold colours only; any index of the same colour shows the same picture)
export function rgbToIndices(rgb, dac) {
  const inv = new Map();
  const pal = expand(dac);
  for (let i = 255; i >= 0; i--) inv.set((pal[i][0] << 16) | (pal[i][1] << 8) | pal[i][2], i);
  const out = new Uint8Array(256000);
  for (let j = 0; j < 256000; j++) {
    const v = inv.get((rgb[j * 3] << 16) | (rgb[j * 3 + 1] << 8) | rgb[j * 3 + 2]);
    if (v === undefined) throw new Error(`capture colour at pixel ${j} not in the DAC`);
    out[j] = v;
  }
  return out;
}

// pixels whose colour (indices through `dac`) differs from the RGB capture (optionally only
// where inside(x, y))
export function rgbMismatches(indices, dac, rgb, inside = null) {
  const pal = expand(dac);
  let n = 0;
  for (let j = 0; j < 256000; j++) {
    if (inside && !inside(j % 640, (j / 640) | 0)) continue;
    const c = pal[indices[j]];
    if (c[0] !== rgb[j * 3] || c[1] !== rgb[j * 3 + 1] || c[2] !== rgb[j * 3 + 2]) n++;
  }
  return n;
}
