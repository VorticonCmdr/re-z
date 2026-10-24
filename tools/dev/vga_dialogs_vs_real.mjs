// Dev: the in-game dialogs in VGA mode (SVGA Off) against REAL DOSBox frames (tools/dosbox/capture_dialog.py with OPTIONS_SVGA0=1 DUMP0=1: tick0.mem = the first
// loop head, tick100.rgb, dialog_menu / dialog_quit / dialog_pause_a..c .rgb (320x200 RGB) + .dac, quithead.rgb / pausehead.rgb = the displayed frame at the heads the
// quit box / the pause sign started from). The port's VGA level (tests/unit/vgaroute.js) gets the real pass-0 memory, runs the passes itself (4 ticks per pass, as the
// real run) and plays the keys of the real capture: M at pass 100 (Esc after F1 dialog frames), Ctrl+Q at the next pass (Esc after F2 frames), one plain pass, P.
// The real dialogs ran for host time, not for a frame count, so F1 / F2 are searched (F mod 4 fixes the phase of the animated building light) until the port's
// displayed frame at the head after the dialog equals the real head frame.
//   node tools/dev/vga_dialogs_vs_real.mjs DIR F1 F2
import fs from 'node:fs';
import path from 'node:path';
import { vgaLevel } from '../../tests/unit/vgaroute.js';
import { Session } from '../../src/host/session.js';

const dir = process.argv[2];
const rd = (f) => fs.readFileSync(path.join(dir, f));
const real = (n) => ({ rgb: rd(n + '.rgb'), dac: rd(n + '.dac') });
const scale = (v) => Math.round((v * 255) / 63);
// differing pixels / DAC bytes of the port's displayed picture (indices through its DAC) against a real raw frame
function diff(h, g, r) {
  const idx = h.vga.display();
  const dac = g.env.video.dac;
  let n = 0, bad = 0;
  for (let i = 0; i < 64000; i++) {
    const c = idx[i] * 3;
    if (scale(dac[c]) !== r.rgb[i * 3] || scale(dac[c + 1]) !== r.rgb[i * 3 + 1] || scale(dac[c + 2]) !== r.rgb[i * 3 + 2]) n++;
  }
  for (let i = 0; i < 768; i++) if (dac[i] !== r.dac[i]) bad++;
  return [n, bad];
}
async function run(F1, F2) {
  const { h, g } = await vgaLevel(1);
  g.m.set(0x2ce000, new Uint8Array(rd('tick0.mem')));
  const s = new Session(g.m, { env: g.env });
  s.dacFromFadeState();
  s.render();
  const step = () => { s.addTicks(4); const r = s.pass(); s.render(); return r; };
  const res = {};
  let pass = 0; // the pass the next step() runs (head = pass + 1)
  for (; pass < 100; pass++) if (step() !== 'continue') throw new Error('pass ' + pass);
  res.head100 = diff(h, g, real('tick100'));
  // dialog(keysMake, F, releaseKeys, escAt, realName): keys at the head, release at the first dialog frame, Esc at frame F
  const dialog = (name, make, brk, F, shots) => {
    for (const k of make) s.keyEvent(k);
    const frames = [];
    let n = 0, r;
    for (;;) {
      s.addTicks(4);
      r = s.pass();
      s.render();
      if (r !== 'modal') break;
      n++;
      frames.push(shots.map((f) => diff(h, g, real(f))));
      if (n === 1) for (const k of brk) s.keyEvent(k);
      if (F && n === F) s.keyEvent(0x01);
      if (F && n === F + 1) s.keyEvent(0x81);
      if (n > 400) throw new Error(name + ': dialog did not end');
    }
    pass++;
    res[name] = { frames: n, best: Math.min(...frames.map((f) => f[0][0] + (f[1] ? f[1][0] : 0))), firstEqual: frames.findIndex((f) => f.some((d) => d[0] === 0 && d[1] === 0)) + 1 };
  };
  dialog('menu', [0x32], [0xb2], F1, ['dialog_menu']);
  res.head101 = diff(h, g, real('quithead'));
  dialog('quit', [0x1d, 0x10], [0x90, 0x9d], F2, ['dialog_quit']);
  if (step() !== 'continue') throw new Error('plain pass');
  pass++;
  res.head103 = diff(h, g, real('pausehead'));
  // the pause: P, released at the first frame; frames compared with a / b / c, no end (12 frames)
  s.keyEvent(0x19);
  const frames = [];
  for (let n = 1; n <= 12; n++) {
    s.addTicks(4);
    const r = s.pass();
    s.render();
    if (r !== 'modal') throw new Error('the pause sign did not start');
    frames.push(['dialog_pause_a', 'dialog_pause_b', 'dialog_pause_c'].map((f) => diff(h, g, real(f))));
    if (n === 1) s.keyEvent(0x99);
  }
  res.pause = frames.map((f) => f.map((d) => d[0] + (d[1] ? '+dac' + d[1] : '')).join(' / '));
  return res;
}
const F1 = +(process.argv[3] || 39), F2 = +(process.argv[4] || 14);
console.log(JSON.stringify(await run(F1, F2)));
