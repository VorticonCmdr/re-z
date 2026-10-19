// Browser acceptance: real Vite dev server + headless Chromium + the user's ./game files.
// Fails (non-zero exit) on any page error, missing files or a pixel-check mismatch.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { loadCapture } from '../unit/captures.js';
import { vga6ToRgba } from '../../src/formats/palette.js';

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
}

const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:5199/?viewer', { waitUntil: 'load' }); // terrain viewer (game mode: see the game test)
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
  await game.goto('http://localhost:5199/', { waitUntil: 'load' });
  await game.waitForFunction(() => (window.__z && window.__z.mode === 'game') || window.__zError, null, { timeout: 60000 });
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
  // Leaving the level with real key presses and starting a new one (strict), in a fresh game
  // (no orders: the walking gate after a move order stays out of it): P pauses, P continues;
  // Ctrl+Q opens the quit confirmation, Esc cancels; P, Q, Enter leaves the level; New Game
  // starts level 1 again and the main loop runs on.
  const kg = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  kg.on('pageerror', (e) => gerrors.push(String(e)));
  await kg.goto('http://localhost:5199/', { waitUntil: 'load' });
  await kg.waitForFunction(() => (window.__z && window.__z.mode === 'game') || window.__zError, null, { timeout: 60000 });
  const zs = () => kg.evaluate(() => {
    const z = window.__z;
    const s = z.game.session;
    return { passes: s.passes, dialog: s.inDialog ? s.g.dialog : null, exit: !!s.exit, exits: z.exits || 0,
      restarts: z.restarts || 0, level: s.g.m.u8(0xf3d63 + 0x1fe000), counter: s.g.m.u32(0xf3f78 + 0x1fe000),
      stoppedAt: z.stoppedAt || null, hint: document.getElementById('hint').textContent,
      menu: !document.getElementById('menu').hidden };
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
      await kg.click('#newgame');
      const restarted = await waitFor((st) => st.restarts === 1 && st.counter >= 40, '40 passes of the new level', 60000);
      check('keyboard: pause, quit dialog (Esc), P Q Enter leaves the level, New Game, 40 passes (strict)',
        gerrors.length === 0 && paused.hint.startsWith('Paused') && resumed.dialog === null && cancelled.exits === 0 && left.exits === 1 &&
        restarted.level === 1 && !restarted.stoppedAt && !restarted.menu,
        `paused at pass ${paused.passes}, quit dialog at ${quitDlg.passes}, left after ${left.passes} passes; level ${restarted.level}, pass counter ${restarted.counter}`);
    } catch (e) {
      check('keyboard: pause, quit dialog (Esc), P Q Enter leaves the level, New Game, 40 passes (strict)', false, String(e.message || e));
    }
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
