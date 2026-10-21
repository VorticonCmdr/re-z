// EXPLORATORY: builds local/captures/oracle/vga_long (the fixtures of the "long run" tests in
// tests/unit/vga.test.js) from the oracle runs of tools/dev/oracle_vga_long.sh: OUT holds
// oNN.vga_14741_J.bin (the displayed 320x200 picture + DAC after J - 1 passes, 64768 bytes) and
// startNN.mem (the start state both runs begin from). Fixtures are gzip; meta.json lists sha256 of the
// uncompressed files and of each start state. Usage: node tools/dev/mkvga_long.mjs OUT [LEVEL ...]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const [src, ...levels] = process.argv.slice(2);
// MEM_LEVELS=2,6,..: also store the oracle's memory at the stop (oNN.emu.bin) for these levels, after checking that the port's
// memory equals it outside the classes (tests/unit/levels.js INGAME_CLASSES); a level with unclassified bytes is reported and skipped
const memLevels = new Set((process.env.MEM_LEVELS || '').split(',').filter(Boolean).map(Number));
const DEST = path.join(process.env.Z_DATA_ROOT || R, 'local/captures/oracle/vga_long');
fs.mkdirSync(DEST, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const metaFile = path.join(DEST, 'meta.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : { levels: {}, files: {} };
for (let L = 1; L <= 20; L++) {
  if (levels.length && !levels.includes(String(L))) continue;
  const NN = String(L).padStart(2, '0');
  const heads = fs.readdirSync(src).map((f) => f.match(new RegExp(`^o${NN}\\.vga_14741_(\\d+)\\.bin$`))).filter(Boolean).map((m) => Number(m[1]) - 1).sort((a, b) => a - b);
  if (!heads.length) continue;
  for (const f of Object.keys(meta.files)) if (f.startsWith(NN + '_')) delete meta.files[f];
  for (const k of heads) {
    const raw = fs.readFileSync(path.join(src, `o${NN}.vga_14741_${k + 1}.bin`));
    const name = `${NN}_${k}.vga.gz`;
    fs.writeFileSync(path.join(DEST, name), zlib.gzipSync(raw, { level: 9 }));
    meta.files[name] = sha(raw);
  }
  const hf = path.join(src, `o${NN}.framehash.txt`);
  let hash = null;
  if (fs.existsSync(hf)) {
    // a run cut short: the compared passes end at the last sampled head with a hash line (the list is trimmed to it)
    const lines = fs.readFileSync(hf, 'utf8').split('\n').filter(Boolean);
    const cap = Number((process.env.CAPS || '').split(',').map((x) => x.split(':')).find(([l]) => Number(l) === L)?.[1] || Infinity); // CAPS=17:1814: compare only to a pass (a known divergence after it)
    while (heads.length && (heads[heads.length - 1] > lines.length - 1 || heads[heads.length - 1] > cap)) heads.pop();
    const raw = Buffer.from(lines.slice(0, heads[heads.length - 1] + 1).join('\n') + '\n');
    hash = `${NN}_hashes.txt.gz`;
    fs.writeFileSync(path.join(DEST, hash), zlib.gzipSync(raw, { level: 9 }));
    meta.files[hash] = sha(raw);
  }
  meta.levels[L] = { passes: heads[heads.length - 1], heads, hash, start: sha(fs.readFileSync(path.join(src, `start${NN}.mem`)).subarray(0, 0x860000 - 0x21f000)) };
  meta.levels[L].mem = null;
  meta.levels[L].counts = null;
  if (memLevels.has(L) && fs.existsSync(path.join(src, `o${NN}.emu.bin`))) { // (a run cut short has no memory at its end)
    const { vgaLevel, runPasses } = await import(R + '/tests/unit/vgaroute.js');
    const { classifyIngame } = await import(R + '/tests/unit/levels.js');
    const { ALL_NAMES, BASE_NAMES } = await import(R + '/tests/unit/videoclasses.js');
    const mem = new Uint8Array(fs.readFileSync(path.join(src, `o${NN}.emu.bin`)));
    const { g, s } = await vgaLevel(L);
    runPasses(s, meta.levels[L].passes);
    const r = classifyIngame(g.m.u8a, mem, ALL_NAMES);
    if (r.rest.length) console.log(`level ${L}: memory NOT stored, ${r.rest.length} unclassified differing bytes, first ${r.rest.slice(0, 12).map((a) => a.toString(16)).join(' ')}`);
    else {
      meta.levels[L].mem = `${NN}_p${meta.levels[L].passes}.emu.gz`;
      meta.levels[L].counts = BASE_NAMES.map((n) => r.counts[n]);
      fs.writeFileSync(path.join(DEST, meta.levels[L].mem), zlib.gzipSync(Buffer.from(mem), { level: 6 }));
      meta.files[meta.levels[L].mem] = sha(Buffer.from(mem));
    }
  }
  console.log(`level ${L}: ${heads.length} frames to pass ${heads[heads.length - 1]}${meta.levels[L].mem ? ', memory' : ''}`);
}
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
