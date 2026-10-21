// Host side of the frame-stepped front end (the boot's publisher picture and films, the menus,
// the way back from a level): DOM-free, driven by the browser layer (src/ui) and the tests.
//
// The translated code yields once per frame (src/game/flow.js) and then waits for that frame
// through g.env.frame (a retrace wait, the swap's tick wait, the film clock). HostInput is that
// frame driver: each frame wait is one 70 Hz tick of host time (the game's 70 Hz callback as a
// Miles timer, miles.gameTick, with the PIT interrupts before it: the mixer plays the film stream
// and the menu music) and delivers the host's mouse and keyboard events queued since the last
// frame wait. FrameRunner resumes the generator while host time is available, so the frame
// waits of the original take as long as on the original [approx: the original's retrace and
// timer are asynchronous; here a frame wait is one tick].
import { gameTick } from '../game/miles.js';
import { keyEvent, mouseEvent } from '../game/input.js';
import { S } from '../game/memory.js';

// the game's 70 Hz callback 0x6e84c is a running Miles timer (timer table 0x1440cc/0x14410c)
function tickRunning(g) {
  for (let o = 0; o < 0x3c; o += 4) {
    if (g.d(0x1440cc + o) === S(0x6e84c) && g.d(0x14410c + o) === 2) return true;
  }
  return false;
}

export class HostInput {
  constructor() {
    this.queue = []; // { mouse: {ax, bx, cx, dx} } | { key: scan }, in order
    this.budget = 0; // host ticks not yet taken by frame waits
    this.frames = 0;
    this.ticks = 0;
    // INT 33h driver state the game programs (functions 4, 7, 8, 0Ch)
    this.mouse = { x: 0, y: 0, xmin: 0, xmax: 0x27f * 8, ymin: 0, ymax: 0xc7 * 8, handler: false, buttons: 0 };
    this.frame = (g) => this.onFrame(g);
    this.int33 = (r) => this.onInt33(r);
  }

  // INT 33h through FUN_0006f339: the answers DOSBox gave (src/game/dos4gw.js dosboxMouse) plus
  // the state the host needs to deliver events: the range and whether the event handler is set
  onInt33(r) {
    const f = r.eax & 0xffff;
    const m = this.mouse;
    if (f === 0) { m.handler = false; return { ...r, eax: 0xffff, ebx: 0xffff }; }
    if (f === 0x24) return { ...r, ebx: 0x0626, ecx: 0x0400 };
    if (f === 4) { m.x = r.ecx & 0xffff; m.y = r.edx & 0xffff; }
    if (f === 7) { m.xmin = r.ecx & 0xffff; m.xmax = r.edx & 0xffff; }
    if (f === 8) { m.ymin = r.ecx & 0xffff; m.ymax = r.edx & 0xffff; }
    if (f === 0xc) m.handler = (r.ecx & 0xffff) !== 0;
    return r;
  }

  addTicks(n) { this.budget += n; }

  // INT 33h event from the host pointer on the 640x400 canvas: the driver position is canvas
  // pixel * 4 (menus: driver / 8 = canvas / 2 = the 320x200 pixel; game: driver / 4), clamped to
  // the range the game set (functions 7, 8). ax = event mask (1 move, 2/4 left down/up, 8/16
  // right down/up), bx = buttons.
  mouseEvent(ax, bx, x, y) {
    const m = this.mouse;
    const cx = Math.max(m.xmin, Math.min(m.xmax, x * 4));
    const dx = Math.max(m.ymin, Math.min(m.ymax, y * 4));
    this.queue.push({ mouse: { ax, bx, cx, dx } });
  }

  // a scan code from the keyboard controller (make code, or break = make | 0x80)
  keyEvent(scan) { this.queue.push({ key: scan & 0xff }); }

  onFrame(g) {
    this.frames++;
    this.budget--;
    if (tickRunning(g)) { gameTick(g); this.ticks++; }
    while (this.queue.length) {
      const e = this.queue[0];
      if (e.key !== undefined) {
        if (g.d(0xf4158) === 0) break; // the INT 9 handler is not installed yet: keep the keys
        keyEvent(g, e.key);
      } else if (this.mouse.handler) {
        this.mouse.x = e.mouse.cx; this.mouse.y = e.mouse.dx; this.mouse.buttons = e.mouse.bx;
        mouseEvent(g, e.mouse);
      } // without an event handler the driver calls nobody
      this.queue.shift();
    }
  }
}

// Runs a frame generator with host time: resume() continues it while the input's budget is
// positive (at most `maxSteps` frames per call, so a host frame stays short); `done` / `value`
// once it returned. Errors (an untranslated path in strict mode) propagate to the caller.
export class FrameRunner {
  constructor(g, frames, input) {
    this.g = g;
    this.it = frames;
    this.input = input;
    this.done = false;
    this.value = undefined;
    this.last = null; // the last yielded wait ('swap', 'retrace', 'film', 'tick')
    this.steps = 0;
  }
  resume(maxSteps = 16) {
    for (let n = 0; n < maxSteps && !this.done && this.input.budget > 0; n++) {
      const b0 = this.input.budget;
      const s = this.it.next();
      this.steps++;
      // a wait that cannot go through the frame driver (g.env.frame unset: the level load and the Ctrl+R restart
      // run so; the loading screen yields per retrace, src/game/screen.js fn88eb2Frames) takes one tick of host time
      if (this.input.budget === b0 && typeof this.g.env.frame !== 'function') this.input.budget--;
      if (s.done) { this.done = true; this.value = s.value; break; }
      this.last = s.value;
    }
    return this.done;
  }
}

// the VGA picture on the 640x400 framebuffer: each 320x200 pixel doubled, the DAC as palette
export function presentVga(fb, vga, dac) {
  const pix = vga.display();
  const out = fb.pixels;
  for (let y = 0; y < 200; y++) {
    const r0 = y * 2 * 640;
    for (let x = 0; x < 320; x++) {
      const p = pix[y * 320 + x];
      const o = r0 + x * 2;
      out[o] = p; out[o + 1] = p; out[o + 640] = p; out[o + 641] = p;
    }
  }
  fb.setPalette6(dac);
  return fb;
}
