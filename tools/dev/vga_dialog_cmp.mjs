// EXPLORATORY: a dialog (menu, pause, quit box ...) in VGA mode against the oracle's VGA pictures. The port starts at the
// level's VGA start state (tests/unit/vgaroute.js), runs the script (tests/unit/ingame.js syntax: L<k> loop-head events,
// F<n> events before the n-th dialog frame) and each loop head k / dialog frame n is compared with the oracle's pictures
// (OUT.vga_14741_<k>.bin at the main-loop heads, OUT.vga_<WAIT>_<m>.bin at the m-th execution of the dialog's frame-wait
// call): a dialog frame n shows what the oracle shows at the next wait (m = n + 1).
//   node tools/dev/vga_dialog_cmp.mjs LEVEL 'SCRIPT' UNTIL ORACLEPREFIX WAITADDR [MAXFRAMES]
import fs from 'node:fs';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { vgaLevel, vgaSnapshot } = await import(R + '/tests/unit/vgaroute.js');
const { runScript } = await import(R + '/tests/unit/ingame.js');
const [lv, script, until, prefix, wait, maxFrames = '60'] = process.argv.slice(2);
const { h, g, s } = await vgaLevel(Number(lv));
const cmp = (snap, file) => {
  if (!fs.existsSync(file)) return null;
  const o = fs.readFileSync(file);
  let n = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
  for (let i = 0; i < 64000; i++) if (snap[i] !== o[i]) { n++; const x = i % 320, y = (i / 320) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  let dac = 0;
  for (let i = 64000; i < 64768; i++) if (snap[i] !== o[i]) dac++;
  return `${n} px${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}, ${dac} DAC`;
};
const r = runScript(s, script, Number(until), {
  at: (k) => { const snap = vgaSnapshot(h, g); const c = cmp(snap, `${prefix}.vga_14741_${k}.bin`); if (c !== null) console.log(`loop head ${k}: ${c}`); if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_L${k}.bin`, snap); },
  frame: (n) => {
    const snap = vgaSnapshot(h, g);
    const a = cmp(snap, `${prefix}.vga_${wait}_${n + 1}.bin`), b = cmp(snap, `${prefix}.vga_${wait}_${n}.bin`);
    console.log(`dialog frame ${n}: vs wait ${n + 1}: ${a}; vs wait ${n}: ${b}`);
    if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_F${n}.bin`, snap);
  },
  maxFrames: Number(maxFrames), ticks: Number(process.env.TICKS || 4),
});
console.log(JSON.stringify(r), 'dialog', g.dialog);
