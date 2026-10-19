// Dev aid: the port's front end with the VGA model up to menu pass N (no menu input); writes the
// displayed picture (64000 indices + the 768-byte DAC, the layout of emu_m2.py --vgasnap) and
// compares it with local/captures/menu.png. Usage: node tools/dev/menu_frame.mjs [N=40] [OUT]
import { bootFrames, toMenuPass, screenRgb } from '../../tests/unit/frontend-run.js';
import { readPng } from '../../tests/unit/png.js';
import { DATA_ROOT } from '../../tests/unit/fixtures.js';
import fs from 'node:fs';
import path from 'node:path';

const n = +(process.argv[2] || 40);
const out = process.argv[3];
const run = await bootFrames();
toMenuPass(run, n);
const pix = run.vga.display();
if (out) fs.writeFileSync(out, Buffer.concat([Buffer.from(pix), Buffer.from(run.g.env.video.dac)]));
const cap = readPng(path.join(DATA_ROOT, 'local/captures/menu.png'));
const rgb = screenRgb(run);
let diff = 0;
const bbox = [999, 999, -1, -1];
for (let i = 0; i < 64000; i++) {
  if (rgb[i * 3] !== cap.rgb[i * 3] || rgb[i * 3 + 1] !== cap.rgb[i * 3 + 1] || rgb[i * 3 + 2] !== cap.rgb[i * 3 + 2]) {
    diff++;
    const x = i % 320, y = Math.floor(i / 320);
    bbox[0] = Math.min(bbox[0], x); bbox[1] = Math.min(bbox[1], y); bbox[2] = Math.max(bbox[2], x); bbox[3] = Math.max(bbox[3], y);
  }
}
console.log(`menu pass ${n}: ${diff} pixels differ from menu.png${diff ? ` (bbox ${bbox})` : ''}; video writes ${run.vga.writes}`);
