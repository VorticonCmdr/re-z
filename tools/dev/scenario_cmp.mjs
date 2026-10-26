// EXPLORATORY: compares an input scenario's per-head picture hashes with the oracle's OUT.framehash.txt (emu_m2.py --framehash; line "n sha1" =
// the picture at loop head n + 1) and the memory at the stop with OUT.emu.bin. Usage:
//   node tools/dev/scenario_cmp.mjs svga|vga LEVEL PASSES 'SCRIPT' UNTIL ORACLEPREFIX
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { runScenario } = await import(R + '/tests/unit/scenarios.js');
const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
const [kind, level, passes, script, until, prefix] = process.argv.slice(2);
const keep = new Set((process.env.SHOTS || '').split(',').filter(Boolean).map(Number)); // heads whose pictures are compared pixel by pixel with OUT.shot_<k - 1>.bin
const pokeFn = process.env.POKE ? (await import(R + '/tests/unit/displaypokes.js')).DISPLAY_POKES[process.env.POKE] : null; // as scenario_start.mjs
const { s, hashes, pictures, r } = await runScenario(kind, Number(level), Number(passes), script, Number(until), keep, pokeFn);
console.log(JSON.stringify(r));
const want = new Map(fs.readFileSync(`${prefix}.framehash.txt`, 'utf8').split('\n').filter(Boolean).map((l) => l.split(' ')).map(([n, h]) => [Number(n) + 1, h]));
const bad = [];
for (const [k, h] of hashes) if (want.has(k) && want.get(k) !== h) bad.push(k);
console.log(`${hashes.size} loop heads, ${bad.length} differ${bad.length ? ': ' + bad.slice(0, 20).join(' ') : ''}`);
for (const [k, pic] of pictures) {
  const f = `${prefix}.shot_${k - 1}.bin`;
  if (!fs.existsSync(f)) continue;
  const o = fs.readFileSync(f).subarray(1);
  const w = kind === 'svga' ? 640 : 320, n = kind === 'svga' ? 256000 : 64000;
  let px = 0, x0 = 9999, y0 = 9999, x1 = -1, y1 = -1;
  for (let i = 0; i < n; i++) if (pic[i] !== o[i]) { px++; const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  let dac = 0;
  for (let i = 0; i < 768; i++) if (pic[n + i] !== o[n + i]) dac++;
  console.log(`head ${k}: ${px} px${px ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}, ${dac} DAC`);
  if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_L${k}.bin`, Buffer.concat([Buffer.from([0]), pic]));
}
if (fs.existsSync(`${prefix}.emu.bin`)) {
  const NAMES = Object.keys(INGAME_CLASSES);
  const c = classifyIngame(s.g.m.u8a, new Uint8Array(fs.readFileSync(`${prefix}.emu.bin`)), NAMES);
  console.log('memory', JSON.stringify(NAMES.map((k) => c.counts[k])), 'unclassified', c.rest.length, c.rest.slice(0, 20).map((a) => (a >= 0x2ce000 ? a - 0x1fe000 : a - 0x20f000).toString(16)).join(' '));
  if (process.env.VALUES) {
    const orc = new Uint8Array(fs.readFileSync(`${prefix}.emu.bin`));
    for (const a of c.rest.slice(0, 40)) console.log(`  ${(a >= 0x2ce000 ? a - 0x1fe000 : a - 0x20f000).toString(16)}: port ${s.g.m.u8a[a].toString(16)} oracle ${orc[a - 0x21f000].toString(16)}`);
  }
}
