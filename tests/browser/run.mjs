// Browser acceptance: real Vite dev server + headless Chromium + the user's ./game files.
// Fails (non-zero exit) on any page error, missing files or a pixel-check mismatch.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { loadCapture } from '../unit/captures.js';
import { vga6ToRgba } from '../../src/formats/palette.js';
import { readPng } from '../unit/png.js';
import { DATA_ROOT } from '../unit/fixtures.js';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';

// a free port: several runs (e.g. parallel worktrees) must not collide on a fixed one
const PORT = await new Promise((res, rej) => {
  const s = net.createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});
const BASE = `http://localhost:${PORT}`;

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
}

// The game page: Start (the user gesture that enables audio), Esc through the publisher picture
// and the films, then New Game clicked on the drawn menu (canvas position of the button: menu
// pixel (68, 62) doubled), Esc through the briefing film, until the level's main loop runs.
// Returns the front-end facts seen on the way.
async function bootToGame(page) {
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => (window.__z && window.__z.mode === 'start') || window.__zError, null, { timeout: 120000 });
  await page.click('#startbtn');
  await page.focus('#screen');
  const st = () => page.evaluate(() => ({ mode: window.__z.mode, menu: window.__z.menuReady, err: window.__zError || null,
    stoppedAt: window.__z.stoppedAt || null, frames: window.__z.frontFrames }));
  const until = async (pred, what, timeout = 60000, escape = false) => {
    const t0 = Date.now();
    for (;;) {
      const s = await st();
      if (s.err || s.stoppedAt) throw new Error(`stopped while waiting for ${what}: ${s.err || s.stoppedAt.message}`);
      if (pred(s)) return s;
      if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(s)}`);
      if (escape) await page.keyboard.press('Escape');
      await page.waitForTimeout(escape ? 150 : 50);
    }
  };
  const menu = await until((s) => s.menu, 'the main menu', 120000, true);
  const box = await page.locator('#screen').boundingBox();
  const px = (await page.evaluate(() => {
    const c = document.getElementById('screen');
    return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
  }));
  await page.mouse.move(box.x + 136.5 * box.width / 640, box.y + 124.5 * box.height / 400);
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.up();
  const game = await until((s) => s.mode === 'game', 'the level after New Game', 120000, true);
  return { menu, game, menuPixels: px };
}

const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${BASE}/?viewer`, { waitUntil: 'load' }); // terrain viewer (game mode: see the game test)
  await page.waitForFunction(() => (window.__z && window.__z.ready) || window.__zError, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__zError || (window.__z && window.__z.fadeDone), null, { timeout: 10000 });
  const zerr = await page.evaluate(() => window.__zError || null);
  check('page boots without error', !zerr && errors.length === 0, zerr || errors.join(' | '));

  // Canvas pixels of the initial level-1 view vs the DOSBox capture (same rule as the unit test).
  const cap = loadCapture('level1_start');
  const pixels = await page.evaluate(() => {
    const c = document.getElementById('screen');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return Array.from(d);
  });
  let exact = 0;
  for (let cy = 0; cy < 368; cy += 16) {
    for (let cx = 0; cx < 544; cx += 16) {
      let ok = true;
      for (let y = cy; y < Math.min(cy + 16, 368) && ok; y++) {
        for (let x = cx; x < cx + 16; x++) {
          const i = (y * 640 + x) * 4;
          const o = (y * 640 + x) * 3;
          if (pixels[i] !== cap.frame[o] || pixels[i + 1] !== cap.frame[o + 1] || pixels[i + 2] !== cap.frame[o + 2]) {
            ok = false;
            break;
          }
        }
      }
      if (ok) exact++;
    }
  }
  const pal = await page.evaluate(() => Array.from(window.__z.fb.palette6));
  let same = 0;
  for (let i = 0; i < 768; i++) if (pal[i] === cap.dac[i]) same++;
  check('browser palette after fade equals the DOSBox DAC', same === 768, `${same}/768 bytes`);
  // Same expected value as tests/unit/terrain.test.js (unported sprites explain the rest).
  check('canvas terrain cells vs DOSBox capture', exact === 524, `exact cells ${exact}/782 (expected 524)`);

  // Real keyboard input changes the view (debug scroll binding).
  await page.focus('#screen');
  const before = await page.evaluate(() => ({ ...window.__z.view }));
  await page.keyboard.press('ArrowUp');
  const after = await page.evaluate(() => ({ ...window.__z.view }));
  check('keyboard input reaches the game view', after.y === before.y - 16, `${before.y} -> ${after.y}`);

  // Game mode (dev start state from local/): the simulation runs in strict mode; it must
  // either keep running or stop with the untranslated-path diagnostic, never crash.
  const game = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  const gerrors = [];
  game.on('pageerror', (e) => gerrors.push(String(e)));
  // the boot, the films and the drawn menu: its picture on the canvas equals the DOSBox
  // screenshot (each menu pixel doubled) outside the pointer, then New Game on the canvas
  try {
    const fe = await bootToGame(game);
    const menuCap = readPng(path.join(DATA_ROOT, 'local/captures/menu.png'));
    let same = 0, total = 0;
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 320; x++) {
        if (x >= 0x98 - 2 && x < 0x98 + 18 && y >= 0x5c - 2 && y < 0x5c + 18) continue; // where the pointer may be
        total++;
        const i = ((y * 2) * 640 + x * 2) * 4, o = (y * 320 + x) * 3;
        if (fe.menuPixels[i] === menuCap.rgb[o] && fe.menuPixels[i + 1] === menuCap.rgb[o + 1] && fe.menuPixels[i + 2] === menuCap.rgb[o + 2]) same++;
      }
    }
    check('front end: the drawn menu on the canvas equals menu.png outside the pointer', same === total, `${same}/${total} pixels`);
    check('front end: New Game clicked on the canvas starts level 1 (strict)', fe.game.mode === 'game', `after ${fe.game.frames} front-end frames`);
  } catch (e) {
    check('front end: boot, films, menu, New Game on the canvas', false, String(e.message || e));
  }
  await game.waitForTimeout(3000);
  const gz = await game.evaluate(() => ({ mode: window.__z && window.__z.mode, passes: window.__z && window.__z.passes,
    stoppedAt: window.__z && window.__z.stoppedAt, err: window.__zError || null }));
  const diagOnly = !gz.err || (gz.stoppedAt && /unsupported original code path at 0x[0-9a-f]+/.test(gz.stoppedAt.message));
  check('game mode runs or stops with a diagnostic', gz.mode === 'game' && diagOnly && gerrors.length === 0,
    gz.stoppedAt ? `stopped after ${gz.stoppedAt.pass} passes: ${gz.stoppedAt.message}` : `${gz.passes} passes, running`);

  // Sound: the button (a user gesture) enables the player; headless Chromium may have no audio
  // device, so a context that cannot start is accepted, but then nothing may break. With a
  // context, the output renders frames at its rate and the mixer's DMA halves arrive.
  if (!gz.stoppedAt) {
    await game.click('#sound');
    await game.waitForTimeout(2500);
    const snd = await game.evaluate(() => {
      const g = window.__z.game;
      const mu = g.sound.music;
      return { enabled: g.audio.enabled, mode: g.audio.mode, rate: g.sound.rate, stats: { ...g.sound.stats },
        music: mu ? { ...mu.stats, writes: mu.chip.writes, gates: mu.driver.unsupported.length } : null,
        label: document.getElementById('sound').textContent, passes: window.__z.passes, stoppedAt: window.__z.stoppedAt || null };
    });
    // the music driver model got the boot's and the level's driver traffic: TIMB lists, MIDI
    const musicOk = snd.music && snd.music.timbreLists >= 2 && snd.music.messages > 240 && snd.music.gates === 0;
    const ok = gerrors.length === 0 && musicOk && (!snd.enabled || (snd.rate > 0 && snd.stats.frames > 0));
    check('sound button enables the audio output without disturbing the game', ok,
      `${snd.enabled ? `${snd.mode} at ${snd.rate} Hz, ${snd.stats.frames} frames, ${snd.stats.dmaWrites} DMA halves, ${snd.stats.midiMessages} MIDI messages` : `not enabled (${snd.label})`}; music: ${snd.music ? `${snd.music.timbreLists} timbre lists, ${snd.music.messages} messages, ${snd.music.writes} OPL3 writes, ${snd.music.chipSamples} chip samples` : 'none'}; ${snd.passes} passes${snd.stoppedAt ? ', stopped: ' + snd.stoppedAt.message : ''}`);
  }

  // Scripted selection and move order with real pointer events (as the select_move scenario):
  // click on unit 0 (its map position minus the scroll, + (8, 6)), then on open ground, in strict
  // mode. The selection HUD (lock brackets, range circle, name, select/move pointers, order
  // marker) is rendered every pass; the game must keep running.
  if (!gz.stoppedAt) {
    const box = await game.locator('#screen').boundingBox();
    const at = (x, y) => [box.x + (x + 0.5) * box.width / 640, box.y + (y + 0.5) * box.height / 400];
    const state = () => game.evaluate(() => {
      const z = window.__z;
      const s = z.game.session;
      const m = s.g.m;
      const D = 0x1fe000; // static data address -> live (obj3)
      return { passes: s.passes, stoppedAt: z.stoppedAt || null, sel: m.u16(0xf3ce1 + D), marker: m.u8(0xfe928 + D),
        unit: [m.u16(0x162e54 + D + 0x2c), m.u16(0x162e54 + D + 0x2e)], scroll: [m.u16(0xf3f60 + D), m.u16(0xf3f64 + D)] };
    });
    const waitPasses = async (n) => {
      const p0 = (await state()).passes;
      await game.waitForFunction((t) => window.__z.stoppedAt || window.__z.game.session.passes >= t, p0 + n, { timeout: 30000 });
      return state();
    };
    let st = await state();
    const ux = st.unit[0] - st.scroll[0] + 8;
    const uy = st.unit[1] - st.scroll[1] + 6;
    await game.mouse.move(...at(ux, uy));
    await waitPasses(4);
    await game.mouse.down();
    await waitPasses(1);
    await game.mouse.up();
    const selected = await waitPasses(3);
    await game.mouse.move(...at(150, 250));
    await waitPasses(3);
    await game.mouse.down();
    await waitPasses(1);
    await game.mouse.up();
    const ordered = await waitPasses(2);
    const after = await waitPasses(40);
    const diag = after.stoppedAt ? `stopped after ${after.stoppedAt.pass} passes: ${after.stoppedAt.message}` : `${after.passes} passes, running`;
    check('scripted select + move order: selected, ordered, still running 40 passes later (strict)',
      selected.sel !== 0 && ordered.marker !== 0 && !after.stoppedAt && gerrors.length === 0,
      `unit at screen ${ux},${uy}; selection ${selected.sel}, marker ${ordered.marker}; ${diag}`);
  }
  // Level 1 input and host pacing in a fresh game (strict): the pace (70 Hz / ticks per pass), no
  // stall, edge scroll with the pointer at the canvas edge (the clipped pointer save-under), the
  // right-button drag scroll with the pointer leaving the canvas, the suppressed context menu,
  // held keys released when the focus is lost, and a selection + order, with real pointer events.
  {
    const l1 = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const l1err = [];
    l1.on('pageerror', (e) => l1err.push(String(e)));
    const name = 'level 1 host: pace, edge scroll, right-drag scroll, context menu, focus loss, select + order (strict)';
    try {
      await bootToGame(l1);
      const L = () => l1.evaluate(async () => {
        const { S } = await import('/src/game/memory.js');
        const z = window.__z;
        const s = z.game.session;
        const m = s.g.m;
        const D = 0x1fe000;
        return { passes: s.passes, stoppedAt: z.stoppedAt || null, sel: m.u16(0xf3ce1 + D), scroll: [m.u16(0xf3f60 + D), m.u16(0xf3f64 + D)],
          drag: m.u8(0xfe97b + D), shift: s.g.m.u8((s.g.d(0xf4158) + S(0xc00ec)) >>> 0), tpp: s.ticksPerPass(),
          unit: [m.u16(0x162e54 + D + 0x2c), m.u16(0x162e54 + D + 0x2e)], t: performance.now() };
      });
      const box = await l1.locator('#screen').boundingBox();
      const at = (x, y) => [box.x + (x + 0.5) * box.width / 640, box.y + (y + 0.5) * box.height / 400];
      const waitP = async (n) => {
        const p0 = (await L()).passes;
        await l1.waitForFunction((t) => window.__z.stoppedAt || window.__z.game.session.passes >= t, p0 + n, { timeout: 30000 });
        return L();
      };
      await l1.focus('#screen');
      // pace: passes per second over 6 s against 70 / ticks per pass (rAF-paced host)
      const a = await waitP(2);
      await l1.waitForTimeout(6000);
      const b = await L();
      const rate = (b.passes - a.passes) * 1000 / (b.t - a.t);
      const want = 70 / b.tpp;
      // stall: the pass counter moves every 300 ms
      let stalled = false;
      let prev = (await L()).passes;
      for (let i = 0; i < 10; i++) { await l1.waitForTimeout(300); const c = await L(); if (c.passes <= prev) stalled = true; prev = c.passes; }
      // edge scroll: the pointer at the left edge of the view scrolls it left (the view starts at (208, 924))
      const s0 = await waitP(1);
      await l1.mouse.move(...at(0, 200));
      const s1 = await waitP(30);
      await l1.mouse.move(...at(639, 399)); // bottom-right corner: clipped pointer save-under
      const s2 = await waitP(30);
      await l1.mouse.move(...at(320, 200));
      await waitP(10);
      // right-button drag from the middle, the pointer leaves the canvas to the right: the view follows
      await l1.mouse.move(...at(300, 200));
      await waitP(3);
      await l1.mouse.down({ button: 'right' });
      await waitP(2);
      const d0 = await L();
      await l1.mouse.move(box.x + box.width + 60, at(300, 200)[1], { steps: 6 });
      await waitP(6);
      const d1 = await L();
      await l1.mouse.up({ button: 'right' });
      await waitP(3);
      const d2 = await L();
      // the context menu is suppressed, held keys are released on blur
      const ctx = await l1.evaluate(() => {
        const ev = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
        document.getElementById('screen').dispatchEvent(ev);
        return ev.defaultPrevented;
      });
      await l1.keyboard.down('Shift');
      await waitP(2);
      const k1 = await L();
      await l1.evaluate(() => document.getElementById('screen').blur());
      await waitP(2);
      const k2 = await L();
      await l1.keyboard.up('Shift');
      await l1.focus('#screen');
      // selection and a move order
      const u = await waitP(1);
      await l1.mouse.move(...at(u.unit[0] - u.scroll[0] + 8, u.unit[1] - u.scroll[1] + 6));
      await waitP(3);
      await l1.mouse.down(); // an instant click (press and release inside one pass): the host keeps the release back a pass
      await l1.mouse.up();
      const sel = await waitP(4);
      const end = await waitP(30);
      check(name,
        Math.abs(rate - want) / want < 0.15 && !stalled && s1.scroll[0] < s0.scroll[0] && s2.scroll[1] >= s1.scroll[1] &&
        d0.drag === 1 && d1.scroll[0] !== d0.scroll[0] && d2.drag === 0 && ctx && k1.shift !== 0 && k2.shift === 0 &&
        sel.sel !== 0 && !end.stoppedAt && l1err.length === 0,
        `${rate.toFixed(1)} passes/s (want ${want.toFixed(1)}), stalled ${stalled}; edge scroll x ${s0.scroll[0]} -> ${s1.scroll[0]}, y ${s1.scroll[1]} -> ${s2.scroll[1]}; drag ${d0.scroll} -> ${d1.scroll}, ended ${d2.drag === 0}; context menu prevented ${ctx}; shift ${k1.shift} -> ${k2.shift} after blur; selection ${sel.sel}${end.stoppedAt ? '; stopped: ' + end.stoppedAt.message : ''}${l1err.length ? '; ' + l1err.join(' | ') : ''}`);
    } catch (e) {
      check(name, false, String(e.message || e));
    }
  }
  // Full screen: the button (and Alt+Enter) puts the canvas in full screen at 8:5 inside the
  // viewport and back; the pointer lock itself needs a real user gesture and is covered by
  // tests/unit/pointerlock.test.js.
  {
    const fp = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const ferr = [];
    fp.on('pageerror', (e) => ferr.push(String(e)));
    const name = 'full screen: button and Alt+Enter toggle, canvas fits the viewport at 8:5';
    try {
      await bootToGame(fp);
      await fp.click('#fullscreen');
      await fp.waitForFunction(() => document.fullscreenElement && document.fullscreenElement.id === 'screen-wrap', null, { timeout: 5000 });
      const on = await fp.evaluate(() => {
        const r = document.getElementById('screen').getBoundingClientRect();
        return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, label: document.getElementById('fullscreen').textContent };
      });
      await fp.keyboard.press('Alt+Enter');
      await fp.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
      const fits = on.w <= on.vw + 1 && on.h <= on.vh + 1 && Math.abs(on.w / on.h - 1.6) < 0.01 && (on.w >= on.vw - 1 || on.h >= on.vh - 1);
      check(name, fits && on.label === 'Exit full screen' && ferr.length === 0, `canvas ${on.w}x${on.h} in ${on.vw}x${on.vh}, label ${on.label}`);
    } catch (e) {
      check(name, false, String(e.message || e));
    }
  }
  // ?devstate (dev server: the DOSBox-captured level start, no front end) and ?demo (non-strict,
  // the front end behind Start) keep working
  {
    const dv = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const derr = [];
    dv.on('pageerror', (e) => derr.push(String(e)));
    await dv.goto(`${BASE}/?devstate`, { waitUntil: 'load' });
    await dv.waitForFunction(() => (window.__z && window.__z.mode === 'game') || window.__zError, null, { timeout: 60000 });
    await dv.waitForTimeout(1500);
    const d = await dv.evaluate(() => ({ mode: window.__z.mode, passes: window.__z.passes, err: window.__zError || null }));
    check('?devstate: the captured level start runs', d.mode === 'game' && d.passes > 0 && derr.length === 0 && (!d.err || /unsupported original code path/.test(d.err)),
      `${d.passes} passes${d.err ? ', ' + d.err.split('\n')[0] : ''}${derr.length ? ', ' + derr.join(' | ') : ''}`);
    const dm = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const merr = [];
    dm.on('pageerror', (e) => merr.push(String(e)));
    await dm.goto(`${BASE}/?demo`, { waitUntil: 'load' });
    await dm.waitForFunction(() => (window.__z && window.__z.mode === 'start') || window.__zError, null, { timeout: 120000 });
    await dm.click('#startbtn');
    await dm.focus('#screen');
    let menu = false;
    for (let t0 = Date.now(); Date.now() - t0 < 120000;) {
      menu = await dm.evaluate(() => !!window.__z.menuReady);
      if (menu || (await dm.evaluate(() => window.__zError || null))) break;
      await dm.keyboard.press('Escape');
      await dm.waitForTimeout(150);
    }
    const mz = await dm.evaluate(() => ({ err: window.__zError || null, frames: window.__z.frontFrames }));
    check('?demo: Start, the films skipped, the drawn menu (non-strict)', menu && !mz.err && merr.length === 0,
      `${mz.frames} front-end frames${mz.err ? ', ' + mz.err : ''}${merr.length ? ', ' + merr.join(' | ') : ''}`);
  }
  // Leaving the level with real key presses and starting a new one (strict), in a fresh game
  // (no orders: the walking gate after a move order stays out of it): P pauses, P continues;
  // Ctrl+Q opens the quit confirmation, Esc cancels; P, Q, Enter leaves the level; New Game
  // starts level 1 again and the main loop runs on.
  const kg = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  kg.on('pageerror', (e) => gerrors.push(String(e)));
  await bootToGame(kg);
  const zs = () => kg.evaluate(() => {
    const z = window.__z;
    const s = z.game.session;
    return { passes: s.passes, dialog: s.inDialog ? s.g.dialog : null, exit: z.mode !== 'game', exits: z.exits || 0,
      restarts: z.restarts || 0, level: s.g.m.u8(0xf3d63 + 0x1fe000), counter: s.g.m.u32(0xf3f78 + 0x1fe000),
      stoppedAt: z.stoppedAt || null, hint: document.getElementById('hint').textContent,
      menu: !!z.menuReady };
  });
  const waitFor = async (pred, what, timeout = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const st = await zs();
      if (st.stoppedAt) throw new Error(`stopped while waiting for ${what}: ${st.stoppedAt.message}`);
      if (pred(st)) return st;
      if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(st)}`);
      await kg.waitForTimeout(50);
    }
  };
  if (!(await zs()).stoppedAt) {
    try {
      await kg.focus('#screen');
      await kg.keyboard.press('KeyP');
      const paused = await waitFor((st) => st.dialog === 'pause', 'the pause');
      await kg.waitForTimeout(300);
      await kg.keyboard.press('KeyP');
      const resumed = await waitFor((st) => st.dialog === null && st.passes > paused.passes + 2, 'the end of the pause');
      // held for a while: the tail reads the Ctrl flag after the pass's loop head
      await kg.keyboard.down('Control');
      await kg.keyboard.down('KeyQ');
      await kg.waitForTimeout(300);
      await kg.keyboard.up('KeyQ');
      await kg.keyboard.up('Control');
      const quitDlg = await waitFor((st) => st.dialog === 'quit', 'the quit confirmation');
      await kg.waitForTimeout(300);
      await kg.keyboard.press('Escape');
      const cancelled = await waitFor((st) => st.dialog === null && st.passes > quitDlg.passes + 2, 'the main loop after Esc');
      await kg.keyboard.press('KeyP');
      await waitFor((st) => st.dialog === 'pause', 'the second pause');
      await kg.waitForTimeout(300);
      await kg.keyboard.press('KeyQ');
      await waitFor((st) => st.dialog === 'quit', 'the confirmation from the pause');
      await kg.waitForTimeout(300);
      await kg.keyboard.press('Enter');
      const left = await waitFor((st) => st.exit && st.menu, 'the level to be left');
      // the menu drawn again: New Game on the canvas (no briefing film the second time)
      const kbox = await kg.locator('#screen').boundingBox();
      await kg.mouse.move(kbox.x + 136.5 * kbox.width / 640, kbox.y + 124.5 * kbox.height / 400);
      await kg.waitForTimeout(200);
      await kg.mouse.down();
      await kg.waitForTimeout(150);
      await kg.mouse.up();
      const restarted = await waitFor((st) => st.restarts === 1 && st.counter >= 40, '40 passes of the new level', 60000);
      check('keyboard: pause, quit dialog (Esc), P Q Enter leaves the level, New Game, 40 passes (strict)',
        gerrors.length === 0 && resumed.dialog === null && cancelled.exits === 0 && left.exits === 1 &&
        restarted.level === 1 && !restarted.stoppedAt && !restarted.menu,
        `paused at pass ${paused.passes}, quit dialog at ${quitDlg.passes}, left after ${left.passes} passes; level ${restarted.level}, pass counter ${restarted.counter}`);
    } catch (e) {
      check('keyboard: pause, quit dialog (Esc), P Q Enter leaves the level, New Game, 40 passes (strict)', false, String(e.message || e));
    }
  }
  // The in-game menu, Game Control and a saved game with real input, in a fresh browser context
  // (empty IndexedDB): M opens the menu (drawn on the canvas), Game Control opens and Esc returns
  // to the menu, Save Game + Enter writes SAVE0.Z (kept in IndexedDB); after a reload the slot
  // is listed and L, Enter, Enter loads it; the game runs on strictly.
  {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
    const sp = await ctx.newPage();
    const serrors = [];
    sp.on('pageerror', (e) => serrors.push(String(e)));
    const name = 'in-game menu: Game Control, Save Game (IndexedDB), reload, L loads it (strict)';
    const ss = () => sp.evaluate(() => {
      const z = window.__z;
      const s = z.game && z.game.session;
      const u8 = (a) => (s ? s.g.m.u8(a + 0x1fe000) : null);
      return { mode: z.mode, passes: s ? s.passes : 0, dialog: s && s.inDialog ? s.g.dialog : null,
        slot0: u8(0x140eca),
        stoppedAt: z.stoppedAt || null, err: window.__zError || null };
    });
    const swait = async (pred, what, timeout = 30000) => {
      const t0 = Date.now();
      for (;;) {
        const st = await ss();
        if (st.stoppedAt || st.err) throw new Error(`stopped while waiting for ${what}: ${(st.stoppedAt && st.stoppedAt.message) || st.err}`);
        if (pred(st)) return st;
        if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(st)}`);
        await sp.waitForTimeout(50);
      }
    };
    const click = async (x, y) => {
      const b = await sp.locator('#screen').boundingBox();
      await sp.mouse.move(b.x + (x + 0.5) * b.width / 640, b.y + (y + 0.5) * b.height / 400);
      await sp.waitForTimeout(150);
      await sp.mouse.down();
      await sp.waitForTimeout(150);
      await sp.mouse.up();
    };
    const canvasSum = () => sp.evaluate(() => {
      const c = document.getElementById('screen');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) >>> 0;
      return h;
    });
    const stored = () => sp.evaluate(() => new Promise((resolve) => {
      const r = indexedDB.open('z1996-files', 1);
      r.onsuccess = () => {
        const q = r.result.transaction('files', 'readonly').objectStore('files').get('C:SAVE0.Z');
        q.onsuccess = () => resolve(q.result ? q.result.byteLength : 0);
        q.onerror = () => resolve(-1);
      };
      r.onerror = () => resolve(-1);
    }));
    try {
      await bootToGame(sp);
      await sp.focus('#screen');
      const before = await canvasSum();
      await sp.keyboard.press('KeyM');
      await swait((st) => st.dialog === 'menu', 'the in-game menu');
      await sp.waitForTimeout(500);
      const menuDrawn = (await canvasSum()) !== before;
      await click(285, 215); // Game Control
      await sp.waitForTimeout(1200);
      const gcDrawn = await canvasSum();
      await sp.keyboard.press('Escape');
      await sp.waitForTimeout(800);
      const backInMenu = await ss();
      await click(285, 184); // Save Game
      await sp.waitForTimeout(1200);
      await sp.keyboard.press('Enter');
      const saved = await swait((st) => st.dialog === null && st.mode === 'game', 'the game after saving');
      await sp.waitForTimeout(500); // the IndexedDB write
      const savedBytes = await stored();
      await sp.reload({ waitUntil: 'load' });
      await bootToGame(sp);
      await sp.focus('#screen');
      await sp.keyboard.press('KeyL');
      const loadDlg = await swait((st) => st.dialog === 'load', 'the load dialog');
      await sp.waitForTimeout(800);
      await sp.keyboard.press('Enter');
      await sp.waitForTimeout(800);
      await sp.keyboard.press('Enter');
      const loaded = await swait((st) => st.dialog === null && st.passes > loadDlg.passes + 20, '20 passes after the load', 60000);
      check(name, serrors.length === 0 && menuDrawn && gcDrawn !== before && backInMenu.dialog === 'menu' &&
        saved.mode === 'game' && savedBytes === 576590 && loadDlg.slot0 !== 0xff && !loaded.stoppedAt,
        `menu drawn ${menuDrawn}, back in the menu ${backInMenu.dialog}, SAVE0.Z ${savedBytes} bytes, slot 0 level ${loadDlg.slot0}, ${loaded.passes} passes after the load${serrors.length ? ', ' + serrors.join(' | ') : ''}`);
    } catch (e) {
      check(name, false, String(e.message || e));
    }
    await ctx.close();
  }
  // Replay Level of a non-first level (12, arctic): the player has reached levels 1..12 (their
  // OPTIONS.CFG, environment: the reached-level flags [0x115737 + level] = 0 read at boot by
  // FUN_0001efea; the first byte is the version '2'), served for this page only. Replay Level on
  // the drawn menu (menu pixel (60, 92)), eleven cursor-down keys, Enter: the level is set up from
  // the original files and runs strictly with the renderer.
  {
    const rp = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const rerrors = [];
    rp.on('pageerror', (e) => rerrors.push(String(e)));
    const opts = new Uint8Array(fs.readFileSync(path.join(DATA_ROOT, 'game/Z/OPTIONS.CFG')));
    for (let lv = 1; lv <= 12; lv++) opts[1 + lv] = 0;
    await rp.route('**/__game/Z/OPTIONS.CFG', (route) => route.fulfill({ status: 200, body: Buffer.from(opts) }));
    const rs = () => rp.evaluate(() => {
      const z = window.__z;
      const s = z.game && z.game.session;
      return { mode: z.mode, menu: !!z.menuReady, err: window.__zError || null, stoppedAt: z.stoppedAt || null,
        level: s ? s.g.m.u8(0xf3d63 + 0x1fe000) : null, counter: s ? s.g.m.u32(0xf3f78 + 0x1fe000) : 0 };
    });
    const rwait = async (pred, what, timeout = 120000, escape = false) => {
      const t0 = Date.now();
      for (;;) {
        const s = await rs();
        if (s.err || s.stoppedAt) throw new Error(`stopped while waiting for ${what}: ${s.err || s.stoppedAt.message}`);
        if (pred(s)) return s;
        if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(s)}`);
        if (escape) await rp.keyboard.press('Escape');
        await rp.waitForTimeout(escape ? 150 : 50);
      }
    };
    try {
      await rp.goto(`${BASE}/`, { waitUntil: 'load' });
      await rp.waitForFunction(() => (window.__z && window.__z.mode === 'start') || window.__zError, null, { timeout: 120000 });
      await rp.click('#startbtn');
      await rp.focus('#screen');
      await rwait((s) => s.menu, 'the main menu', 120000, true);
      const rbox = await rp.locator('#screen').boundingBox();
      await rp.mouse.move(rbox.x + 120.5 * rbox.width / 640, rbox.y + 184.5 * rbox.height / 400);
      await rp.waitForTimeout(200);
      await rp.mouse.down();
      await rp.waitForTimeout(150);
      await rp.mouse.up();
      await rp.waitForTimeout(1500); // the list dialog opens
      for (let i = 0; i < 11; i++) { await rp.keyboard.press('ArrowDown'); await rp.waitForTimeout(250); }
      await rp.keyboard.press('Enter');
      const started = await rwait((s) => s.mode === 'game', 'the replayed level');
      const ran = await rwait((s) => s.counter >= 60, '60 passes of the replayed level', 120000);
      check('Replay Level: level 12 chosen in the list, set up and run strictly with the renderer (60 passes)',
        started.level === 12 && ran.level === 12 && !ran.stoppedAt && rerrors.length === 0,
        `level ${ran.level}, pass counter ${ran.counter}${rerrors.length ? ', ' + rerrors.join(' | ') : ''}`);
    } catch (e) {
      check('Replay Level: level 12 chosen in the list, set up and run strictly with the renderer (60 passes)', false, String(e.message || e));
    }
  }

  // SVGA Off: the menu's SVGA Off and Scenes Off clicked on the canvas, New Game; the level is drawn
  // into the VGA model (320x200, doubled on the canvas) and runs strictly
  {
    const vp = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const verrors = [];
    vp.on('pageerror', (e) => verrors.push(String(e)));
    const vs = () => vp.evaluate(() => {
      const z = window.__z;
      const s = z.game && z.game.session;
      return { mode: z.mode, menu: !!z.menuReady, err: window.__zError || null, stoppedAt: z.stoppedAt || null,
        counter: s ? s.g.m.u32(0xf3f78 + 0x1fe000) : 0, vga: s ? s.g.m.u8(0xff352 + 0x1fe000) === 0 : null, dialog: s ? !!s.inDialog : null };
    });
    const vwait = async (pred, what, timeout = 120000, escape = false) => {
      const t0 = Date.now();
      for (;;) {
        const st = await vs();
        if (st.err || st.stoppedAt) throw new Error(`stopped while waiting for ${what}: ${st.err || st.stoppedAt.message}`);
        if (pred(st)) return st;
        if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(st)}`);
        if (escape) await vp.keyboard.press('Escape');
        await vp.waitForTimeout(escape ? 150 : 50);
      }
    };
    try {
      await vp.goto(`${BASE}/`, { waitUntil: 'load' });
      await vp.waitForFunction(() => (window.__z && window.__z.mode === 'start') || window.__zError, null, { timeout: 120000 });
      await vp.click('#startbtn');
      await vp.focus('#screen');
      await vwait((st) => st.menu, 'the main menu', 120000, true);
      const vbox = await vp.locator('#screen').boundingBox();
      const clickAt = async (mx, my) => {
        await vp.mouse.move(vbox.x + (mx * 2 + 0.5) * vbox.width / 640, vbox.y + (my * 2 + 0.5) * vbox.height / 400);
        await vp.waitForTimeout(200);
        await vp.mouse.down();
        await vp.waitForTimeout(150);
        await vp.mouse.up();
        await vp.waitForTimeout(300);
      };
      await clickAt(268, 98); // SVGA Off
      await clickAt(268, 115); // Scenes Off
      await clickAt(68, 62); // New Game
      const ran = await vwait((st) => st.mode === 'game' && st.counter >= 40, '40 passes in VGA mode', 120000, true);
      const px = await vp.evaluate(() => {
        const c = document.getElementById('screen');
        return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
      });
      let doubled = 0, lit = 0;
      for (let y = 0; y < 200; y++) {
        for (let x = 0; x < 320; x++) {
          const i = (y * 2 * 640 + x * 2) * 4;
          if (px[i] === px[i + 4] && px[i] === px[i + 640 * 4] && px[i + 1] === px[i + 5]) doubled++;
          if (px[i] + px[i + 1] + px[i + 2] > 60) lit++;
        }
      }
      check('SVGA Off: the level is drawn in VGA mode (320x200 doubled) and runs strictly (40 passes)',
        ran.vga === true && !ran.stoppedAt && verrors.length === 0 && doubled === 64000 && lit > 30000,
        `VGA ${ran.vga}, pass counter ${ran.counter}, ${doubled}/64000 doubled pixels, ${lit} lit${verrors.length ? ', ' + verrors.join(' | ') : ''}`);
      // the in-game dialogs in VGA mode (tests/unit/vgadialogs.test.js): P pauses (the sign is drawn into the VGA model), P continues
      await vp.keyboard.press('p');
      const paused = await vwait((st) => st.dialog === true, 'the pause dialog in VGA mode', 30000);
      await vp.waitForTimeout(500);
      await vp.keyboard.press('p');
      const back = await vwait((st) => st.dialog === false && st.counter > paused.counter, 'the game going on after the pause in VGA mode', 30000);
      check('SVGA Off: P pauses in VGA mode (the dialog runs in the VGA model) and P continues the game',
        paused.dialog === true && back.dialog === false && back.vga === true && !back.stoppedAt && verrors.length === 0,
        `paused at pass ${paused.counter}, going on at ${back.counter}${verrors.length ? ', ' + verrors.join(' | ') : ''}`);
    } catch (e) {
      check('SVGA Off: the level is drawn in VGA mode and runs strictly', false, String(e.message || e));
    }
  }

  // Game Control's SVGA Off inside the level (tests/unit/modeswitch.test.js): M, the Game Control button, SVGA Off, Ok;
  // FUN_00081c84 switches the running level to VGA mode, which the canvas shows doubled
  {
    const gp = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const gerrs = [];
    gp.on('pageerror', (e) => gerrs.push(String(e)));
    try {
      await bootToGame(gp);
      const gst = () => gp.evaluate(() => {
        const z = window.__z;
        const s = z.game && z.game.session;
        return { mode: z.mode, stoppedAt: z.stoppedAt || null, err: window.__zError || null,
          counter: s ? s.g.m.u32(0xf3f78 + 0x1fe000) : 0, vga: s ? s.g.m.u8(0xff352 + 0x1fe000) === 0 : null, dialog: s ? !!s.inDialog : null };
      });
      const gwait = async (pred, what, timeout = 60000) => {
        const t0 = Date.now();
        for (;;) {
          const st = await gst();
          if (st.err || st.stoppedAt) throw new Error(`stopped while waiting for ${what}: ${st.err || st.stoppedAt.message}`);
          if (pred(st)) return st;
          if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(st)}`);
          await gp.waitForTimeout(50);
        }
      };
      await gp.focus('#screen');
      await gwait((st) => st.mode === 'game' && st.counter >= 2 && st.vga === false, 'two passes of level 1 in SVGA');
      const gbox = await gp.locator('#screen').boundingBox();
      const clickAt = async (x, y) => {
        await gp.mouse.move(gbox.x + (x + 0.5) * gbox.width / 640, gbox.y + (y + 0.5) * gbox.height / 400);
        await gp.waitForTimeout(150);
        await gp.mouse.down();
        await gp.waitForTimeout(150);
        await gp.mouse.up();
        await gp.waitForTimeout(250);
      };
      await gp.keyboard.press('m');
      await gwait((st) => st.dialog === true, 'the in-game menu');
      await gp.waitForTimeout(1500); // the menu's palette fade
      await clickAt(285, 215); // Game Control
      await gp.waitForTimeout(1500);
      await clickAt(328, 184); // SVGA Off
      await clickAt(314, 248); // Ok
      const sw = await gwait((st) => st.vga === true && st.dialog === false, 'the level in VGA mode after Ok');
      const going = await gwait((st) => st.counter > sw.counter + 10, 'passes in VGA mode after the switch');
      await gp.waitForTimeout(1200); // the palette fade of the switch
      const px = await gp.evaluate(() => {
        const c = document.getElementById('screen');
        return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
      });
      let doubled = 0, lit = 0;
      for (let y = 0; y < 200; y++) {
        for (let x = 0; x < 320; x++) {
          const i = (y * 2 * 640 + x * 2) * 4;
          if (px[i] === px[i + 4] && px[i] === px[i + 640 * 4] && px[i + 1] === px[i + 5]) doubled++;
          if (px[i] + px[i + 1] + px[i + 2] > 60) lit++;
        }
      }
      check('Game Control: SVGA Off in the level switches it to VGA mode (320x200 doubled on the canvas), the game goes on (strict)',
        sw.vga === true && going.vga === true && doubled === 64000 && lit > 30000 && gerrs.length === 0,
        `switched at pass ${sw.counter}, pass ${going.counter} later, ${doubled}/64000 doubled pixels, ${lit} lit${gerrs.length ? ', ' + gerrs.join(' | ') : ''}`);
    } catch (e) {
      check('Game Control: SVGA Off in the level switches it to VGA mode', false, String(e.message || e));
    }
  }

  // Winning a level (strict): the enemy fort's sequence at its last step is poked into a fresh game
  // (the oracle chain of tests/unit/endgame.test.js: step 0xa8, owner team 0, fort 2, team 1 gone), the
  // game ends the level (0x126d8 -> 0x1a3a5), the results screen is drawn from the VGA model, a key
  // press leaves it and level 2 is set up and runs. Twice: with Scenes off (the results screen is
  // looked at) and with Scenes on (the level end's films are fetched and played; Esc skips them and
  // ends the results screen's wait).
  for (const scenes of [false, true]) {
    const label = `win (Scenes ${scenes ? 'on' : 'off'}): the poked fort sequence ends the level, ${scenes ? 'the films and the results screen are skipped with Esc' : 'the results screen is drawn, a key'}, level 2 starts and runs (strict)`;
    const wg = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const werrors = [];
    wg.on('pageerror', (e) => werrors.push(String(e)));
    try {
      await bootToGame(wg);
      const wst = () => wg.evaluate(() => {
        const z = window.__z;
        const s = z.game.session;
        return { mode: z.mode, levelEnds: (z.flow && z.flow.levelEnds) || 0, level: s.g.m.u8(0xf3d63 + 0x1fe000),
          counter: s.g.m.u32(0xf3f78 + 0x1fe000), stoppedAt: z.stoppedAt || null, front: z.mode === 'front' };
      });
      const wwait = async (pred, what, timeout = 60000, esc = false) => {
        const t0 = Date.now();
        for (;;) {
          const st = await wst();
          if (st.stoppedAt) throw new Error(`stopped while waiting for ${what}: ${st.stoppedAt.message}`);
          if (pred(st)) return st;
          if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}: ${JSON.stringify(st)}`);
          if (esc) await wg.keyboard.press('Escape');
          await wg.waitForTimeout(esc ? 150 : 50);
        }
      };
      await wg.focus('#screen');
      await wwait((st) => st.mode === 'game' && st.counter >= 2, 'two passes of level 1');
      await wg.evaluate((sc) => {
        const g = window.__z.game.session.g;
        const set = (a, v, n = 1) => (n === 4 ? g.setd(a, v) : g.setb(a, v));
        g.setb(0x1402ac + 0, sc ? 1 : 0); // the Scenes option
        set(0x10d4d4, 0xa8, 4); set(0x10d4d8, 0, 4); set(0x10d4dc, 2); set(0xf3f68, 1, 4); set(0xfe933, 2);
        set(0x10d441, 0, 4); set(0x10d43e, 2); set(0x10d43a, 0);
      }, scenes);
      const ended = await wwait((st) => st.levelEnds === 1 && st.front, 'the level end');
      let colours = 0;
      let still = ended;
      if (!scenes) {
        // the results screen fades in (one step per frame wait), then waits for a key
        for (let i = 0; i < 100 && colours <= 16; i++) {
          await wg.waitForTimeout(250);
          colours = await wg.evaluate(() => {
            const c = document.getElementById('screen');
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            const set = new Set();
            for (let i = 0; i < d.length; i += 4) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
            return set.size;
          });
        }
        still = await wst();
        await wg.keyboard.press('Enter');
      }
      const next = await wwait((st) => st.mode === 'game' && st.level === 2 && st.counter >= 20, '20 passes of level 2', 240000, scenes);
      check(label, ended.levelEnds === 1 && still.front && (scenes || colours > 16) && next.level === 2 && !next.stoppedAt && werrors.length === 0,
        `${scenes ? '' : colours + ' colours on the results screen, '}level ${next.level}, pass counter ${next.counter}${werrors.length ? ', ' + werrors.join(' | ') : ''}`);
    } catch (e) {
      check(label, false, String(e.message || e));
    }
    await wg.close();
  }
} catch (e) {
  check('browser run', false, String(e));
} finally {
  await browser.close();
  await server.close();
}
failed = checks.some((c) => !c.ok);
if (checks.length === 0) failed = true;
process.exit(failed ? 1 : 0);
