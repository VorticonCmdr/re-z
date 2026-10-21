// EXPLORATORY: level 1 in VGA mode (route of vga_level.mjs), then strict passes with the VGA model;
// the displayed picture (320x200 indices + DAC) after pass k against an oracle snapshot
// (emu_m2.py --vga --vgasnap 14741#N: after N-1 passes):
//   node tools/dev/vga_run.mjs PASSES [ORACLE_PREFIX]    (files PREFIX.vga_14741_<k+1>.bin)
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { hostBoot, runUntil, press, click, menuReady, ticks } = await import(R + '/tests/unit/hostflow.js');
const { Session } = await import(R + '/src/host/session.js');
const [nArg, prefix] = process.argv.slice(2);
const at = (mx, my) => [mx * 2, my * 2];
const h = await hostBoot();
const g = h.g;
press(h, 1);
runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
press(h, 1);
runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 3);
ticks(h, 20);
press(h, 1);
runUntil(h, () => menuReady(g));
click(h, ...at(268, 98));
click(h, ...at(268, 115));
if (process.env.LEVEL) g.setb(0x10cdd5, Number(process.env.LEVEL)); // as Replay Level: [0x10cdd5] = the level
click(h, ...at(68, 62));
runUntil(h, () => h.runner.done);
console.log(`level ${g.b(0xf3d63)} VGA ${g.b(0xff352) === 0}`);
const s = new Session(g.m, { env: g.env });
if (process.env.DUMP) { // the start state for the in-game oracle (emu_m2.py --start-mem DUMP.mem --lo 21f000 --entry 14741 --vgainit DUMP.vga)
  fs.writeFileSync(`${process.env.DUMP}.mem`, g.m.u8a.subarray(0x21f000, 0x860000));
  fs.writeFileSync(`${process.env.DUMP}.vga`, Buffer.concat([...h.vga.planes.map((p) => Buffer.from(p)), Buffer.from(h.vga.seq), Buffer.from(h.vga.gc),
    Buffer.from(h.vga.crtc), Buffer.from(h.vga.attr), Buffer.from([h.vga.mode]), Buffer.from(g.env.video.dac)]));
}
const N = Number(nArg);
function compare(k) {
  if (!prefix) return;
  const file = `${prefix}.vga_14741_${k + 1}.bin`;
  if (!fs.existsSync(file)) return;
  const o = fs.readFileSync(file);
  const pix = h.vga.display();
  let n = 0, vp = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
  for (let i = 0; i < 64000; i++) {
    if (pix[i] !== o[i]) {
      n++;
      const x = i % 320, y = (i / 320) | 0;
      if (x < 272 && y < 184) vp++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  let dac = 0;
  for (let i = 0; i < 768; i++) if (g.env.video.dac[i] !== o[64000 + i]) dac++;
  if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_${k + 1}.bin`, Buffer.concat([Buffer.from(pix), Buffer.from(g.env.video.dac)]));
  console.log(`after pass ${k}: ${n} px differ (viewport ${vp})${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}, dac ${dac}`);
}
let N_DONE = 0;
const memFile = process.env.MEM; // the oracle's end state (OUT.emu.bin, live 0x21f000..0x860000) after N passes
for (let p = 0; p < N; p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); N_DONE = p; break; }
  N_DONE = p + 1;
  compare(p + 1);
}

if (memFile) {
  const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
  const NAMES = Object.keys(INGAME_CLASSES);
  const r = classifyIngame(g.m.u8a, new Uint8Array(fs.readFileSync(memFile)), NAMES);
  console.log(JSON.stringify(NAMES.map((k) => r.counts[k])), 'unclassified', r.rest.length, r.rest.slice(0, 40).map((a) => a.toString(16)).join(' '));
}
console.log(`${N_DONE} passes`);
