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
import { devStartState, bootStartState, runGame } from './game.js';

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
function soundButton(audio) {
  const b = $('sound');
  $('controls').hidden = false;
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
  let sfs = null;
  let sound;
  let env = null;
  if (params.has('devstate')) mem = await devStartState(fs);
  else if (!params.has('viewer')) {
    const status = (t) => { const d = $('diag'); d.hidden = false; d.className = 'info'; d.textContent = t; };
    ({ mem, sfs, sound, env } = await bootStartState(fs, provider, status));
    $('diag').hidden = true;
  }
  if (mem) {
    const demo = new URLSearchParams(location.search).has('demo');
    const hints = {
      quit: 'Quit the level? Enter = yes, Esc = no',
      pause: 'Paused: P = continue, Q = quit the level',
      dialog: 'In-game dialog',
      keys: 'P pause, Ctrl+Q or P then Q: quit the level',
    };
    const game = runGame($('screen'), mem, {
      strict: !demo,
      fs: sfs,
      env,
      sound,
      onDialog: (d) => { $('hint').textContent = d ? hints[d] || hints.dialog : hints.keys; },
      onExit: (s, restart) => {
        window.__z.exits = (window.__z.exits || 0) + 1;
        $('hint').textContent = '';
        $('menu').hidden = false;
        $('newgame').onclick = () => {
          $('menu').hidden = true;
          restart();
          window.__z.restarts = (window.__z.restarts || 0) + 1;
          $('screen').focus();
        };
        $('newgame').focus();
      },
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
  // TIMING APPROXIMATE: one fade step per animation frame until the main loop is ported.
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
  const fadeTick = () => {
    if (fader.step()) {
      fb.setPalette6(fader.dac());
      presenter.present();
      requestAnimationFrame(fadeTick);
    } else {
      window.__z.fadeDone = true;
    }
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

main().catch(fail);
