// A running game session: the ported simulation (src/game) plus the environment the original
// got from DOS, the hardware and the drivers. DOM-free; the browser layer (src/ui) and the
// tests drive it. All game state lives in the Memory; the session only supplies inputs:
//   - 70 Hz timer ticks (host clock, or a recorded schedule); each brings the Miles PIT
//     interrupts before it (src/game/miles.js: sample mixer positions and done status, XMIDI
//     sequencer and its trigger callback, all ported),
//   - INT 33h mouse driver events (driver coordinates, as the original's callback sees them),
//   - the Miles environment calls (src/game/ail.js: XMIDI API calls, the .DIG driver, the
//     sound card's DMA clock), recorded; their audio outputs (DMA halves, MIDI) go to an
//     optional SoundOutput (src/host/sound.js), which only observes,
//   - optionally a synchronous file layer (SyncFS) for files the game loads during play,
//   - VGA DAC uploads (palette output) and the screen pixels under the pointer.
import { Game } from '../game/core.js';
import { S } from '../game/memory.js';
import '../game/subsys/index.js';
import { runPass } from '../game/pass.js';
import { referenceAudio, installDigDriver } from '../game/ail.js';
import { dosboxLowMemory } from '../game/dos.js';
import { Framebuffer } from '../render/framebuffer.js';
import { MemorySprites, Playfield } from '../render/playfield.js';
import { drawStateFromLoopHead } from '../render/loophead.js';

export const TICK_MS = 1000 / 70; // PIT divisor 0x4295 -> 70 Hz (docs/re/NOTES.md, Timing)

export class Session {
  // mem: Memory at a main-loop head (static 0x14741)
  // strict = false is the demo mode: untranslated original paths are skipped and recorded in
  // g.recoveries (as are Miles calls, answered with 0); the state may then diverge from the
  // original
  constructor(mem, { strict = true, fs = null, sound = null } = {}) {
    this.g = new Game(mem, { strict });
    this.fb = new Framebuffer();
    this.dac = new Uint8Array(768);
    this.pendingTicks = 0;
    this.mouse = [];
    this.audioCalls = [];
    this.passes = 0;
    this.prev = undefined; // see pass()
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
      input: { takeMouseEvents: () => session.mouse.splice(0) },
      audio: recording(sound ? sound.provider(referenceAudio()) : referenceAudio(), session.audioCalls),
      fs,
      lowMemory: dosboxLowMemory(),
      video: {
        setDac: (i, r, gg, b) => { session.dac[i * 3] = r; session.dac[i * 3 + 1] = gg; session.dac[i * 3 + 2] = b; },
        framePixels: (x, y, w, h) => session.pixels(x, y, w, h),
      },
    };
    // driver structure fields the sample library reads (environment values, see ail.js)
    installDigDriver(this.g);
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
    this.mouse.push({ ax, bx, cx: (x * 4) & 0xffff, dx: (y * 4) & 0xffff });
  }

  addTicks(n) {
    this.pendingTicks += n;
  }

  // ticks a pass waits for at least: swap_wait loops until [0xfe96a] > max(1, [0xfe96c])
  ticksPerPass() {
    return Math.max(1, this.g.b(0xfe96c)) + 1;
  }

  pixels(x, y, w, h) {
    const out = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) out[j * w + i] = this.fb.pixels[(y + j) * this.fb.width + x + i];
    }
    return out;
  }

  pass() {
    // facts of this loop head that the next frame's loop-head adapter cannot read from the
    // snapshot (src/render/loophead.js opts.prev): target_aquired's counter, and whether a
    // button press reaches this pass
    this.prev = { fe928: this.g.b(0xfe928), press: this.mouse.some((e) => (e.ax & 0xa) !== 0) };
    const r = runPass(this.g);
    this.passes++;
    return r;
  }

  // the frame drawn during the last pass: the whole 640x400 screen (viewport, control panel and
  // bottom bar, pointer; src/render/playfield.js, panel.js)
  render() {
    const sprites = new MemorySprites(this.g);
    const { mem, ambiguous } = drawStateFromLoopHead(this.g.m, sprites, { prev: this.prev });
    this.ambiguous = ambiguous;
    new Playfield(mem, sprites, { strict: this.g.strict }).render(this.fb);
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
