// The port against REAL DOSBox runs (verify phase; docs/re/NOTES.md "Verify phase", docs/evidence/scenarios/real_*.json):
// the port started from a real loop-head dump with the same driver / key events (4 ticks per pass) and compared with later real dumps:
// the displayed 640x400 frames pixel for pixel (6-bit DAC scaled by DOSBox's round(v * 255 / 63); the SVGA video model, seeded with the
// start frame, as the draw-time frames need) and the memory (0x2ce000..0x860000) outside the classes of tests/unit/levels.js
// INGAME_CLASSES, the Miles driver state 0x144000..0x145000 (the real run has the sound card, the port models it partly) and the
// timer / sound-clock words of ENV (host timing: the real passes start at another tick phase and the sample channels follow the real
// audio clock).
//   real_mix     F-keys, a selection, a radar scroll, a move order, the walk to the enemy (880 stops)
//   real_hover   a grenade squad and the pointer over twelve kinds of target (700 passes), frames with the object names
//   real_win1    tools/dev/strat.mjs win1's script, the first 3000 passes
//   real_endgame the poked win: results screen picture + DAC, level 2's first loop head, the high-score file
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
import { runScript } from './ingame.js';
import { classifyIngame, levelSetupFromCapture } from './levels.js';
import { endgameSession, applyPokes } from './endgame.js';

const CAP = 0x2ce000, LO = 0x21f000, D3 = 0x1fe000;
// static obj3 ranges [start, length]: 70 Hz counters and the words derived from them, the sample channels' clock state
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

function frameDiff(s, real) {
  const fb = s.render();
  const p = s.dac;
  let n = 0;
  for (let i = 0; i < 640 * 400; i++) {
    const c = fb.pixels[i] * 3;
    if (Math.round((p[c] * 255) / 63) !== real[i * 3] || Math.round((p[c + 1] * 255) / 63) !== real[i * 3 + 1] || Math.round((p[c + 2] * 255) / 63) !== real[i * 3 + 2]) n++;
  }
  return n;
}

// bytes of the port's memory differing from the real dump outside the classes, the Miles state and ENV
function memDiff(s, real, env = ENV) {
  const o = new Uint8Array(CAP - LO + real.length);
  o.set(s.g.m.u8a.subarray(LO, CAP), 0);
  o.set(real, CAP - LO);
  const m = new Uint8Array(LO + o.length);
  m.set(s.g.m.u8a.subarray(LO, LO + o.length), LO);
  const r = classifyIngame(m, o);
  const ranges = [[0x144000, 0x1000], ...env].map(([a, n]) => [a + D3, a + D3 + n]);
  return r.rest.filter((a) => !ranges.some(([x, y]) => a >= x && a < y));
}

// an oracle script re-based on a later start pass (L1 = the dump's loop head; tools/dev/shift_script.py)
function shiftScript(text, start) {
  return text.trim().split(';').filter(Boolean).map((e) => {
    const i = e.indexOf(':');
    return [+e.slice(1, i), e.slice(i + 1)];
  }).filter(([k]) => k >= start + 1).map(([k, r]) => `L${k - start}:${r}`).join(';');
}
const scriptFile = (name) => fs.readFileSync(path.join(ROOT, 'docs/evidence/scenarios/level1', `${name}.script`), 'utf8');

const mix = loadCapture('real_mix');
const FK = 'L1:make:0x3b;L2:brk:0xbb;L3:make:0x3b;L4:brk:0xbb;L5:make:0x3d;L6:brk:0xbd;L7:make:0x3f;L8:brk:0xbf;L9:make:0x3c;L10:brk:0xbc;L11:make:0x3e;L12:brk:0xbe';
// events.json of the capture mapped to the passes they were delivered in (tools/dev/events_script.py), L1 = pass 196
const COMBAT = 'L1:mouse:1,0,1168,440;L4:mouse:2,1,1168,440;L5:mouse:4,0,1168,440;L6:mouse:1,0,2348,1256;L6:mouse:2,1,2348,1256;L7:mouse:4,0,2348,1256;L31:mouse:1,0,1056,848;L32:mouse:2,1,1056,848;L33:mouse:4,0,1056,848';

test('F1..F5 from a real dump: the port\'s frame equals the real frame at every loop head 101..114', async () => {
  const s = await sessionFrom(mix.mem101);
  const bad = {};
  runScript(s, FK, 14, { ticks: 4, at: (k, ss) => { bad[k] = frameDiff(ss, mix[`rgb${100 + k}`]); } });
  for (let k = 1; k <= 14; k++) assert.equal(bad[k], 0, `loop head ${k} (real stop ${100 + k}): differing pixels`);
});

test('negative control: without the keys the port\'s frame differs from the real one', async () => {
  const s = await sessionFrom(mix.mem101);
  const bad = {};
  runScript(s, '', 6, { ticks: 4, at: (k, ss) => { bad[k] = frameDiff(ss, mix[`rgb${100 + k}`]); } });
  assert.equal(bad[1], 0);
  assert.ok(bad[6] > 0, 'the selection / panel the keys made is missing');
});

// head (port) : real stop
const HEADS = { 32: 230, 102: 300, 302: 500, 682: 880 };
test('selection, radar scroll, move order and the walk to the enemy: port memory and frames equal the real run (passes 196..877)', async () => {
  const s = await sessionFrom(mix.mem196);
  const out = {};
  runScript(s, COMBAT, 682, {
    ticks: 4,
    at: (k, ss) => {
      if (!HEADS[k]) return;
      out[k] = { rest: memDiff(ss, mix[`mem${HEADS[k]}`]), px: frameDiff(ss, mix[`rgb${HEADS[k]}`]) };
    },
  });
  for (const k of Object.keys(HEADS)) {
    assert.deepEqual(out[k].rest, [], `loop head ${k} (real stop ${HEADS[k]}): differing bytes outside the classes`);
    assert.equal(out[k].px, 0, `loop head ${k}: differing pixels`);
  }
});

test('negative control: a port run without the move order differs from the real memory', async () => {
  const s = await sessionFrom(mix.mem196);
  let rest = null;
  runScript(s, 'L1:mouse:1,0,1168,440;L4:mouse:2,1,1168,440;L5:mouse:4,0,1168,440', 102, { ticks: 4, at: (k, ss) => { if (k === 102) rest = memDiff(ss, mix.mem300); } });
  assert.ok(rest.length > 100, `differing bytes ${rest.length}`);
});

// ---- the grenade squad's pointer shapes over twelve kinds of target (hover.script), frames with the object names (the Jeep label)
test('hover (grenade squad, pointer over twelve kinds of target): port memory (pointer shapes included) and frames equal the real run, passes 149..699', async () => {
  const hov = loadCapture('real_hover');
  const heads = { 58: 206, 115: 263, 172: 320, 229: 377, 286: 434, 343: 491, 400: 548, 457: 605, 514: 662, 551: 699 }; // port head -> real pass
  const s = await sessionFrom(hov.mem149);
  assert.equal(frameDiff(s, hov.rgb149), 0, 'the start frame');
  const out = {};
  runScript(s, shiftScript(scriptFile('hover'), 149), 551, {
    ticks: 4,
    at: (k, ss) => { if (heads[k]) out[k] = { rest: memDiff(ss, hov[`mem${heads[k]}`]), px: frameDiff(ss, hov[`rgb${heads[k]}`]) }; },
  });
  for (const k of Object.keys(heads)) {
    assert.deepEqual(out[k].rest, [], `loop head ${k} (real pass ${heads[k]}): differing bytes`);
    assert.equal(out[k].px, 0, `loop head ${k}: differing pixels (434 and 491 show the label Jeep)`);
  }
});

// ---- the win1 script in real DOSBox: equal to the port for the first 3000 passes (the real game does not win later, see NOTES)
test('win1 script from the real first loop head: port memory equals the real run at passes 500, 1000, 2000, 3000', async () => {
  const w = loadCapture('real_win1');
  const s = await sessionFrom(w.mem0);
  const out = {};
  const heads = { 501: 500, 1001: 1000, 2001: 2000, 3001: 3000 };
  runScript(s, scriptFile('win1'), 3001, { ticks: 4, at: (k, ss) => { if (heads[k]) out[k] = memDiff(ss, w[`mem${heads[k]}`]); } });
  for (const k of Object.keys(heads)) assert.deepEqual(out[k], [], `pass ${heads[k]}: differing bytes outside the classes`);
});

// ---- the poked win: the fort sequence, the results screen, level 2
test('poked win (unit 0 on fort 2\'s cell): the results screen picture and DAC, the high-score file and level 2\'s first loop head equal the real run', async () => {
  const e = loadCapture('real_endgame');
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  c.mem.set(CAP, e.head0);
  const s = await endgameSession(c, { strict: true });
  s.g.env.video.vga = new Vga(); // the results screen is drawn through the VGA model
  applyPokes(s.g, '162e80=1f0:2,162e82=c0:2');
  let passes = 0;
  for (; passes < 400; passes++) {
    s.addTicks(4);
    if (s.pass() === 'levelend') break;
  }
  assert.equal(passes + 1, 169, 'the real loop was left after 168 passes (the port\'s level end is the 169th pass)');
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
            for (let j = 0; j < 3; j++) if (Math.round((fb.palette6[cc + j] * 255) / 63) !== e.end150[o + j]) n++;
          }
        }
        shown = n;
      }
      if (polls === 2) s.mouse.push({ key: 0x1c }, { key: 0x9c });
    }
  }
  assert.equal(shown, 0, 'results screen: differing colour components of the 320x200 picture');
  assert.equal(level, 2);
  assert.deepEqual(memDiff(s, e.next), [], 'level 2\'s first loop head: differing bytes');
  // HISC.DAT (0x14008b..0x1401f3): the score of level 1 and the rank; the time word depends on how long the results screen stayed up (the level clock runs)
  const portH = Buffer.from(s.g.m.u8a.subarray(0x14008b + D3, 0x1401f3 + D3));
  const same = [];
  for (let i = 0; i < portH.length; i++) if (portH[i] !== e.hisc[i]) same.push(i);
  assert.deepEqual(same, [0x7e], 'the only byte that differs is the time word\'s high part (the real run waited about 10 s at the results screen)');
  assert.equal(e.hisc[4] | (e.hisc[5] << 8), 65110, 'the score of the poked win');
});

// ---- the poked defeat: the mission report picture, R (retry), level 1 again
test('poked defeat (unit 10 of team 1 on fort 1\'s cell): the mission report picture and level 1\'s first loop head after R equal the real run', async () => {
  const e = loadCapture('real_lose');
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  c.mem.set(CAP, e.head0);
  const s = await endgameSession(c, { strict: true });
  s.g.env.video.vga = new Vga();
  applyPokes(s.g, '1635b0=1f0:2,1635b2=450:2,1634fd=0');
  let passes = 0;
  for (; passes < 400; passes++) {
    s.addTicks(4);
    if (s.pass() === 'levelend') break;
  }
  assert.equal(passes + 1, 169);
  const it = s.levelEndFrames();
  let swaps = 0, shown = -1, level = null;
  for (;;) {
    const r = it.next();
    if (r.done) { level = r.value; break; }
    if (r.value === 'reportSwap' && ++swaps === 2) {
      const fb = presentVga(s.fb, s.g.env.video.vga, s.g.env.video.dac || s.dac);
      let n = 0;
      for (let y = 0; y < 200; y++) {
        for (let x = 0; x < 320; x++) {
          const cc = fb.pixels[(y * 2) * 640 + x * 2] * 3, o = (y * 320 + x) * 3;
          for (let j = 0; j < 3; j++) if (Math.round((fb.palette6[cc + j] * 255) / 63) !== e.end150[o + j]) n++;
        }
      }
      shown = n;
      s.mouse.push({ key: 0x13 }, { key: 0x93 });
    }
  }
  assert.equal(shown, 0, 'mission report: differing colour components of the 320x200 picture');
  assert.equal(level, 1);
  assert.deepEqual(memDiff(s, e.next), [], 'level 1\'s first loop head after the retry: differing bytes');
});
