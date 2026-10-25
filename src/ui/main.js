// Browser entry point. Dev: files come from the Vite middleware (/__game/).
// Otherwise the user selects their original game folder.
import { GameFS } from '../assets/gamefs.js';
import { httpProvider, fileProvider } from '../assets/providers.js';
import { parseLevels } from '../formats/levels.js';
import { parseMap } from '../formats/map.js';
import { Framebuffer } from '../render/framebuffer.js';
import { drawTerrain } from '../render/terrain.js';
import { Presenter } from '../render/present.js';
import { parseOptions, DEFAULT_OPTIONS } from '../formats/options.js';
import { gammaTable, applyGamma, PaletteFader } from '../formats/palette.js';
import { devStartState, bootFiles, runGame, runFlow } from './game.js';
import { savedFiles } from './saves.js';
import { AudioPlayer } from './audio.js';
import { attachFullscreen } from './fullscreen.js';

const $ = (id) => document.getElementById(id);

function fail(err) {
  console.error(err);
  const d = $('diag');
  d.hidden = false;
  d.className = '';
  d.textContent = 'ERROR: ' + (err && err.stack ? err.stack : err);
  window.__zError = String(err && err.message ? err.message : err);
}
window.addEventListener('error', (e) => fail(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => fail(e.reason));

// the original game itself dies (src/game/crash.js GameCrash): its fatal error screen as text, as far as the evidence determines it
function crashed(c, where) {
  console.error(c);
  const d = $('diag');
  d.hidden = false;
  d.className = 'crash';
  d.textContent = `THE ORIGINAL GAME CRASHES HERE (${where}): ${c.message}\n\n${c.text}`;
  window.__zError = String(c.message);
  window.__zCrash = { kind: c.kind, code: c.code, eip: c.eip, vector: c.vector, text: c.text };
}

async function getProvider() {
  try {
    const r = await fetch('/__game/__index.json');
    if (r.ok) return await httpProvider('/__game/');
  } catch { /* not the dev server */ }
  return new Promise((resolve, reject) => {
    $('import').hidden = false;
    $('pick').addEventListener('change', async (e) => {
      const files = [...e.target.files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
      $('import-status').textContent = `Reading ${files.length} files...`;
      try {
        resolve(await fileProvider(files));
        $('import').hidden = true;
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function loadLevel(fs, n) {
  const levels = parseLevels(await fs.cd('Z/LEVELS.DAT'));
  const rec = levels[n];
  const map = parseMap(await fs.load(rec.map, fs.levelDirs(n)));
  const base = map.tileset.replace(/\.LBM$/i, '');
  const blk = await fs.load(base + '.BLK');
  const pal = await fs.load(base + '.PAL');
  return { rec, map, blk, pal };
}

// Demo mode: list the skipped original paths (with counts) under the screen
function showRecoveries(s) {
  if (s.passes % 35 !== 0 && s.passes > 3) return;
  const counts = new Map();
  for (const r of s.g.recoveries) counts.set(r, (counts.get(r) || 0) + 1);
  const d = $('diag');
  d.hidden = counts.size === 0;
  d.className = 'demo';
  d.textContent = `DEMO MODE (not faithful): pass ${s.passes}, ${counts.size} untranslated paths skipped\n` +
    [...counts].sort((a, b) => b[1] - a[1]).map(([r, c]) => `${String(c).padStart(5)}x ${r}`).join('\n');
}

// Sound: the browser allows audio only after a user gesture. First click enables it, later
// clicks toggle mute (the game's own volumes are part of the PCM).
function soundButton(audio, started = false) {
  const b = $('sound');
  $('controls').hidden = false;
  if (started && audio.enabled) {
    b.textContent = 'Mute';
    b.setAttribute('aria-pressed', 'true');
  }
  b.addEventListener('click', async () => {
    if (!audio.enabled) {
      b.disabled = true;
      try {
        const ok = await audio.enable();
        b.textContent = ok ? 'Mute' : 'No audio support';
        b.setAttribute('aria-pressed', ok ? 'true' : 'false');
        b.disabled = !ok;
      } catch (err) {
        b.textContent = 'Audio failed (retry)';
        b.disabled = false;
        console.warn(err);
      }
      $('screen').focus();
      return;
    }
    audio.setMuted(!audio.userMuted);
    b.textContent = audio.userMuted ? 'Unmute' : 'Mute';
    b.setAttribute('aria-pressed', audio.userMuted ? 'false' : 'true');
    $('screen').focus();
  });
}

async function main() {
  const provider = await getProvider();
  const fs = await new GameFS(provider).init();
  // Game mode (dev only until the boot path is ported): the simulation from level 1's first
  // main-loop head. Without it, the terrain viewer below.
  const params = new URLSearchParams(location.search);
  let mem = null;
  if (params.has('devstate')) mem = await devStartState(fs);
  else if (!params.has('viewer')) return startFlow(fs, provider, params);
  if (mem) {
    const demo = new URLSearchParams(location.search).has('demo');
    const hints = {
            keys: 'M menu, P pause, Ctrl+Q quit the level',
    };
    const game = runGame($('screen'), mem, {
      strict: !demo,
      onDialog: () => { $('hint').textContent = hints.keys; }, // the dialogs are drawn on the canvas
      onExit: () => {
        window.__z.exits = (window.__z.exits || 0) + 1;
        $('hint').textContent = 'The level was left (the dev start state has no front end to return to).';
      },
      onCrash: (c, s) => crashed(c, `after ${s.passes} passes`),
      onError: (err, s) => {
        window.__z.stoppedAt = { pass: s.passes, message: String(err.message || err) };
        fail(`stopped after ${s.passes} passes at an untranslated original path:\n${err.message || err}`);
      },
      onStatus: (s) => {
        window.__z.passes = s.passes;
        if (demo) showRecoveries(s);
      },
    });
    window.__z = { fs, game, mode: demo ? 'demo' : 'game', passes: 0, ready: true };
    soundButton(game.audio);
    $('screen').focus();
    return;
  }
  const level = await loadLevel(fs, 1);
  const options = fs.hasHd('OPTIONS.CFG') ? parseOptions(await fs.hd('OPTIONS.CFG')) : DEFAULT_OPTIONS;
  const fb = new Framebuffer();
  const presenter = new Presenter($('screen'), fb);
  // Level palette: gamma table, then the 15-step fade from black (FUN_0008259c).
  // Rate: the original's main loop (FUN_0009cdf7 once per pass) takes one fade step per pass, and a
  // pass lasts at least 4 ticks of the 70 Hz timer [docs/re/NOTES.md Timing]: one step per 4 / 70 s
  // of host time, not per animation frame (the game itself runs the real fade state machine).
  const PASS_MS = (4 * 1000) / 70;
  const fader = new PaletteFader();
  fader.fadeTo(applyGamma(level.pal, gammaTable(options.gamma)), 15);
  // Initial view observed in DOSBox for level 1 (scroll 208,924; docs/evidence/level1-terrain.md).
  const view = { x: 208, y: 924 };
  const maxX = level.map.width * 16 - 544;
  const maxY = level.map.height * 16 - 368;
  const redraw = () => {
    drawTerrain(fb, level.map, level.blk, view.x, view.y);
    presenter.present();
  };
  redraw();
  let fadeLast = null;
  const fadeTick = (now) => {
    if (fadeLast === null) fadeLast = now;
    if (now - fadeLast >= PASS_MS) {
      fadeLast += PASS_MS * Math.floor((now - fadeLast) / PASS_MS);
      if (!fader.step()) {
        window.__z.fadeDone = true;
        return;
      }
      fb.setPalette6(fader.dac());
      presenter.present();
    }
    requestAnimationFrame(fadeTick);
  };
  requestAnimationFrame(fadeTick);
  // DEBUG view control (not original behaviour): arrow keys move the view 16 px.
  $('screen').addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (!d) return;
    e.preventDefault();
    view.x = Math.max(0, Math.min(maxX, view.x + d[0]));
    view.y = Math.max(0, Math.min(maxY, view.y + d[1]));
    redraw();
  });
  $('screen').focus();
  window.__z = { fs, level, fb, view, redraw, options, fadeDone: false, ready: true };
}

// The game from the user's files: the boot with its films, the menus, the levels. A click
// starts it: browsers allow audio only after a user gesture, and the films have sound [host].
async function startFlow(fs, provider, params) {
  const demo = params.has('demo');
  const status = (t) => { const d = $('diag'); d.hidden = false; d.className = 'info'; d.textContent = t; };
  const files = await bootFiles(fs, provider, status);
  $('diag').hidden = true;
  const audio = new AudioPlayer(files.sound);
  window.__z = { fs, mode: 'start', passes: 0, ready: true };
  $('start').hidden = false;
  await new Promise((resolve) => $('startbtn').addEventListener('click', resolve, { once: true }));
  $('start').hidden = true;
  try {
    await audio.enable();
  } catch (err) {
    console.warn('audio not available:', err);
  }
  const hints = {
    keys: 'M menu, P pause, Ctrl+Q quit the level',
    front: 'Esc skips the films',
  };
  const saves = await savedFiles(); // saved games and options kept in this browser (IndexedDB)
  const game = runFlow($('screen'), {
    saves,
    zedExe: files.zedExe,
    fs: files.sfs,
    sound: files.sound,
    audio,
    strict: !demo,
    onDialog: () => { $('hint').textContent = hints.keys; }, // the dialogs are drawn on the canvas
    onEnded: () => {
      window.__z.ended = true;
      $('hint').textContent = 'The game has ended (Quit to DOS). Reload the page to start again.';
    },
    onCrash: (c, st) => crashed(c, st.session ? `after ${st.session.passes} passes` : 'in the front end'),
    onError: (err, st) => {
      window.__z.stoppedAt = { mode: st.mode, pass: st.session ? st.session.passes : 0, message: String(err.message || err) };
      fail(`stopped (${st.mode === 'stopped' && st.session ? `after ${st.session.passes} passes` : 'in the front end'}) at an untranslated original path:\n${err.message || err}`);
    },
    onStatus: (st) => {
      const z = window.__z;
      const s = st.session;
      z.mode = st.mode === 'level' ? 'game' : st.mode;
      z.passes = s ? s.passes : 0;
      z.exits = st.exits || 0;
      z.restarts = s ? s.restarts || 0 : 0;
      z.frontFrames = st.input.frames;
      // the main menu is up and ready (its hot spot table active, pointer on, fade-in done)
      const m = st.g.m;
      z.menuReady = st.mode === 'front' && m.u32(0x1b10b8 + 0x1fe000 + 0xc) === 0x54307 + 0x20f000 &&
        m.u8(0xfe974 + 0x1fe000) === 1 && m.u16(0x1fc3dc + 0x1fe000) === 0;
      if (st.mode === 'front') $('hint').textContent = s ? 'Main menu' : hints.front;
      if (demo && s) showRecoveries(s);
    },
  });
  window.__z.game = game;
  window.__z.flow = game.state;
  soundButton(audio, true);
  $('screen').focus();
}

attachFullscreen({ wrap: $('screen-wrap'), canvas: $('screen'), button: $('fullscreen') });
main().catch(fail);
