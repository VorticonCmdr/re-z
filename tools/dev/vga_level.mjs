// EXPLORATORY: the front end route to a level in VGA mode (SVGA Off, Scenes Off, New Game), as the
// oracle's scripted run (tools/oracle/emu_m2.py --vga, vga1.sh in the notes). At the level's first
// loop head the port's VGA state is written in the oracle's --vgadump format and compared
// with an oracle dump:
//   node tools/dev/vga_level.mjs [ORACLE.vgastate_14741_1.bin] [OUT_PORT_STATE.bin]
// Format: 4 planes x 64 KB, seq 8, gc 9, crtc 0x19, attr 0x15, mode byte, DAC 768.
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { hostBoot, runUntil, press, click, menuReady, ticks } = await import(R + '/tests/unit/hostflow.js');
const [oracleFile, outFile] = process.argv.slice(2);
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
click(h, ...at(268, 98)); // SVGA Off
click(h, ...at(268, 115)); // Scenes Off
click(h, ...at(68, 62)); // New Game
runUntil(h, () => h.runner.done);
console.log('level', h.runner.value, 'VGA flag', g.b(0xff352));

export function vgaState(vga, dac) {
  return Buffer.concat([...vga.planes.map((p) => Buffer.from(p)), Buffer.from(vga.seq), Buffer.from(vga.gc),
    Buffer.from(vga.crtc), Buffer.from(vga.attr), Buffer.from([vga.mode]), Buffer.from(dac)]);
}
const mine = vgaState(h.vga, g.env.video.dac);
if (outFile) fs.writeFileSync(outFile, mine);
if (oracleFile) {
  const o = fs.readFileSync(oracleFile);
  const names = ['plane0', 'plane1', 'plane2', 'plane3'];
  for (let p = 0; p < 4; p++) {
    let n = 0, first = -1;
    for (let i = 0; i < 0x10000; i++) if (mine[p * 0x10000 + i] !== o[p * 0x10000 + i]) { n++; if (first < 0) first = i; }
    console.log(names[p], n, 'bytes differ', first >= 0 ? 'first at 0x' + first.toString(16) : '');
  }
  const regs = { seq: [0x40000, 8], gc: [0x40008, 9], crtc: [0x40011, 0x19], attr: [0x4002a, 0x15] };
  for (const [k, [a, l]] of Object.entries(regs)) {
    const m = [...mine.subarray(a, a + l)], oo = [...o.subarray(a, a + l)];
    console.log(k, JSON.stringify(m) === JSON.stringify(oo) ? 'equal' : `port ${m.map((v) => v.toString(16))} oracle ${oo.map((v) => v.toString(16))}`);
  }
  let dd = 0;
  for (let i = 0; i < 768; i++) if (mine[0x4003f + 1 + i] !== o[0x4003f + 1 + i]) dd++;
  console.log('dac bytes differ', dd);
}
