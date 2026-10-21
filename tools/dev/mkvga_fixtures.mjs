// EXPLORATORY: builds local/captures/oracle/vga (the fixtures of tests/unit/vga.test.js) from the
// oracle runs of docs/evidence/vga.md "Fixtures": OUTDIR holds o_startL.vga_14741_J.bin (the displayed
// picture + DAC at the J-th loop head = after J - 1 passes), o_startL.emu.bin (memory at the end),
// o_scn2.*, l1a.vgastate_14741_1.bin. Usage:
//   node tools/dev/mkvga_fixtures.mjs OUTDIR LEVEL:PASSES,... [memLevels=1,4,5,9,12,13,17,20]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { vgaLevel, runPasses } = await import(R + '/tests/unit/vgaroute.js');
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const [src, plan, memArg = '1,4,5,9,12,13,17,20'] = process.argv.slice(2);
const OUT = path.join(R, 'local/captures/oracle/vga');
fs.mkdirSync(OUT, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const files = {};
const put = (name, buf, level = 9) => {
  fs.writeFileSync(path.join(OUT, name), zlib.gzipSync(buf, { level }));
  files[name] = sha(buf);
};
const NAMES = Object.keys(INGAME_CLASSES);
const meta = { levels: {}, files, scenario: null, state1: null };
const memLevels = new Set(memArg.split(',').map(Number));
for (const item of plan.split(',')) {
  const [L, N] = item.split(':').map(Number);
  const have = [];
  for (let j = 2; j <= N + 1; j++) if (fs.existsSync(path.join(src, `o_start${L}.vga_14741_${j}.bin`))) have.push(j - 1);
  const pick = have.filter((k, i) => i === 0 || i === have.length - 1 || i % 12 === 0);
  const { g, s, startSha } = await vgaLevel(L);
  const lv = { passes: N, start: startSha, frames: pick, mem: null, counts: null };
  for (const k of pick) put(`${String(L).padStart(2, '0')}_${k}.vga.gz`, fs.readFileSync(path.join(src, `o_start${L}.vga_14741_${k + 1}.bin`)));
  if (memLevels.has(L)) {
    const memFile = path.join(src, `o_start${L}.emu.bin`);
    const mem = new Uint8Array(fs.readFileSync(memFile));
    runPasses(s, N);
    const r = classifyIngame(g.m.u8a, mem, NAMES);
    if (r.rest.length) throw new Error(`level ${L}: ${r.rest.length} unclassified bytes`);
    lv.mem = `${String(L).padStart(2, '0')}_p${N}.emu.gz`;
    lv.counts = NAMES.map((n) => r.counts[n]);
    put(lv.mem, Buffer.from(mem), 6);
  }
  meta.levels[L] = lv;
  console.log(`level ${L}: ${pick.length} frames${lv.mem ? ', memory' : ''}`);
}
const st = path.join(src, 'l1a.vgastate_14741_1.bin');
if (fs.existsSync(st)) { put('state1.vgastate.gz', fs.readFileSync(st)); meta.state1 = 'state1.vgastate.gz'; }
const scn = path.join(src, 'o_scn2.emu.bin');
if (fs.existsSync(scn)) {
  // [k, ax, bx, driver x, driver y]: the oracle's --script 'L<k>:mouse:ax,bx,cx,dx'
  const events = [[5, 1, 0, 1088, 96], [7, 2, 1, 1088, 96], [8, 4, 0, 1088, 96], [12, 1, 0, 800, 480], [14, 2, 1, 800, 480], [15, 4, 0, 800, 480],
    [60, 1, 0, 400, 800], [62, 2, 1, 400, 800], [70, 1, 0, 1200, 900], [72, 4, 0, 1200, 900]];
  const frames = [];
  for (let k = 5; k <= 200; k += 5) if (fs.existsSync(path.join(src, `o_scn2.vga_14741_${k + 1}.bin`))) frames.push(k);
  for (const k of frames) put(`scn_${k}.vga.gz`, fs.readFileSync(path.join(src, `o_scn2.vga_14741_${k + 1}.bin`)));
  put('scn_p200.emu.gz', fs.readFileSync(scn), 6);
  meta.scenario = { passes: 200, events, frames, mem: 'scn_p200.emu.gz' };
}
fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 1));
console.log('done');
