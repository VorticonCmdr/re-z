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
import { attachInput } from './input.js';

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


// onDialog(name) names the dialog running (pause, quit, menu) or null; onExit(session, restart) is called when the level was left
export function runGame(canvas, mem, { onError, onCrash, onStatus, onDialog, onExit, strict = true, fs = null, env = null, sound = new SoundOutput() } = {}) {
  // sound: rendered from the simulation's audio outputs once the player is enabled (a user
  // gesture); until then the output renders nothing
  const audio = new AudioPlayer(sound);
  const session = new Session(mem, { strict, fs, sound, env, svga: 'seed' }); // a captured start: the first frame from its state
  session.dacFromFadeState();
  const presenter = new Presenter(canvas, session.render());
  presenter.present();

  // pointer and keyboard -> INT 33h / INT 9 (src/ui/input.js); the host holds a release back one
  // pass when its press came in the same batch
  session.holdReleases = true;
  attachInput(canvas, () => session);

  // 70 Hz clock: a pass runs once the ticks it waits for have elapsed (swap_wait)
  let last = performance.now();
  let ticks = 0;
  let stopped = false;
  let waiting = false; // the level was left: the front end waits for New Game (restart)
  const frame = (now) => {
    if (stopped || waiting) return;
    ticks += (now - last) / TICK_MS;
    last = now;
    if (ticks > 12) ticks = 12; // a hidden tab or a slow frame: no catch-up burst
    try {
      // The original waits for [0xfe96a] > max(1, AL) ticks in every pass (4 in the reference runs): a
      // pass takes exactly `need` ticks of host time, and a host frame that finds more ticks than that
      // runs the next pass too (at most 3, no catch-up burst), so the game runs at 70 / need passes a
      // second whatever the display rate is [host].
      let r = null;
      for (let n = 0; n < 3; n++) {
        const need = session.ticksPerPass();
        if (ticks < need) break;
        ticks -= need;
        session.addTicks(need);
        r = session.pass();
        audio.pump();
        if (r !== 'continue') break;
      }
      if (r !== null) {
        // a dialog frame (pause, quit confirmation, in-game menu) shows the page the dialog drew
        // (src/host/session.js renderPages); onDialog names the dialog
        if (r === 'continue' || r === 'modal') {
          session.render();
          presenter.present();
        }
        if (onDialog) onDialog(session.inDialog ? session.g.dialog || 'dialog' : null, session);
        if (onStatus) onStatus(session);
        if (r === 'crash') { // the original game dies here (src/game/crash.js): its fatal error screen is the outcome, the simulation stops
          stopped = true;
          if (onCrash) onCrash(session.crash, session);
          else if (onError) onError(session.crash, session);
          return;
        }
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
      if (err && err.name === 'GameCrash' && onCrash) onCrash(err, session);
      else if (onError) onError(err, session);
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
export function runFlow(canvas, { zedExe, fs, sound, audio, strict = true, saves = null, onError, onCrash, onStatus, onDialog, onEnded } = {}) {
  const input = new HostInput();
  const vga = new Vga();
  // saves (src/ui/saves.js): the files kept in the browser and the store for written ones
  const { g, frames } = startBoot({ zedExe, fs, audio: sound.provider(bootAudio()), video: { vga }, input, saves,
    mouse: { int33: input.int33 }, strict });
  const fb = new Framebuffer();
  const presenter = new Presenter(canvas, fb);
  const state = { mode: 'front', g, vga, input, session: null, runner: new FrameRunner(g, frames, input), level: null,
    frontFrames: 0, ended: null };

  const target = () => (state.mode === 'level' ? state.session : input);
  attachInput(canvas, target);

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
      state.session.holdReleases = true;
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
        let r = null;
        for (let n = 0; n < 3; n++) { // see runGame: exactly `need` ticks per pass, up to 3 passes a frame
          const need = s.ticksPerPass();
          if (ticks < need) break;
          ticks -= need;
          s.addTicks(need);
          r = s.pass();
          audio.pump();
          if (r !== 'continue') break;
        }
        if (r !== null) {
          if (r === 'continue' || r === 'modal') {
            s.render();
            presenter.present();
          }
          if (onDialog) onDialog(s.inDialog ? s.g.dialog || 'dialog' : null, s);
          if (r === 'crash') { // the original game dies here: its fatal error screen is shown, the simulation stops
            state.mode = 'stopped';
            state.crash = s.crash;
            if (onCrash) onCrash(s.crash, state); else if (onError) onError(s.crash, state);
            return;
          }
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
      if (err && err.name === 'GameCrash') state.crash = err;
      if (err && err.name === 'GameCrash' && onCrash) onCrash(err, state);
      else if (onError) onError(err, state);
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { state, sound, audio, get session() { return state.session; }, stop: () => { state.mode = 'stopped'; } };
}
