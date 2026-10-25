// A running game session: the ported simulation (src/game) plus the environment the original
// got from DOS, the hardware and the drivers. DOM-free; the browser layer (src/ui) and the
// tests drive it. All game state lives in the Memory; the session only supplies inputs:
//   - 70 Hz timer ticks (host clock, or a recorded schedule); each brings the Miles PIT
//     interrupts before it (src/game/miles.js: sample mixer positions and done status, XMIDI
//     sequencer and its trigger callback, all ported),
//   - INT 33h mouse driver events (driver coordinates, as the original's callback sees them),
//   - keyboard scan codes (the INT 9 handler's input, src/game/input.js keyEvent), delivered with
//     the mouse events in order at the start of the next pass or dialog frame,
//   - the Miles environment calls (src/game/ail.js: XMIDI API calls, the .DIG driver, the
//     sound card's DMA clock), recorded; their audio outputs (DMA halves, MIDI) go to an
//     optional SoundOutput (src/host/sound.js), which only observes,
//   - optionally a synchronous file layer (SyncFS) for files the game loads during play,
//   - VGA DAC uploads (palette output) and the screen pixels under the pointer.
import { Game } from '../game/core.js';
import { S } from '../game/memory.js';
import '../game/subsys/index.js';
import { drive } from '../game/flow.js';
import { GameCrash } from '../game/crash.js';
import { runPass, runModalFrame, ticksPerFrame } from '../game/pass.js';
import { installDigDriver } from '../game/ail.js';
import { bootAudio } from '../game/boot-input.js';
import { restartLevelFrames, levelEndToNextFrames } from '../game/bootlevel.js';
import { dosboxLowMemory } from '../game/dos.js';
import { Framebuffer } from '../render/framebuffer.js';
import { MemorySprites, Playfield } from '../render/playfield.js';
import { drawStateFromLoopHead } from '../render/loophead.js';
import { Svga } from '../game/svga.js';
import { presentVga } from './frontend.js';

export const TICK_MS = 1000 / 70; // PIT divisor 0x4295 -> 70 Hz (docs/re/NOTES.md, Timing)

export class Session {
  // mem: Memory at a main-loop head (static 0x14741)
  // strict = false is the demo mode: untranslated original paths are skipped and recorded in
  // g.recoveries (as are Miles calls, answered with 0); the state may then diverge from the
  // original.
  // env: the environment of the boot that produced `mem` (src/game/bootlevel.js
  // bootEnvironment; its DOS state, video BIOS answers, Miles driver loaders): needed to leave
  // the level and start a new one (restart()); without it those paths stop.
  // svga: model the SVGA video memory (src/game/svga.js): the simulation's drawing code writes
  // the pixels while it runs and render() shows the displayed page (the original's own frame);
  // 'seed' (default with svga) first fills both pages with the loop-head render of `mem` (a
  // snapshot holds no video memory) [approx: the back page's undrawn areas], 'empty' leaves
  // them black (as the oracle's model starts). Without it render() draws the frame from the
  // loop-head state (src/render/loophead.js, the DOSBox snapshot tests).
  constructor(mem, { strict = true, fs = null, sound = null, env = null, svga = null } = {}) {
    this.g = new Game(mem, { strict });
    this.fb = new Framebuffer();
    this.dac = new Uint8Array(768);
    this.pendingTicks = 0;
    this.mouse = []; // pending driver events, in order: { mouse: {ax, bx, cx, dx} } | { key: scan }
    this.exit = null; // set when the level was left (see restart())
    this.crash = null; // set when the original game itself dies here (src/game/crash.js GameCrash: the fatal error screen), pass() returns 'crash'
    this.audioCalls = [];
    this.passes = 0;
    this.prev = undefined; // see pass()
    // what the pass draws straight onto the draw page (the building panel; Draw { screen: true },
    // src/game/subsys/draw.js): a 640x400 layer, 0xffff = not drawn, composed by render()
    this.overlay = { width: 640, height: 400, pixels: new Uint16Array(640 * 400).fill(0xffff) };
    const session = this;
    this.g.env = {
      timing: {
        // all ticks of a pass are applied at swap_wait (approximation: the original takes
        // them asynchronously; see src/game/subsys/frame.js)
        ticksBefore: () => 0,
        ticksElapsed: () => {
          const n = session.pendingTicks;
          session.pendingTicks = 0;
          return n;
        },
      },
      input: { takeEvents: () => session.takeEvents() },
      // bootAudio: the reference Miles answers plus the driver loaders a restart needs
      audio: recording(sound ? sound.provider(bootAudio()) : bootAudio(), session.audioCalls),
      fs,
      lowMemory: dosboxLowMemory(),
      video: {
        setDac: (i, r, gg, b) => { session.dac[i * 3] = r; session.dac[i * 3 + 1] = gg; session.dac[i * 3 + 2] = b; },
        framePixels: (x, y, w, h) => session.pixels(x, y, w, h),
        // the dialogs draw onto the draw page of a two-page model (FUN_0003dc2c copied the
        // displayed page there: env.video.pageCopy); else the pass's layer
        screen: () => (session.pages ? session.pages.get(session.g.d(0x131365)) : session.overlay),
        pageCopy: () => session.enterPages(),
        // swap_wait of a main-loop pass (src/game/subsys/frame.js): render the frame from the
        // state at the swap, before the tail's input commands (deselect, menu, ...) run
        // (a rendering failure does not stop the simulation: render() reports it)
        frameDone: () => {
          if (session.svga) return; // the model holds the frame
          try { session.renderNow(); session.renderError = null; } catch (e) { session.renderError = e; }
          session.rendered = true;
        },
      },
    };
    if (env) {
      const keep = this.g.env;
      this.g.env = { ...env, ...keep, fs: fs || env.fs, video: { ...env.video, ...keep.video } };
      delete this.g.env.frame; // frame waits in the level: the swap model (src/game/subsys/frame.js)
      // the boot environment's DAC (src/game/bootlevel.js) follows the uploads too: the front
      // end after the level (VGA model, src/game/vga.js) is presented with it
      const dac = env.video && env.video.dac;
      if (dac) {
        const set = this.g.env.video.setDac;
        this.g.env.video.setDac = (i, r, gg, b) => { set(i, r, gg, b); dac[i * 3] = r; dac[i * 3 + 1] = gg; dac[i * 3 + 2] = b; };
      }
    }
    // INT 33h through FUN_0006f339: function 4 (set the pointer position; the right-button drag scroll
    // warps it to the centre and back) re-bases the host pointer; every other function is the boot
    // environment's answer [host]
    this.drv = { ox: 0, oy: 0, lx: 0, ly: 0 }; // host pointer -> driver position offset (canvas px)
    this.bootInt33 = this.g.env.mouse ? this.g.env.mouse.int33 : null;
    this.g.env.mouse = { int33: (r) => session.int33(r) };
    // driver structure fields the sample library reads (environment values, see ail.js)
    installDigDriver(this.g);
    if (svga) {
      const sv = (this.svga = new Svga());
      this.g.env.video.svga = sv;
      sv.start = (this.g.d(0x131369) << 16) >>> 0; // the displayed page at a loop head (0x3c416)
      if (svga !== 'empty') {
        this.render(true);
        sv.fill(this.g.d(0x131369), this.fb.pixels);
        sv.fill(this.g.d(0x131365), this.fb.pixels);
      }
    }
  }

  // DAC as left by the level-start fade: cur (9.7 fixed point) >> 7 for 256 x 3 components
  // in the fade state 0x1fb7dc (12 bytes per colour) [obs: equal to the captured DAC at
  // select_move loop head 200, all 768 values].
  dacFromFadeState() {
    const m = this.g.m;
    for (let i = 0; i < 256; i++) {
      for (let c = 0; c < 3; c++) this.dac[i * 3 + c] = (m.u16(S(0x1fb7dc) + i * 12 + c * 2) >> 7) & 0x3f;
    }
  }

  // INT 33h event: ax = event mask (1 move, 2 left down, 4 left up, 8 right down, 16 right
  // up), bx = buttons, cx/dx = driver coordinates (in game: screen pixels * 4)
  mouseEvent(ax, bx, x, y) {
    const d = this.drv;
    d.lx = x;
    d.ly = y;
    // a free pointer move outside a drag scroll (0xfe97b) re-bases to the host pointer
    if (bx === 0 && ax === 1 && this.g.b(0xfe97b) === 0) { d.ox = 0; d.oy = 0; }
    this.driverEvent(ax, bx, Math.max(0, Math.min(0x9f8, (x + d.ox) * 4)), Math.max(0, Math.min(0x638, (y + d.oy) * 4)));
  }

  // The events one pass applies. With holdReleases (the browser host) a button release stays
  // queued for the next pass when its press is delivered in the same batch: the original polls
  // the button state at the loop head (0xfe968), so a click shorter than a pass would be lost
  // (a press and its release within one 57 ms pass; a human click lasts 60..150 ms) [host].
  takeEvents() {
    if (!this.holdReleases) return this.mouse.splice(0);
    const down = new Set();
    let n = 0;
    for (; n < this.mouse.length; n++) {
      const m = this.mouse[n].mouse;
      if (!m) continue;
      if (m.ax & 2) down.add('L');
      if (m.ax & 8) down.add('R');
      if (m.ax & 4 && down.has('L')) break;
      if (m.ax & 0x10 && down.has('R')) break;
    }
    return this.mouse.splice(0, n);
  }

  // a driver event as the original's callback 0x11ec3 receives it (driver units)
  driverEvent(ax, bx, cx, dx) {
    this.mouse.push({ mouse: { ax, bx, cx: cx & 0xffff, dx: dx & 0xffff } });
  }

  // INT 33h/4 (set position, driver units): the host pointer now stands at that position
  int33(r) {
    if ((r.eax & 0xffff) === 4) {
      const d = this.drv;
      d.ox = ((r.ecx & 0xffff) >> 2) - d.lx;
      d.oy = ((r.edx & 0xffff) >> 2) - d.ly;
    }
    return this.bootInt33 ? this.bootInt33(r) : r;
  }

  // a scan code from the keyboard controller (make code, or break code = make | 0x80)
  keyEvent(scan) {
    this.mouse.push({ key: scan & 0xff });
  }

  addTicks(n) {
    this.pendingTicks += n;
  }

  // ticks a pass (or a dialog frame) waits for at least: swap_wait loops until [0xfe96a] >
  // max(1, AL), AL = [0xfe96c] in the main loop, the dialog's own value in a dialog
  ticksPerPass() {
    return ticksPerFrame(this.g);
  }

  // a dialog of the tail (pause, quit confirmation) is waiting for frames
  get inDialog() {
    return !!this.g.modal;
  }

  pixels(x, y, w, h) {
    const out = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) out[j * w + i] = this.fb.pixels[(y + j) * this.fb.width + x + i];
    }
    return out;
  }

  // One main-loop pass, or one frame of a dialog. Returns 'continue', 'modal' (a dialog waits
  // for frames), 'exit' (the level was left: this.exit; restart() starts a new one) or
  // 'levelend' (the game ended the level: levelEndFrames() continues).
  pass() {
    if (this.crash) throw new Error('the game crashed (as the original does): ' + this.crash.message);
    if (this.exit) throw new Error('the level was left: restart() first');
    if (this.levelEnd) throw new Error('the level ended: levelEndFrames() first');
    if (this.g.modal) {
      this.rendered = false;
      let r;
      try {
        r = runModalFrame(this.g);
      } catch (e) {
        return this.crashed(e);
      }
      this.dialogFrames = (this.dialogFrames || 0) + 1;
      return this.result(r);
    }
    // facts of this loop head that the next frame's loop-head adapter cannot read from the
    // snapshot (src/render/loophead.js opts.prev): target_aquired's counter, and whether a
    // button press reaches this pass
    this.prev = { fe928: this.g.b(0xfe928), press: this.mouse.some((e) => e.mouse && (e.mouse.ax & 0xa) !== 0) };
    this.overlay.pixels.fill(0xffff);
    this.pages = null; // back in the game: the frames come from the renderer again
    this.g.drawn = {}; // facts of the drawing the renderer cannot take from the loop head
    this.rendered = false;
    this.inPass = true;
    let r;
    try {
      r = runPass(this.g);
    } catch (e) {
      return this.crashed(e);
    } finally {
      this.inPass = false;
    }
    this.passes++;
    return this.result(r);
  }

  // the original dies here: the outcome is the fatal error screen (GameCrash.cells / lines / text), the simulation stops
  crashed(e) {
    if (!(e instanceof GameCrash)) throw e;
    this.crash = e;
    return 'crash';
  }

  result(r) {
    if (typeof r === 'object' && r !== null && r.exit !== undefined) {
      this.exit = r;
      return 'exit';
    }
    if (typeof r === 'object' && r !== null && r.levelEnd !== undefined) {
      this.levelEnd = r;
      return 'levelend';
    }
    return r;
  }

  // After 'levelend' (the game ended the level: a fort was taken): 0x1a3a5 with its films, the
  // results screen or the mission report, then the next level (or the same one after a defeat),
  // or the front end (src/game/bootlevel.js levelEndToNextFrames), frame-stepped with the frame
  // driver opts.input (default: none, the waits do not stop). Returns the level number set up
  // (the session continues at its first loop head), 'quit', or null.
  *levelEndFrames(opts = {}) {
    if (!this.levelEnd) throw new Error('levelEndFrames: the level did not end');
    this.levelEnd = null;
    this.pendingTicks = 0;
    this.mouse.length = 0;
    this.prev = undefined;
    const level = yield* levelEndToNextFrames(this.g, opts);
    if (typeof level !== 'number') return level;
    this.levelsEnded = (this.levelsEnded || 0) + 1;
    this.dacFromFadeState();
    return level;
  }

  // After 'exit': the teardown, the front end (default input: New Game as soon as the menu is
  // ready) and the level set-up (src/game/bootlevel.js restartLevel); the session continues at
  // the new level's first loop head. Returns the level number.
  restart(opts) {
    return drive(this.restartFrames(opts));
  }

  // the same, frame-stepped (src/game/flow.js): the teardown, the front end (menus, input from
  // opts.input, e.g. src/host/frontend.js HostInput) and the level set-up; returns the level
  // number, or what the front end returned instead of starting a level
  *restartFrames(opts) {
    if (!this.exit) throw new Error('restart: the level was not left');
    const exit = this.exit;
    this.exit = null;
    this.pendingTicks = 0;
    this.mouse.length = 0;
    this.prev = undefined;
    const level = yield* restartLevelFrames(this.g, exit, opts);
    if (level === 'quit') return level; // Quit to Dos in the menu: the program ended
    this.restarts = (this.restarts || 0) + 1;
    this.dacFromFadeState();
    return level;
  }

  // the frame drawn during the last pass: the whole 640x400 screen (viewport, control panel and
  // bottom bar, pointer; src/render/playfield.js, panel.js)
  render(fromState = false) {
    // VGA mode (SVGA Off): the level draws into the VGA model (src/game/vga.js, mode X, 320x200),
    // shown doubled on the 640x400 framebuffer as in the front end
    const vga = this.g.env.video && this.g.env.video.vga;
    // the DAC of VGA mode: every upload path (the fades' setDac, the front end's port writes in screen.js dacWrite) ends in env.video.dac
    if (!fromState && vga && this.g.b(0xff352) === 0) return presentVga(this.fb, vga, this.g.env.video.dac || this.dac);
    if (this.svga && !fromState) { // the SVGA model: the displayed page
      this.svga.display(this.fb.pixels);
      this.fb.setPalette6(this.g.env.video.dac || this.dac);
      return this.fb;
    }
    if (fromState) return this.renderNow();
    if (this.pages && !this.inPass) return this.renderPages();
    if (this.rendered) { // rendered at the pass's swap_wait
      if (this.renderError) throw this.renderError;
      return this.fb;
    }
    return this.renderNow();
  }

  // A dialog started (FUN_0003dc2c copied the displayed page to the draw page): both SVGA pages
  // (banks [0x131365] / [0x131369]) hold the last frame without the pointer (the save-under
  // restore erased it first); the dialogs draw onto the draw page, swap_wait flips them.
  enterPages() {
    if (this.svga) { // the model's pages are the pages: the draw page gets the displayed one
      const v = this.svga.vram, a = (this.g.d(0x131365) << 16) >>> 0, d = (this.g.d(0x131369) << 16) >>> 0;
      v.copyWithin(a, d, d + 256000);
      return;
    }
    if (this.pages) {
      const disp = this.pages.get(this.g.d(0x131369));
      if (disp) this.pages.get(this.g.d(0x131365)).pixels.set(disp.pixels);
      return;
    }
    const plain = this.framePlain || this.fb.pixels;
    const page = () => { const f = new Framebuffer(); f.pixels.set(plain.subarray(0, f.pixels.length)); return f; };
    this.pages = new Map([[this.g.d(0x131365), page()], [this.g.d(0x131369), page()]]);
  }

  // a dialog frame: the displayed page and the pointer swap_wait drew on it
  renderPages() {
    const disp = this.pages.get(this.g.d(0x131369));
    if (disp) this.fb.pixels.set(disp.pixels);
    const pf = new Playfield(this.g.m, new MemorySprites(this.g), { strict: this.g.strict });
    pf.initState();
    pf.drawCursor(this.fb);
    this.fb.setPalette6(this.dac);
    return this.fb;
  }

  renderNow() {
    const sprites = new MemorySprites(this.g);
    const { mem, ambiguous } = drawStateFromLoopHead(this.g.m, sprites, { prev: this.prev, drawn: this.g.drawn });
    this.ambiguous = ambiguous;
    const pf = new Playfield(mem, sprites, { strict: this.g.strict });
    pf.overlay = this.passes > 0 || this.inPass ? this.overlay.pixels : null;
    pf.drawn = this.g.drawn;
    pf.beforeCursor = (fb) => { (this.framePlain || (this.framePlain = new Uint8Array(fb.pixels.length))).set(fb.pixels); };
    // the last pass's recorded building drawing; before the first pass none (the level start's
    // first frame) [approx: the frame shown before pass 0 has no buildings of these types]
    pf.buildingDraws = this.g.buildingDraws || new Map();
    pf.fxDraws = this.g.fxDraws || null; // the pass's effect draws (src/game/subsys/draw.js)
    pf.render(this.fb);
    this.fb.setPalette6(this.dac);
    return this.fb;
  }
}

// wrap an audio provider so every Miles environment call is recorded, except the
// DMA clock's 200 Hz queries and the audio output streams
const UNRECORDED = new Set(['pitInterrupt', 'dmaHalf', 'dmaPosition', 'dmaWrite', 'midiMessage', 'midiSysex']);
function recording(provider, log) {
  const out = {};
  for (const [k, f] of Object.entries(provider)) {
    out[k] = UNRECORDED.has(k) ? f : (...args) => { log.push([k, ...args]); return f(...args); };
  }
  return out;
}
