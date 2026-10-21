// In-game browser loop: drives a Session (src/host/session.js) at the original's pace and
// presents the playfield. Strict: an untranslated original path stops the loop with a
// diagnostic (nothing is approximated silently).
import '../game/level.js'; // first: breaks the screen.js -> level.js -> level-ext.js load cycle
import { buildMemory } from '../game/image.js';
import { startBoot } from '../game/bootlevel.js';
import { levelEndFilmFiles } from '../game/levelend.js';
import { Vga } from '../game/vga.js';
import { HostInput, FrameRunner, presentVga } from '../host/frontend.js';
import { Framebuffer } from '../render/framebuffer.js';
import { SyncFS } from '../assets/syncfs.js';
import { Session, TICK_MS } from '../host/session.js';
import { Presenter } from '../render/present.js';
import { SoundOutput } from '../host/sound.js';
import { OplMusic } from '../host/music.js';
import { bootAudio } from '../game/boot-input.js';
import { AudioPlayer } from './audio.js';
import { scanCodes } from '../host/keyboard.js';

// The user's files for the ported boot: the preloaded file layer, the sound output (it exists
// from the start: the boot already talks to the music driver, the Miles install's channel
// resets, the front end's and the level's TIMB lists and MIDI, whose state the level then
// continues with; it renders nothing until the player is enabled) and ZED.EXE.
export async function bootFiles(fs, provider, onProgress) {
  if (onProgress) onProgress('Reading game files...');
  const sfs = await SyncFS.preload(fs, provider);
  const sound = new SoundOutput();
  sound.music = await musicFor(fs);
  return { sfs, sound, zedExe: await fs.hd('ZED.EXE') };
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

// onDialog(name) names the dialog running (pause, quit, menu) or null; onExit(session, restart) is called when the level was left
export function runGame(canvas, mem, { onError, onStatus, onDialog, onExit, strict = true, fs = null, env = null, sound = new SoundOutput() } = {}) {
  // sound: rendered from the simulation's audio outputs once the player is enabled (a user
  // gesture); until then the output renders nothing
  const audio = new AudioPlayer(sound);
  const session = new Session(mem, { strict, fs, sound, env, svga: 'seed' }); // a captured start: the first frame from its state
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
        // a dialog frame (pause, quit confirmation, in-game menu) shows the page the dialog drew
        // (src/host/session.js renderPages); onDialog names the dialog
        if (r === 'continue' || r === 'modal') {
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
        if (r === 'levelend') { // the level end runs with the front end (runFlow), not here
          stopped = true;
          if (onError) onError(new Error('the level ended (a fort was taken): the results screen runs in the full game flow'), session);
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

// The whole game as the original runs it: the boot (publisher picture, films), the menus, the
// level, and back to the menus after leaving it. The front end runs frame-stepped
// (src/host/frontend.js: HostInput takes the host's time and input at the original's frame
// waits) and is presented from the VGA model (src/game/vga.js, 320x200 doubled on the 640x400
// canvas); the level runs in a Session as in runGame. `audio` must be enabled from a user
// gesture before (the films' sound). Callbacks: onError(err, state), onStatus(state),
// onDialog(name), onEnded(state) when the program ended (Quit to DOS).
export function runFlow(canvas, { zedExe, fs, sound, audio, strict = true, saves = null, onError, onStatus, onDialog, onEnded } = {}) {
  const input = new HostInput();
  const vga = new Vga();
  // saves (src/ui/saves.js): the files kept in the browser and the store for written ones
  const { g, frames } = startBoot({ zedExe, fs, audio: sound.provider(bootAudio()), video: { vga }, input, saves,
    mouse: { int33: input.int33 }, strict });
  const fb = new Framebuffer();
  const presenter = new Presenter(canvas, fb);
  const state = { mode: 'front', g, vga, input, session: null, runner: new FrameRunner(g, frames, input), level: null,
    frontFrames: 0, ended: null };

  // pointer -> INT 33h driver events (canvas pixel * 4, src/host/frontend.js); press/release keep order
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(639, Math.floor((e.clientX - r.left) * 640 / r.width))),
      Math.max(0, Math.min(399, Math.floor((e.clientY - r.top) * 400 / r.height)))];
  };
  const target = () => (state.mode === 'level' ? state.session : input);
  let buttons = 0;
  canvas.addEventListener('pointermove', (e) => { const [x, y] = pos(e); target().mouseEvent(1, buttons, x, y); });
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = pos(e);
    buttons = driverButtons(e.buttons);
    target().mouseEvent(e.button === 2 ? 8 : 2, buttons, x, y);
  });
  canvas.addEventListener('pointerup', (e) => {
    const [x, y] = pos(e);
    buttons = driverButtons(e.buttons);
    target().mouseEvent(e.button === 2 ? 16 : 4, buttons, x, y);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const key = (down) => (e) => {
    const codes = scanCodes(e.code, down);
    if (codes.length === 0) return;
    e.preventDefault();
    for (const c of codes) target().keyEvent(c);
  };
  canvas.addEventListener('keydown', key(true));
  canvas.addEventListener('keyup', key(false));

  // the front end finished: a level number (the level is set up) or the end of the program
  const frontDone = (value) => {
    if (typeof value !== 'number') {
      state.mode = 'ended';
      state.ended = value;
      if (onEnded) onEnded(state);
      return;
    }
    state.level = value;
    if (!state.session) {
      state.session = new Session(g.m, { strict, fs, sound, env: g.env, svga: 'empty' });
      state.session.dacFromFadeState();
    }
    state.mode = 'level';
    state.session.render();
    presenter.fb = state.session.fb;
    presenter.present();
  };

  let last = performance.now();
  let ticks = 0;
  const frame = (now) => {
    if (state.mode === 'stopped' || state.mode === 'ended') return;
    ticks += (now - last) / TICK_MS;
    last = now;
    if (ticks > 12) ticks = 12; // a hidden tab: no catch-up burst
    try {
      if (state.mode === 'front') {
        const n = Math.floor(ticks);
        ticks -= n;
        input.addTicks(n);
        if (input.budget > 4) input.budget = 4;
        if (state.loading) { requestAnimationFrame(frame); return; }
        state.runner.resume();
        state.frontFrames = input.frames;
        audio.pump();
        if (state.session && !vga.active) { // the hardware shows the SVGA mode: the level's pages (the fades of leaving or restarting a level)
          state.session.render();
          presenter.fb = state.session.fb;
        } else {
          presenter.fb = fb;
          presentVga(fb, vga, g.env.video.dac);
        }
        presenter.present();
        if (state.runner.done) frontDone(state.runner.value);
      } else if (state.mode === 'level') {
        const s = state.session;
        const need = s.ticksPerPass();
        if (ticks >= need) {
          const n = Math.floor(ticks);
          ticks -= n;
          s.addTicks(n);
          const r = s.pass();
          audio.pump();
          if (r === 'continue' || r === 'modal') {
            s.render();
            presenter.present();
          }
          if (onDialog) onDialog(s.inDialog ? s.g.dialog || 'dialog' : null, s);
          if (r === 'exit') { // back to the front end: teardown, menus, the next level (Ctrl+R: fade, the level loaded again)
            state.exits = (state.exits || 0) + 1;
            state.mode = 'front';
            input.queue.length = 0;
            input.budget = 0;
            state.runner = new FrameRunner(s.g, s.restartFrames({ input }), input);
            if (onDialog) onDialog(null, s);
          }
          if (r === 'levelend') { // a fort was taken: films, results / mission report, next level
            state.levelEnds = (state.levelEnds || 0) + 1;
            state.mode = 'front';
            input.queue.length = 0;
            input.budget = 0;
            // the films of this level end are fetched first (the file layer is synchronous)
            const run = () => { state.runner = new FrameRunner(s.g, s.levelEndFrames({ input }), input); state.loading = false; };
            state.loading = true;
            state.runner = null;
            fs.loadCutscenes(levelEndFilmFiles(s.g)).then(run, (err) => { state.mode = 'stopped'; if (onError) onError(err, state); });
            if (onDialog) onDialog(null, s);
          }
        }
      }
      if (onStatus) onStatus(state);
    } catch (err) {
      state.mode = 'stopped';
      if (onError) onError(err, state);
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { state, sound, audio, get session() { return state.session; }, stop: () => { state.mode = 'stopped'; } };
}
