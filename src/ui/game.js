// In-game browser loop: drives a Session (src/host/session.js) at the original's pace and
// presents the playfield. Strict: an untranslated original path stops the loop with a
// diagnostic (nothing is approximated silently).
import '../game/level.js'; // first: breaks the screen.js -> level.js -> level-ext.js load cycle
import { buildMemory } from '../game/image.js';
import { bootToLevel } from '../game/bootlevel.js';
import { SyncFS } from '../assets/syncfs.js';
import { Session, TICK_MS } from '../host/session.js';
import { Presenter } from '../render/present.js';
import { SoundOutput } from '../host/sound.js';
import { OplMusic } from '../host/music.js';
import { bootAudio } from '../game/boot-input.js';
import { AudioPlayer } from './audio.js';
import { scanCodes } from '../host/keyboard.js';

// The ported boot (program start, films skipped, menu, New Game, level load and start) from
// the user's files: returns the memory at level 1's first main-loop head and the file layer.
// The sound output exists from the start: the boot already talks to the music driver (the
// Miles install's channel resets, the front end's and the level's TIMB lists and MIDI), whose
// state the level then continues with. It renders nothing until the player is enabled.
export async function bootStartState(fs, provider, onProgress) {
  if (onProgress) onProgress('Reading game files...');
  const sfs = await SyncFS.preload(fs, provider);
  const sound = new SoundOutput();
  sound.music = await musicFor(fs);
  if (onProgress) onProgress('Starting...');
  const g = bootToLevel({ zedExe: await fs.hd('ZED.EXE'), fs: sfs, audio: sound.provider(bootAudio()) });
  return { mem: g.m, sfs, sound, env: g.env };
}

// the reference setup's music driver and its timbre bank from the user's install (read as
// data: src/host/sbpro2.js translates the driver); null without them (no music)
export async function musicFor(fs) {
  try {
    if (!fs.hasHd('SBPRO2.MDI') || !fs.hasHd('SAMPLE.AD')) return null;
    return new OplMusic(await fs.hd('SBPRO2.MDI'), await fs.hd('SAMPLE.AD'));
  } catch (err) {
    console.warn('music driver not available:', err);
    return null;
  }
}

// Dev comparison (?devstate): the memory at the first main-loop head of level 1 captured in
// DOSBox (served by the Vite dev server from local/, never bundled).
export async function devStartState(fs) {
  const r = await fetch('/__dev/level_start.bin');
  if (!r.ok) return null;
  const { mem } = buildMemory(await fs.hd('ZED.EXE'));
  mem.set(0x2ce000, new Uint8Array(await r.arrayBuffer()));
  return mem;
}

// INT 33h button state for a DOM button mask (left = 1, right = 2)
const driverButtons = (b) => (b & 1) | ((b & 2) ? 2 : 0);

// overlay: an element for the state the port does not draw itself (the dialogs' boxes, the
// front end between two levels); onExit(session, restart) is called when the level was left
export function runGame(canvas, mem, { onError, onStatus, onDialog, onExit, strict = true, fs = null, env = null, sound = new SoundOutput() } = {}) {
  // sound: rendered from the simulation's audio outputs once the player is enabled (a user
  // gesture); until then the output renders nothing
  const audio = new AudioPlayer(sound);
  const session = new Session(mem, { strict, fs, sound, env });
  session.dacFromFadeState();
  const presenter = new Presenter(canvas, session.render());
  presenter.present();

  // pointer -> INT 33h driver events (screen pixel * 4 in game); press/release keep order
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(639, Math.floor((e.clientX - r.left) * 640 / r.width))),
      Math.max(0, Math.min(399, Math.floor((e.clientY - r.top) * 400 / r.height)))];
  };
  let buttons = 0;
  canvas.addEventListener('pointermove', (e) => { const [x, y] = pos(e); session.mouseEvent(1, buttons, x, y); });
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = pos(e);
    buttons = driverButtons(e.buttons);
    session.mouseEvent(e.button === 2 ? 8 : 2, buttons, x, y);
  });
  canvas.addEventListener('pointerup', (e) => {
    const [x, y] = pos(e);
    buttons = driverButtons(e.buttons);
    session.mouseEvent(e.button === 2 ? 16 : 4, buttons, x, y);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // keyboard -> the scan codes of the keyboard controller (INT 9); browser shortcuts on the game
  // keys are suppressed while the canvas has the focus (some, e.g. Ctrl+Q/W, the browser keeps)
  const key = (down) => (e) => {
    const codes = scanCodes(e.code, down);
    if (codes.length === 0) return;
    e.preventDefault();
    for (const c of codes) session.keyEvent(c);
  };
  canvas.addEventListener('keydown', key(true));
  canvas.addEventListener('keyup', key(false));

  // 70 Hz clock: a pass runs once the ticks it waits for have elapsed (swap_wait)
  let last = performance.now();
  let ticks = 0;
  let stopped = false;
  let waiting = false; // the level was left: the front end waits for New Game (restart)
  const frame = (now) => {
    if (stopped || waiting) return;
    ticks += (now - last) / TICK_MS;
    last = now;
    try {
      const need = session.ticksPerPass();
      if (ticks >= need) {
        const n = Math.floor(ticks);
        ticks -= n;
        session.addTicks(n);
        const r = session.pass();
        audio.pump();
        // a dialog (pause, quit confirmation) keeps the last frame on the screen; the port does
        // not draw the dialog boxes (onDialog names the dialog)
        if (r === 'continue') {
          session.render();
          presenter.present();
        }
        if (onDialog) onDialog(session.inDialog ? session.g.dialog || 'dialog' : null, session);
        if (onStatus) onStatus(session);
        if (r === 'exit') {
          waiting = true;
          if (onExit) onExit(session, restart);
          return;
        }
      }
    } catch (err) {
      stopped = true;
      if (onError) onError(err, session);
      return;
    }
    requestAnimationFrame(frame);
  };
  // New Game from the front end (the menu itself is not drawn by the port: the menu runs with the
  // New Game click as soon as it is ready), then the new level's main loop
  const restart = () => {
    try {
      session.restart();
      session.render();
      presenter.present();
    } catch (err) {
      stopped = true;
      if (onError) onError(err, session);
      return;
    }
    waiting = false;
    last = performance.now();
    ticks = 0;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { session, sound, audio, restart, stop: () => { stopped = true; } };
}
