// EXPLORATORY: a level that switches between SVGA and VGA (Game Control, tools/dev against the dual-model oracle:
// emu_m2.py --svga --vga --shots ...). The port starts at START (a level's loop-head dump, SVGA or VGA state), runs the script (tests/unit/ingame.js
// syntax) and each loop head k is compared with the oracle's picture OUT.shot_<k - 1>.bin (byte 0: 0 = SVGA 640x400, 1 = VGA 320x200; then the
// picture and the DAC of the active mode).
//   node tools/dev/switch_cmp.mjs START.mem ORACLEPREFIX 'SCRIPT' UNTIL [x] [vga]   (vga: the start state is a VGA level with its VGA state START.vga)
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { sessionAtDump, runScript } = await import(R + '/tests/unit/ingame.js');
const { Vga } = await import(R + '/src/game/vga.js');
const [start, prefix, script, until] = process.argv.slice(2);
const vga = new Vga();
const s = await sessionAtDump(start, { envOpts: { video: { vga } }, session: { svga: 'empty' } });
const g = s.g;
if (process.argv[6] === 'vga') { // START.vga: the VGA state of a VGA-mode start (tools/dev/vga_run.mjs DUMP: planes, seq, gc, crtc, attr, mode, DAC)
  const raw = fs.readFileSync(start.replace(/\.mem$/, '.vga'));
  let o = 0;
  for (const p of vga.planes) { p.set(raw.subarray(o, o + 0x10000)); o += 0x10000; }
  for (const a of [vga.seq, vga.gc, vga.crtc, vga.attr]) { a.set(raw.subarray(o, o + a.length)); o += a.length; }
  vga.mode = raw[o++];
  g.env.video.dac.set(raw.subarray(o, o + 768));
  s.dac.set(raw.subarray(o, o + 768));
}
function active() {
  if (g.b(0xff352) === 0) { const o = new Uint8Array(64769); o[0] = 1; o.set(vga.display(), 1); o.set(g.env.video.dac, 64001); return o; }
  const o = new Uint8Array(256769); o[0] = 0; o.set(s.svga.display(), 1); o.set(g.env.video.dac || s.dac, 256001); return o;
}
function cmp(a, b) {
  if (a[0] !== b[0]) return `mode port ${a[0]} oracle ${b[0]}`;
  const n = a[0] === 1 ? 64000 : 256000;
  let px = 0, x0 = 9999, y0 = 9999, x1 = -1, y1 = -1;
  const w = a[0] === 1 ? 320 : 640;
  for (let i = 0; i < n; i++) if (a[1 + i] !== b[1 + i]) { px++; const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  let dac = 0;
  for (let i = 0; i < 768; i++) if (a[1 + n + i] !== b[1 + n + i]) dac++;
  return `${px} px${px ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}, ${dac} DAC (${a[0] ? 'VGA' : 'SVGA'})`;
}
const r = runScript(s, script, Number(until), {
  ticks: 4,
  maxFrames: 400,
  at: (k) => {
    const f = `${prefix}.shot_${k - 1}.bin`;
    const snap = active();
    if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_L${k}.bin`, snap);
    if (fs.existsSync(f)) console.log(`loop head ${k}: ${cmp(snap, fs.readFileSync(f))}`);
  },
  frame: (n) => { if (process.env.FRAMES) console.log(`dialog frame ${n} [0xff352]=${g.b(0xff352)}`); },
});
console.log(JSON.stringify(r), 'ff352', g.b(0xff352));
if (fs.existsSync(`${prefix}.emu.bin`)) { // the memory at the oracle's stop (the same loop head) outside the environment classes
  const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
  const NAMES = Object.keys(INGAME_CLASSES);
  const c = classifyIngame(g.m.u8a, new Uint8Array(fs.readFileSync(`${prefix}.emu.bin`)), NAMES);
  console.log('memory', JSON.stringify(NAMES.map((k) => c.counts[k])), 'unclassified', c.rest.length, c.rest.slice(0, 20).map((a) => a.toString(16)).join(' '));
}
