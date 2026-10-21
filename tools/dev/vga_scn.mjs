// EXPLORATORY: a VGA-mode level with mouse events (route of vga_run.mjs, level LEVEL): the events
// 'k:ax,bx,x,y' (before pass k - 1, i.e. at the k-th loop head; x, y screen pixels of the 320x200
// picture, driver units = pixel * 8) given in SCN, e.g.
//   SCN='5:1,0,40,100;6:2,1,40,100;7:4,0,40,100' node tools/dev/vga_scn.mjs PASSES [ORACLE_PREFIX]
// prints unit 0's screen position first (the click target). Oracle: emu_m2.py --script
// '@14741#k:mouse:ax,bx,cx,dx' (vgai.sh in the notes).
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
if (process.env.LEVEL) g.setb(0x10cdd5, Number(process.env.LEVEL));
click(h, ...at(68, 62));
runUntil(h, () => h.runner.done);
const s = new Session(g.m, { env: g.env });
const u0 = 0x162e54 + 0x1fe000 - 0x1fe000; // unit 0 (static address)
const S_ = (a) => a + (a >= 0xd0000 ? 0x1fe000 : 0x20f000);
console.log(`unit 0 at map ${g.m.u16(S_(0x162e54) + 0x2c)},${g.m.u16(S_(0x162e54) + 0x2e)} scroll ${g.w(0xf3f60)},${g.w(0xf3f64)}`);
const ev = (process.env.SCN || '').split(';').filter(Boolean).map((e) => { const [k, rest] = e.split(':'); const [ax, bx, x, y] = rest.split(',').map(Number); return { k: +k, ax, bx, cx: x * 8, dx: y * 8 }; });
for (const kv of (process.env.POKE || '').split(',').filter(Boolean)) { const [a, v] = kv.split('='); g.setb(parseInt(a, 16), parseInt(v, 16)); } // POKE='11d636=1,...' static addresses, bytes
const N = Number(nArg);
let last = 0;
for (let p = 0; p < N; p++) {
  for (const e of ev) if (e.k === p + 1) s.mouse.push({ mouse: { ax: e.ax, bx: e.bx, cx: e.cx, dx: e.dx } });
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`pass ${p}: ${e.message}`); break; }
  last = p + 1;
  if (prefix) {
    const file = `${prefix}.vga_14741_${p + 2}.bin`;
    if (fs.existsSync(file)) {
      const o = fs.readFileSync(file);
      const pix = h.vga.display();
      let n = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
      for (let i = 0; i < 64000; i++) if (pix[i] !== o[i]) { n++; const x = i % 320, y = (i / 320) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (process.env.OUT) fs.writeFileSync(`${process.env.OUT}.port_${p + 2}.bin`, Buffer.concat([Buffer.from(pix), Buffer.from(g.env.video.dac)]));
      if (n || process.env.ALL) console.log(`after pass ${p + 1}: ${n} px differ${n ? ` bbox ${x0},${y0}..${x1},${y1}` : ''}`);
    }
  }
}
console.log(`${last} passes; selected ${g.w(0xf3ce1)}, cursor ${g.w(0xf3cdb)},${g.w(0xf3cdd)}, scroll ${g.w(0xf3f60)},${g.w(0xf3f64)}, radar hold [0xd6876] ${g.b(0xd6876)}`);
if (process.env.DUMP) fs.writeFileSync(`${process.env.DUMP}.mem`, g.m.u8a.subarray(0x21f000, 0x860000));
if (process.env.MEM) {
  const { classifyIngame, INGAME_CLASSES } = await import(R + '/tests/unit/levels.js');
  const NAMES = Object.keys(INGAME_CLASSES);
  const r = classifyIngame(g.m.u8a, new Uint8Array(fs.readFileSync(process.env.MEM)), NAMES);
  console.log(JSON.stringify(NAMES.map((k) => r.counts[k])), 'unclassified', r.rest.length, r.rest.slice(0, 60).map((a) => a.toString(16)).join(' '));
}
