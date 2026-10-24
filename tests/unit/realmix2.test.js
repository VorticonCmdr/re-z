// The port against REAL DOSBox runs, second verify pass (docs/re/NOTES.md "Verify phase 2", docs/evidence/scenarios/real_win2.json, real_dialogs.json,
// real_vgadialogs.json): the real game wins level 1 with the port's scripted win at the same pass; the in-game dialogs (SVGA and VGA) equal the real frames pixel for
// pixel when the port starts them from the head the real dialog started from.
//   real_win2        win1.script: port memory equal to the real run at passes 500 .. 4300, the end sequence from the real pass-4300 dump (level end after 14 passes,
//                    results screen picture + DAC, level 2's first loop head, HISC.DAT with the real results-screen wait fed as ticks)
//   real_dialogs     menu (M, pass 100), quit box (Ctrl+Q, pass 101), pause sign (P, pass 102) in SVGA, each from its own head dump
//   real_vgadialogs  the same in VGA mode, the port running the passes itself from the real pass-0 dump
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../../src/game/level.js';
import { loadCapture } from './captures.js';
import { gameFile, ROOT } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';
import { Vga } from '../../src/game/vga.js';
import { presentVga } from '../../src/host/frontend.js';
import { timerTick } from '../../src/game/timer.js';
import { runScript, parseScript } from './ingame.js';
import { classifyIngame, levelSetupFromCapture } from './levels.js';
import { endgameSession } from './endgame.js';
import { vgaLevel } from './vgaroute.js';

const CAP = 0x2ce000, LO = 0x21f000, D3 = 0x1fe000;
// static obj3 ranges [start, length]: 70 Hz counters and the words derived from them, the sample channels' clock state (as realmix.test.js)
const ENV = [[0xf3f13, 2], [0xff345, 1], [0x10cbfa, 0x10], [0x10d4c6, 2], [0x115667, 1], [0x129d98, 0x40], [0x129df4, 2], [0x11de8a, 1], [0x11d730, 0x10],
  [0x1d5a28, 8], [0x1f242c, 8], [0x1e0f60, 0x60], [0x13c96e, 1], [0xfe96a, 4], [0x1d59e8, 0x10], [0x140108, 2]];

async function sessionFrom(mem3, svga = 'seed') {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(CAP, mem3);
  const fsys = await nodeSyncFS();
  const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  const s = new Session(mem, { env, fs: fsys, svga });
  s.dacFromFadeState();
  return s;
}

// [0x136354]: the original stores the sprite blitter's ESI there when a production completes in a building drawn this pass (the port: the type record;
// only 3 bytes of it differ, at pass 3000 of this script, the real value is 0x3308a8: docs/re/NOTES.md "Port inaccuracy [approx]", class scratchEsi)
const SCRATCH_ESI = [0x136354, 4];
// [0x133049]: the idle-chatter countdown of monitor_speech; it runs while the speech countdown [0x10cc02] (ticks, FUN_00036b19) is 0. The port applies a pass's
// ticks at swap_wait (the original takes them asynchronously), so at the pass the speech countdown reaches 0 (here between 4250 and 4300: 56 -> 0) the port can
// be one decrement off: [0x133049] 9 (port) / 8 (real) at pass 4300. Environment timing, not game logic: the dump of 4313 started from the real 4300 is equal.
const CHATTER = [0x133049, 1];
function memDiff(s, real, extra = []) {
  const o = new Uint8Array(CAP - LO + real.length);
  o.set(s.g.m.u8a.subarray(LO, CAP), 0);
  o.set(real, CAP - LO);
  const m = new Uint8Array(LO + o.length);
  m.set(s.g.m.u8a.subarray(LO, LO + o.length), LO);
  const r = classifyIngame(m, o);
  const ranges = [[0x144000, 0x1000], SCRATCH_ESI, ...extra, ...ENV].map(([a, n]) => [a + D3, a + D3 + n]);
  return r.rest.filter((a) => !ranges.some(([x, y]) => a >= x && a < y));
}

function shiftScript(text, start) {
  return text.trim().split(';').filter(Boolean).map((e) => {
    const i = e.indexOf(':');
    return [+e.slice(1, i), e.slice(i + 1)];
  }).filter(([k]) => k >= start + 1).map(([k, r]) => `L${k - start}:${r}`).join(';');
}
const win1 = fs.readFileSync(path.join(ROOT, 'docs/evidence/scenarios/level1/win1.script'), 'utf8');

// ---- the scripted win, real
test('win1 script from the real first loop head: port memory equals the real run at passes 500 .. 4300 (the real and the port\'s game are the same game)', async () => {
  const w = loadCapture('real_win2');
  const s = await sessionFrom(w.mem0, 'empty'); // memory only: the loop-head renderer has no pixel effects (a frame of the pass-3000 fort fire would stop it)
  const heads = { 501: 500, 1001: 1000, 2001: 2000, 3001: 3000, 4001: 4000, 4101: 4100, 4145: 4144, 4201: 4200, 4251: 4250, 4301: 4300 };
  const out = {};
  runScript(s, win1, 4301, { ticks: 4, at: (k, ss) => { if (heads[k]) out[k] = memDiff(ss, w[`mem${heads[k]}`], k === 4301 ? [CHATTER] : []); } });
  for (const k of Object.keys(heads)) assert.deepEqual(out[k], [], `pass ${heads[k]}: differing bytes outside the classes`);
  assert.equal(w.manifest.win_pass, 4313, 'the real loop was left after pass 4313');
});

test('the win: from the real pass-4300 dump the level ends after 14 passes (pass 4313 as in the real run), the results screen, level 2\'s first head and HISC.DAT equal the real run', async () => {
  const w = loadCapture('real_win2');
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  c.mem.set(CAP, w.mem4300);
  const s = await endgameSession(c, { strict: true });
  s.g.env.video.vga = new Vga();
  const byK = new Map();
  for (const e of parseScript(shiftScript(win1, 4300))) { if (!byK.has(e.k)) byK.set(e.k, []); byK.get(e.k).push(e); }
  let passes = 0;
  for (; passes < 100; passes++) {
    for (const ev of byK.get(passes + 1) || []) {
      const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
      s.mouse.push({ mouse: { ax, bx, cx, dx } });
    }
    s.addTicks(4);
    if (passes === 13) assert.deepEqual(memDiff(s, w.mem4313), [], 'the real head of pass 4313: differing bytes');
    if (s.pass() === 'levelend') break;
  }
  assert.equal(passes + 1, 14, 'the real loop was left after pass 4313 (4300 + 13)');
  const it = s.levelEndFrames();
  let polls = 0, shown = -1, level = null;
  for (;;) {
    const r = it.next();
    if (r.done) { level = r.value; break; }
    if (r.value === 'poll') {
      polls++;
      if (polls === 1) {
        const fb = presentVga(s.fb, s.g.env.video.vga, s.g.env.video.dac || s.dac);
        let n = 0;
        for (let y = 0; y < 200; y++) {
          for (let x = 0; x < 320; x++) {
            const cc = fb.pixels[(y * 2) * 640 + x * 2] * 3, o = (y * 320 + x) * 3;
            for (let j = 0; j < 3; j++) if (Math.round((fb.palette6[cc + j] * 255) / 63) !== w.end150[o + j]) n++;
          }
        }
        shown = n;
      }
      if (polls === 2) {
        // the real results screen stayed up for about 11 s (770 ticks of the 70 Hz callback: the level clock 0:03:57 -> 0:04:08 in HISC.DAT); the port's host ticks are an input
        for (let i = 0; i < 770; i++) timerTick(s.g);
        s.mouse.push({ key: 0x1c }, { key: 0x9c });
      }
    }
  }
  assert.equal(shown, 0, 'results screen: differing colour components of the 320x200 picture (YOU WON 0:03:57, score 007612, WARLORD)');
  assert.equal(level, 2);
  assert.deepEqual(memDiff(s, w.next), [], 'level 2\'s first loop head: differing bytes');
  const portH = Buffer.from(s.g.m.u8a.subarray(0x14008b + D3, 0x1401f3 + D3));
  assert.ok(portH.equals(Buffer.from(w.hisc)), 'HISC.DAT as the game wrote it');
  assert.equal(w.hisc[0x7c] | (w.hisc[0x7d] << 8), 4, 'minutes');
  assert.equal(w.hisc[0x7e] | (w.hisc[0x7f] << 8), 8, 'seconds');
});

test('negative control: without the real results-screen wait the high-score time word differs (3:57 instead of 4:08)', async () => {
  const w = loadCapture('real_win2');
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  c.mem.set(CAP, w.mem4300);
  const s = await endgameSession(c, { strict: true });
  s.g.env.video.vga = new Vga();
  const byK = new Map();
  for (const e of parseScript(shiftScript(win1, 4300))) { if (!byK.has(e.k)) byK.set(e.k, []); byK.get(e.k).push(e); }
  for (let passes = 0; passes < 100; passes++) {
    for (const ev of byK.get(passes + 1) || []) {
      const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
      s.mouse.push({ mouse: { ax, bx, cx, dx } });
    }
    s.addTicks(4);
    if (s.pass() === 'levelend') break;
  }
  const it = s.levelEndFrames();
  let polls = 0;
  for (;;) {
    const r = it.next();
    if (r.done) break;
    if (r.value === 'poll' && ++polls === 2) s.mouse.push({ key: 0x1c }, { key: 0x9c });
  }
  const portH = Buffer.from(s.g.m.u8a.subarray(0x14008b + D3, 0x1401f3 + D3));
  assert.equal(portH[0x7c], 3);
  assert.equal(portH[0x7e], 57);
});

// ---- SVGA dialogs
function frameDiff(s, rgb) {
  const fb = s.render();
  let n = 0;
  for (let i = 0; i < 640 * 400; i++) {
    const c = fb.pixels[i] * 3;
    for (let j = 0; j < 3; j++) if (Math.round((s.dac[c + j] * 255) / 63) !== rgb[i * 3 + j]) { n++; break; }
  }
  return n;
}
async function dialogFrames(mem3, script, shots, count = 12) {
  const s = await sessionFrom(mem3);
  const out = [];
  runScript(s, script, 4, { ticks: 4, maxFrames: count, frame: (n, ss) => out.push(shots.map((r) => frameDiff(ss, r))) });
  return out;
}

test('SVGA dialogs from the real heads: the menu (M, pass 100), the quit box (Ctrl+Q, pass 101) and both pause-sign animation frames (P, pass 102) equal the real frames', async () => {
  const d = loadCapture('real_dialogs');
  const menu = await dialogFrames(d.tick100, 'L1:make:0x32;F2:brk:0xb2', [d.dialog_menu]);
  assert.ok(menu.slice(1).every((f) => f[0] === 0), `menu frames 2..12: ${JSON.stringify(menu)}`);
  const quit = await dialogFrames(d.quithead, 'L1:make:0x1d;L1:make:0x10;F2:brk:0x90;F2:brk:0x9d', [d.dialog_quit]);
  assert.ok(quit.slice(2).every((f) => f[0] === 0), `quit box frames 3..12: ${JSON.stringify(quit)}`);
  const pause = await dialogFrames(d.pausehead, 'L1:make:0x19;F1:brk:0x99', [d.dialog_pause_a, d.dialog_pause_b, d.dialog_pause_c]);
  // frames 2..4 and 9..12 are the first animation phase (= a and c), frames 5..8 the second (= b)
  for (const n of [2, 3, 4, 9, 10, 11, 12]) assert.deepEqual([pause[n - 1][0], pause[n - 1][2]], [0, 0], `pause frame ${n}`);
  for (const n of [5, 6, 7, 8]) assert.equal(pause[n - 1][1], 0, `pause frame ${n}`);
  assert.ok(pause[1][1] > 0, 'negative control: the two animation phases differ');
});

test('negative control: the pause sign started at pass 100 (not at the head the real pause started from) differs at the animated building light', async () => {
  const d = loadCapture('real_dialogs');
  const pause = await dialogFrames(d.tick100, 'L1:make:0x19;F1:brk:0x99', [d.dialog_pause_a]);
  // (the first pass's capture had 66 differing pixels at the building light at x 500..507, y 14..22; the light blinks every 4 passes)
  assert.ok(pause[1][0] > 0, 'the frame differs from the real pause sign started at pass 102');
});

// ---- VGA dialogs
test('VGA dialogs (SVGA Off): the port from the real pass-0 dump shows the real frames and DAC at the heads (100, 101, 103) and in the menu, the quit box and the pause sign', async () => {
  const d = loadCapture('real_vgadialogs');
  const scale = (v) => Math.round((v * 255) / 63);
  const { h, g } = await vgaLevel(1);
  g.m.set(CAP, d.tick0);
  const s = new Session(g.m, { env: g.env });
  s.dacFromFadeState();
  s.render();
  const diff = (rgb, dacFile) => {
    const idx = h.vga.display();
    const dac = g.env.video.dac;
    let n = 0, bad = 0;
    for (let i = 0; i < 64000; i++) {
      const c = idx[i] * 3;
      if (scale(dac[c]) !== rgb[i * 3] || scale(dac[c + 1]) !== rgb[i * 3 + 1] || scale(dac[c + 2]) !== rgb[i * 3 + 2]) n++;
    }
    if (dacFile) for (let i = 0; i < 768; i++) if (dac[i] !== dacFile[i]) bad++;
    return n + bad;
  };
  const step = () => { s.addTicks(4); const r = s.pass(); s.render(); return r; };
  for (let p = 0; p < 100; p++) assert.equal(step(), 'continue');
  assert.equal(diff(d.tick100rgb, d.tick100dac), 0, 'head of pass 100');
  const dialog = (make, brk, F, shotRgb, shotDac) => {
    for (const k of make) s.keyEvent(k);
    let n = 0, equal = 0, r;
    for (;;) {
      s.addTicks(4);
      r = s.pass();
      s.render();
      if (r !== 'modal') break;
      n++;
      if (n >= 3 && diff(shotRgb, shotDac) === 0) equal++;
      if (n === 1) for (const k of brk) s.keyEvent(k);
      if (n === F) s.keyEvent(0x01);
      if (n === F + 1) s.keyEvent(0x81);
      assert.ok(n < 400, 'the dialog did not end');
    }
    return { n, equal };
  };
  // the real dialogs ran for host time: the Esc comes after the frame count that puts the 70 Hz phase where the real head is (F mod 4)
  const m = dialog([0x32], [0xb2], 39, d.dialog_menu, d.dialog_menudac || d.dialog_menu_dac);
  assert.ok(m.equal >= 30, `menu frames equal to the real one: ${m.equal} of ${m.n}`);
  assert.equal(diff(d.quithead, d.quitheaddac), 0, 'head of pass 101 after the menu');
  const q = dialog([0x1d, 0x10], [0x90, 0x9d], 14, d.dialog_quit, d.dialog_quitdac);
  assert.ok(q.equal >= 10, `quit box frames equal to the real one: ${q.equal} of ${q.n}`);
  assert.equal(step(), 'continue');
  assert.equal(diff(d.pausehead, d.pauseheaddac), 0, 'head of pass 103 after the quit box');
  s.keyEvent(0x19);
  const eq = { a: [], b: [] };
  for (let n = 1; n <= 12; n++) {
    s.addTicks(4);
    assert.equal(s.pass(), 'modal');
    s.render();
    eq.a.push(diff(d.dialog_pause_a, d.dialog_pause_adac));
    eq.b.push(diff(d.dialog_pause_b, d.dialog_pause_bdac));
    if (n === 1) s.keyEvent(0x99);
  }
  for (const n of [2, 3, 4, 9, 10, 11, 12]) assert.equal(eq.a[n - 1], 0, `pause frame ${n} (first phase)`);
  for (const n of [5, 6, 7, 8]) assert.equal(eq.b[n - 1], 0, `pause frame ${n} (second phase)`);
  assert.ok(eq.a[4] > 0, 'negative control: the second phase is not the first');
});
