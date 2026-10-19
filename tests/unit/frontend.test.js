// The front end on the screen: the ported boot with the VGA hardware model (src/game/vga.js)
// draws the menus into modelled video memory; the picture is compared with the DOSBox
// screenshot local/captures/menu.png (the first menu, no input: the pointer at the mouse set-up's
// default position 0x98,0x5c), pixel for pixel through DOSBox's DAC expansion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { bootFrames, toMenuPass, screenRgb } from './frontend-run.js';
import { readPng } from './png.js';
import { DATA_ROOT, gameFile } from './fixtures.js';
import { nodeSyncFS } from './nodefs.js';
import { bootToLevel, bootEnvironment, mainToLevelCall } from '../../src/game/bootlevel.js';
import { BOOT_DOS } from '../../src/game/boot.js';
import { S } from '../../src/game/memory.js';
import { Vga } from '../../src/game/vga.js';
import { loadCall } from './calls.js';
import { mouseEvent } from '../../src/game/input.js';

const menuPng = () => readPng(path.join(DATA_ROOT, 'local/captures/menu.png'));
function diffRgb(a, b) {
  let n = 0;
  const box = [1e9, 1e9, -1, -1];
  for (let i = 0; i < 64000; i++) {
    if (a[i * 3] !== b[i * 3] || a[i * 3 + 1] !== b[i * 3 + 1] || a[i * 3 + 2] !== b[i * 3 + 2]) {
      n++;
      const x = i % 320, y = (i / 320) | 0;
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
  }
  return { n, box };
}

test('main menu on the screen equals the DOSBox screenshot menu.png (all 64000 pixels)', async () => {
  const cap = menuPng();
  assert.equal(cap.width, 320);
  const run = await bootFrames();
  toMenuPass(run, 40);
  const d = diffRgb(screenRgb(run), cap.rgb);
  assert.equal(d.n, 0, `${d.n} pixels differ, bbox ${d.box}`);
  // mode X: the display page is one of the two pages of FUN_0008226a, 82 bytes per row
  const start = (run.vga.crtc[0xc] << 8) | run.vga.crtc[0xd];
  assert.ok(start === 0x10 || start === 0x4020, `display start 0x${start.toString(16)}`);
  assert.equal(run.vga.crtc[0x13], 0x29);
});

test('negative controls: the fading menu, a moved pointer and a pressed button are seen', async () => {
  const cap = menuPng();
  const fading = await bootFrames();
  toMenuPass(fading, 2); // the fade-in (FUN_0008259c, 15 steps) is still running
  assert.ok(diffRgb(screenRgb(fading), cap.rgb).n > 30000);

  const moved = await bootFrames();
  toMenuPass(moved, 39);
  // one INT 33h move event to menu (200, 30): only the pointer and the background it uncovers
  mouseEvent(moved.g, { ax: 1, bx: 0, cx: 200 * 8, dx: 30 * 8 });
  toMenuPass(moved, 3);
  const dm = diffRgb(screenRgb(moved), cap.rgb);
  assert.ok(dm.n > 0 && dm.n < 2 * 16 * 16, `${dm.n} pixels`);
  assert.ok(dm.box[0] >= 0x98 - 1 && dm.box[2] <= 200 + 16 && dm.box[1] >= 30 && dm.box[3] <= 0x5c + 16, `bbox ${dm.box}`);

  const hover = await bootFrames();
  toMenuPass(hover, 39);
  mouseEvent(hover.g, { ax: 1, bx: 0, cx: 60 * 8, dx: 62 * 8 }); // over New Game: its lamp lights
  toMenuPass(hover, 3);
  const dh = diffRgb(screenRgb(hover), cap.rgb);
  assert.ok(dh.box[0] <= 0x10 + 4, `the button lamp at x 0x10 is drawn (bbox ${dh.box})`);
});

test('the VGA model changes no game memory except the register bytes, which equal the boot capture', async () => {
  const fs = await nodeSyncFS();
  const zedExe = await gameFile('hd:ZED.EXE');
  const plain = bootToLevel({ zedExe, fs, console: { write() {} } });
  const vga = new Vga();
  const drawn = bootToLevel({ zedExe, fs, console: { write() {} }, video: { vga } });
  const diff = [];
  for (let i = 0; i < plain.m.u8a.length; i++) if (plain.m.u8a[i] !== drawn.m.u8a[i]) diff.push(i - 0x1fe000);
  // FUN_0008153d's reads of graphics controller 5, 1, 3, 8, 5 and the map mask (0xfe96f..0xfe975)
  assert.deepEqual(diff.filter((a) => a < 0xfe96f || a > 0xfe975), []);
  assert.ok(vga.writes > 1e6, 'films, pictures and menus were drawn');
  // at the start-level call DOSBox had 40 00 00 ff 08 .. 40 there (boot call0.out): from the
  // captured main entry with the capture's input, the model gives the same bytes
  const c = await loadCall('boot', 0);
  Object.assign(c.g.env, bootEnvironment({ fs, dos: BOOT_DOS(), console: { write() {} }, video: { vga: new Vga() } }));
  mainToLevelCall(c.g);
  const at = (mem, base) => [...mem.subarray(S(0xfe96f) - base, S(0xfe96f) - base + 7)].filter((_, i) => i !== 5);
  assert.deepEqual(at(c.g.m.u8a, 0), at(c.out, 0x2ce000));
  assert.deepEqual(at(c.out, 0x2ce000), [0x40, 0, 0, 0xff, 0x08, 0x40]);
});
