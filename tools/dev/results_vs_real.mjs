// Dev: the port's level end from a REAL DOSBox first-head dump (tools/dosbox/capture_endgame.py head0.mem) with the same poke:
// the loop heads until 'levelend', then the results screen's frames (the picture at the first key poll) against the real
// screen (end_<n>.rgb 320x200 RGB + end_<n>.dac 6-bit), and Enter, the next level's first loop head against next.mem.
//   node tools/dev/results_vs_real.mjs DIR POKES
import fs from 'node:fs';
import path from 'node:path';
import '../../src/game/level.js';
import { endgameSession, applyPokes } from '../../tests/unit/endgame.js';
import { classifyIngame, levelSetupFromCapture } from '../../tests/unit/levels.js';
import { parseScript } from '../../tests/unit/ingame.js';
import { timerTick } from '../../src/game/timer.js';
import { Vga } from '../../src/game/vga.js';
import { presentVga } from '../../src/host/frontend.js';

const [dir, pokes] = process.argv.slice(2);
const CAP = 0x2ce000, LO = 0x21f000;
const { c, error } = await levelSetupFromCapture(1); // the environment (fs, audio, video model); the memory is replaced by the real dump
if (error) throw error;
c.mem.set(CAP, new Uint8Array(fs.readFileSync(path.join(dir, process.env.HEAD || 'head0.mem'))));
const s = await endgameSession(c, { strict: true });
s.g.env.video.vga = new Vga(); // the results screen is drawn through the VGA model
if (pokes && pokes !== '-') applyPokes(s.g, pokes);
// SCRIPT=file: a level-1 script in the oracle's syntax (driver events at loop heads, L1 = the dump's head) instead of / besides the pokes
const byK = new Map();
if (process.env.SCRIPT) for (const e of parseScript(fs.readFileSync(process.env.SCRIPT, 'utf8').trim())) { if (!byK.has(e.k)) byK.set(e.k, []); byK.get(e.k).push(e); }
let passes = 0;
for (; passes < +(process.env.MAXP || 400); passes++) {
  for (const ev of byK.get(passes + 1) || []) { const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0)); s.mouse.push({ mouse: { ax, bx, cx, dx } }); }
  s.addTicks(4);
  if (s.pass() === 'levelend') break;
}
console.log('level end after', passes + 1, 'passes');
const real = fs.readFileSync(path.join(dir, process.env.END || 'end_300') + '.rgb');
const realDac = fs.readFileSync(path.join(dir, process.env.END || 'end_300') + '.dac');
const it = s.levelEndFrames();
// MODE=lose: the next head is level 1 again
let polls = 0, swaps = 0;
const cmp = () => {
  const fb = presentVga(s.fb, s.g.env.video.vga, s.g.env.video.dac || s.dac);
  let n = 0;
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 320; x++) {
      const c = fb.pixels[(y * 2) * 640 + x * 2] * 3;
      const o = (y * 320 + x) * 3;
      if (Math.round((fb.palette6[c] * 255) / 63) !== real[o] || Math.round((fb.palette6[c + 1] * 255) / 63) !== real[o + 1] || Math.round((fb.palette6[c + 2] * 255) / 63) !== real[o + 2]) n++;
    }
  }
  return n;
};
let n = 0;
for (;;) {
  const r = it.next();
  if (r.done) { console.log('next level', r.value); break; }
  n++;
  if (r.value === 'reportSwap') { // the defeat's mission report (MODE=lose): compare at its swaps, R (retry) at the 2nd
    swaps++;
    if (swaps <= 2) { const d = cmp(); console.log(`mission report swap ${swaps}: differing pixels (320x200) ${d}`); }
    if (swaps === 2) s.mouse.push({ key: 0x13 }, { key: 0x93 });
  }
  if (r.value === 'poll') {
    polls++;
    if (polls === 1 || polls === 2) { const d = cmp(); console.log(`results screen poll ${polls}: differing pixels (320x200) ${d}`); }
    if (polls === 2) { if (process.env.ENDTICKS) for (let i = 0; i < +process.env.ENDTICKS; i++) timerTick(s.g); s.mouse.push({ key: 0x1c }, { key: 0x9c }); } // ENDTICKS: host ticks the real results screen ran before Enter (the level clock keeps counting)
  }
}
const nextReal = new Uint8Array(fs.readFileSync(path.join(dir, 'next.mem')));
const o = new Uint8Array(CAP - LO + nextReal.length);
o.set(s.g.m.u8a.subarray(LO, CAP), 0);
o.set(nextReal, CAP - LO);
const m = new Uint8Array(LO + o.length);
m.set(s.g.m.u8a.subarray(LO, LO + o.length), LO);
const rr = classifyIngame(m, o);
const rest = rr.rest.filter((a) => !(a >= 0x144000 + 0x1fe000 && a < 0x145000 + 0x1fe000));
const runs = [];
for (const x of rest) { const l = runs[runs.length - 1]; if (l && x - l[1] <= 8) l[1] = x; else runs.push([x, x]); }
console.log('next level head vs real: unclassified', rr.rest.length, 'outside Miles', rest.length);
for (const [a, b] of runs.slice(0, 20)) console.log('  ', (a - 0x1fe000).toString(16), '+' + (b - a + 1), 'port', Buffer.from(m.subarray(a, a + 4)).toString('hex'), 'real', Buffer.from(o.subarray(a - LO, a - LO + 4)).toString('hex'));
// the high-score file the game wrote (HISC.DAT, 360 bytes = 0x14008b..0x1401f3): the port's memory image of it
const hiscPath = path.join(dir, 'HISC.DAT');
if (fs.existsSync(hiscPath)) {
  const realH = fs.readFileSync(hiscPath);
  const portH = Buffer.from(s.g.m.u8a.subarray(0x14008b + 0x1fe000, 0x1401f3 + 0x1fe000));
  console.log('HISC.DAT: real', realH.length, 'bytes, port image', portH.length, portH.equals(realH) ? 'EQUAL' : 'DIFFERENT');
  const orig = fs.readFileSync(new URL('../../game/Z/HISCORE/HISC.DAT', import.meta.url));
  for (let i = 0; i < realH.length; i++) if (realH[i] !== portH[i] || realH[i] !== orig[i]) console.log(`  HISC.DAT +0x${i.toString(16)} original ${orig[i]} real ${realH[i]} port ${portH[i]}`);
}
