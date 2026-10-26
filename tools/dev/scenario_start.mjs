// EXPLORATORY: the start state of an input scenario in the middle of a level, for the oracle: the port runs level LEVEL for PASSES
// passes (strict, 4 ticks per pass, no input; SVGA as tests/unit/frameslong.js, VGA as tests/unit/vgaroute.js) and writes
//   OUT.mem   the capture range 0x21f000..0x860000 (emu_m2.py --start-mem OUT.mem --lo 21f000 --entry 14741 --ingame)
//   OUT.vram  (svga) the 2 MB video memory of the model (emu_m2.py --svga --vram OUT.vram)
//   OUT.vga   (vga)  the VGA state (emu_m2.py --vga --vgainit OUT.vga; tools/dev/vga_run.mjs layout)
// and prints the sha256 of the .mem. Usage: node tools/dev/scenario_start.mjs svga|vga LEVEL PASSES OUT
import fs from 'node:fs';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { scenarioStart } = await import(R + '/tests/unit/scenarios.js');
const [kind, level, passes, out] = process.argv.slice(2);
// POKE=name: a poke scenario of tests/unit/displaypokes.js applied after the passes (the oracle starts from the poked memory)
const pokeFn = process.env.POKE ? (await import(R + '/tests/unit/displaypokes.js')).DISPLAY_POKES[process.env.POKE] : null;
const { s, h } = await scenarioStart(kind, Number(level), Number(passes), pokeFn);
const mem = s.g.m.u8a.subarray(0x21f000, 0x860000);
fs.writeFileSync(`${out}.mem`, mem);
if (kind === 'svga') fs.writeFileSync(`${out}.vram`, s.svga.vram);
else {
  const v = h.vga;
  fs.writeFileSync(`${out}.vga`, Buffer.concat([...v.planes.map((p) => Buffer.from(p)), Buffer.from(v.seq), Buffer.from(v.gc), Buffer.from(v.crtc), Buffer.from(v.attr),
    Buffer.from([v.mode]), Buffer.from(s.g.env.video.dac)]));
}
console.log(crypto.createHash('sha256').update(mem).digest('hex'));
