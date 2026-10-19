// The Miles timer interrupt and the digital sample service, linked into ZED.EXE (static
// addresses). Evidence and the model's limits: docs/re/NOTES.md "Miles timer interrupt,
// sample playback and XMIDI service".
//
// The PIT does not run at 70 Hz: the Miles timer service (ISR 0xac376) programs it for its
// fastest timer and keeps one accumulator per registered timer. In the reference setup
// [obs: r260 timer table 0x1440cc..0x14420c]:
//   slot 0: DIG service 0xadd10, 5000 us (200 Hz), data = HDIGDRIVER 0x19f1b8
//   slot 1: XMIDI service 0xb0cc0, 8333 us (120 Hz), data = HMDIDRIVER 0x19f430
//   slot 2: the game's timer callback 0x6e84c, 14285 us (70 Hz)
//   slot 15: the BIOS clock chain, 54925 us
// and the PIT period [0x14425a] = 5000 us. Every PIT interrupt adds the period to each
// accumulator; a timer whose accumulator reaches its period runs once. The 70 Hz game tick is
// therefore a fixed subsequence of the PIT interrupts, and the services between two game
// ticks follow from the accumulators in memory [obs: r260, the PIT count derived from slot 1
// and slot 2 agrees at all 31 checkpoints, and the XMIDI interval counter +0x34 advances by
// exactly the number of slot-1 periods].
//
// gameTick(g) replaces a bare call of the timer callback: it delivers PIT interrupts until one
// of them has run the 70 Hz callback. PIT interrupts that fall after the last game tick before
// a step are delivered with the next tick, unless the environment names them (pitBefore in
// src/game/pass.js); the schedule of a run capture records game ticks only.
import { timerTick } from './timer.js';
import { mdiService } from './xmidi.js';
import './sound.js'; // registers the XMIDI trigger callback FUN_0002314e

const TIMER_CB = 0x1440cc; // 16 callback addresses (live)
const TIMER_STATUS = 0x14410c; // 2 = running
const TIMER_ACC = 0x14414c; // accumulated microseconds
const TIMER_PERIOD = 0x14418c; // period in microseconds
const TIMER_PENDING = 0x1441cc; // callbacks due
const TIMER_DATA = 0x14420c; // callback argument
const PIT_US = 0x14425a; // microseconds per PIT interrupt
const ISR_BUSY = 0x14425e;
const API_LOCK = 0x144262; // > 0 while the AIL API holds the lock: callbacks wait
const BIOS_PENDING = 0x144208; // slot 15: chained to the BIOS clock interrupt

const TICK_CB = 0x6e84c;
const HS_SIZE = 0x894;

const CALLBACKS = new Map([
  [0xadd10, (g, data) => digService(g, data)],
  [0xb0cc0, (g, data) => mdiService(g, data)],
  [TICK_CB, (g) => timerTick(g)],
]);

// One PIT interrupt of the Miles timer ISR 0xac376. Returns the number of 70 Hz game ticks
// (callback 0x6e84c) it ran.
export function pitInterrupt(g) {
  if (g.d(ISR_BUSY) !== 0) g.unsupported(0xac37e, 'timer ISR re-entered');
  const us = g.d(PIT_US);
  const audio = g.env && g.env.audio;
  // the sound card keeps playing: the environment's DMA clock advances with the time
  if (audio && typeof audio.pitInterrupt === 'function') audio.pitInterrupt(us);
  for (let i = 0; i < 16; i++) {
    const o = i * 4;
    if (g.d(TIMER_STATUS + o) !== 2) continue;
    let a = (g.d(TIMER_ACC + o) + us) >>> 0;
    if (a >= g.d(TIMER_PERIOD + o)) {
      a = (a - g.d(TIMER_PERIOD + o)) >>> 0;
      g.setd(TIMER_PENDING + o, g.d(TIMER_PENDING + o) + 1);
    }
    g.setd(TIMER_ACC + o, a);
  }
  // EOI, STI; with the API lock held the callbacks stay pending (0xac3fe)
  if ((g.d(API_LOCK) | 0) > 0) g.unsupported(0xac405, 'PIT interrupt while the AIL API lock is held');
  let ticks = 0;
  for (let i = 0; i < 15; i++) {
    const o = i * 4;
    while (g.d(TIMER_PENDING + o) !== 0) {
      g.setd(TIMER_PENDING + o, g.d(TIMER_PENDING + o) - 1);
      const cb = g.d(TIMER_CB + o) - 0x20f000;
      const f = CALLBACKS.get(cb);
      if (!f) {
        g.unsupported(0xac424, `Miles timer callback 0x${cb.toString(16)} not ported`);
        continue;
      }
      f(g, g.d(TIMER_DATA + o));
      if (cb === TICK_CB) ticks++;
    }
  }
  // slot 15: the old INT 8 handler (BIOS time of day, outside the game's memory) runs via the
  // RETF at 0xac478; only the pending count is game memory
  if (g.d(BIOS_PENDING) !== 0) g.setd(BIOS_PENDING, g.d(BIOS_PENDING) - 1);
  return ticks;
}

// Deliver PIT interrupts up to and including the next one that runs the 70 Hz callback.
export function gameTick(g) {
  let slot = -1;
  for (let i = 0; i < 15; i++) {
    if (g.d(TIMER_CB + i * 4) - 0x20f000 === TICK_CB && g.d(TIMER_STATUS + i * 4) === 2) slot = i;
  }
  if (slot < 0) {
    g.unsupported(0x6e84c, 'the 70 Hz callback is not a running Miles timer');
    return;
  }
  for (let n = 0; n < 64; n++) if (pitInterrupt(g) > 0) return;
  g.unsupported(0xac376, 'no 70 Hz tick within 64 PIT interrupts');
}

// PIT interrupts that do not reach the next 70 Hz tick (the environment names how many fall
// into the current gap; more would deliver a tick, which the tick schedule covers).
export function pitInterruptsWithoutTick(g, n) {
  for (let i = 0; i < n; i++) if (pitInterrupt(g) > 0) g.unsupported(0xac376, 'PIT interrupt count includes a 70 Hz tick');
}

// Game code reached through a sample callback pointer (the films' end-of-buffer callback
// FUN_00022c51, src/game/sound.js) registers here.
// (a var: sound.js registers while this module may still be evaluating, import cycle)
var sampleCallbacks; // eslint-disable-line no-var
export function registerSampleCallback(staticAddr, fn) {
  (sampleCallbacks ||= new Map()).set(staticAddr, fn);
}
function sampleCallback(g, ptr, h, where) {
  const f = sampleCallbacks && sampleCallbacks.get(ptr - 0x20f000);
  if (!f) {
    g.unsupported(where, `sample callback 0x${(ptr - 0x20f000).toString(16)} not ported`);
    return;
  }
  f(g, h);
}

// --- digital sample service ---------------------------------------------------------------
// HDIGDRIVER fields (environment facts installed by src/game/ail.js installDigDriver; the
// structure lies in a DPMI block no capture covers): +0x14 output rate, +0x18 format,
// +0x1c driver flags, +0x34 pointer to the driver's current-half word (environment:
// audio.dmaHalf()), +0x38 half last mixed, +0x4c / +0x50 build buffer size / address, +0x54
// DMA running, +0x58 idle mixes, +0x5c / +0x60 sample pool, +0x64 samples mixed, +0x68 master
// volume.

// 0xadd10: called on every PIT interrupt; mixes one half buffer when the sound card's DMA has
// moved on to the other half since the last mix.
export function digService(g, dig) {
  const m = g.m;
  if (g.d(0x144d04) !== 0) return; // re-entrancy guard (set only while this runs)
  if (g.d(0x1fe2dc) !== 0) g.unsupported(0xadd44, 'DIG service: [0x1fe2dc] hook');
  g.setd(0x1fe36c, dig);
  if (m.u32(dig + 0x54) === 0) return; // DMA stopped
  const audio = g.env.audio;
  if (!audio || typeof audio.dmaHalf !== 'function') {
    g.unsupported('env.audio', 'DIG service needs audio.dmaHalf (the DMA half being played)');
    return;
  }
  const half = audio.dmaHalf() | 0; // MOVSX word [[dig+0x34]]
  g.setd(0x1fe370, half);
  if (half === -1 || half === m.s32(dig + 0x38)) return;
  m.w32(dig + 0x38, half);
  // FUN_000bd47e clears the build buffer [dig+0x50] (audio output, not modelled)
  let count = 0;
  let n = m.u32(dig + 0x60);
  let p = m.u32(dig + 0x5c);
  g.setd(0x1fe378, 0);
  for (; n !== 0; n = (n - 1) >>> 0) {
    g.setd(0x1fe368, n);
    g.setd(0x1fe364, p);
    if (m.u32(p + 4) === 4) {
      count++;
      g.setd(0x1fe378, count);
      mixSample(g, p);
    }
    p = (p + HS_SIZE) >>> 0;
  }
  g.setd(0x1fe368, 0);
  g.setd(0x1fe364, p);
  m.w32(dig + 0x64, count);
  copyBuild(g, dig);
  if (m.u32(dig + 0x1c) & 0x10) g.unsupported(0xade72, 'DIG service: driver function 0x405');
  if (count !== 0) {
    m.w32(dig + 0x58, 0);
  } else {
    const old = m.u32(dig + 0x58);
    m.w32(dig + 0x58, old + 1);
    if (old === 2 && m.u32(dig + 0x54) !== 0) { // third mix without samples: stop the DMA
      callDriver(g, 0x402, { cx: 0, dx: 0 });
      m.w32(dig + 0x54, 0);
    }
  }
}

function callDriver(g, fn, regs) {
  const a = g.env.audio;
  if (!a || typeof a.callDriver !== 'function') g.unsupported('env.audio', `.DIG driver function 0x${fn.toString(16)}`);
  else a.callDriver(fn, regs);
}

// FUN_000bd3eb (part): the mixer flags of the copy into the DMA half; the copy itself
// (table 0xbb3a4) is audio output.
export function copyBuild(g, dig) {
  const m = g.m;
  let f = m.u32(dig + 0x1c) & 0xf;
  const fmt = m.u32(dig + 0x18);
  if (fmt === 2 || fmt === 3) f |= 0x10;
  if (fmt === 1 || fmt === 3) f |= 0x20;
  if (m.u32(dig + 0x64) > 1) f |= 0x40;
  if (m.u32(dig + 0x1c) & 0x20) f |= 8;
  g.setd(0x144f74, f);
}

// FUN_000bd1d0: mix one sample into the build buffer. The sample data and the build buffer
// are audio; ported is what the game can see: the play position, the buffer switch, the
// loop count, the done status, and the mixer statics 0x144f74..0x144f93. The mixer routines
// (table 0xbb5a4, index = flags) advance the source by one frame (or by the 16.16 step with
// flag 0x20, the fraction restarting at 0x80000000 on every call) per output frame, while
// source < end and build < end (e.g. 0xbc9c2 for flags 0x41, 0xbcd67 for 0x61).
function mixSample(g, h) {
  const m = g.m;
  const dig = m.u32(h);
  let f = 0;
  const dfmt = m.u32(dig + 0x18);
  if (dfmt === 2 || dfmt === 3) f |= 1;
  const type = m.u32(h + 0x34);
  if (type === 2 || type === 3) {
    f |= 2;
    if (m.u32(h + 0x38) & 2) f |= 4;
  }
  if (type === 1 || type === 3) f |= 8;
  const plain = m.u32(h + 0x40) === 0x7f && m.u32(dig + 0x68) === 0x7f && m.u32(h + 0x44) === 0x40;
  let signedCheck;
  if ((!(f & 2) || (f & 1)) && plain) signedCheck = true;
  else {
    f |= 0x40;
    signedCheck = (f & 8) !== 0;
  }
  if (signedCheck && (m.u32(h + 0x38) & 1)) f |= 0x10;
  g.setd(0x144f74, f);
  if (f & 0xa) g.unsupported(0xbd325, 'mixer: stereo or 16-bit source (routine not read)');
  // playback step rate / output rate, 16.16 (DIV with EDX:EAX = rate:0)
  let rate = m.s32(h + 0x3c);
  if (rate <= 0) rate = 1;
  const orate = m.u32(dig + 0x14);
  if (orate === 0 || orate >= 0x10000) g.unsupported(0xbd26e, 'mixer: output rate');
  const step = Math.floor((rate * 0x10000) / orate) >>> 0;
  let d = (step - 0x10000) | 0;
  if (!(d > 0)) d = -d | 0;
  let resample = false;
  let stepInt = 0;
  if ((d >>> 0) > g.d(0x1fe2cc)) {
    stepInt = step >>> 16;
    g.setd(0x144f88, (step << 16) >>> 0);
    g.setd(0x144f8c, stepInt);
    g.setd(0x144f90, stepInt + 1);
    g.setd(0x144f74, g.d(0x144f74) | 0x20);
    resample = true;
  }
  const frac = g.d(0x144f88);
  const bstart = m.u32(dig + 0x50);
  g.setd(0x144f80, bstart);
  const bend = (bstart + m.u32(dig + 0x4c)) >>> 0;
  g.setd(0x144f84, bend);
  const stride = f & 1 ? 8 : 4;
  let edi = bstart;
  for (;;) {
    const buf = m.u32(h + 0x28);
    const start = m.u32(h + buf * 4 + 0x8);
    let esi = (start + m.u32(h + buf * 4 + 0x18)) >>> 0;
    g.setd(0x144f78, esi);
    const send = (start + m.u32(h + buf * 4 + 0x10)) >>> 0;
    g.setd(0x144f7c, send);
    if (m.u32(h + 0x848) !== 0) g.unsupported(0xbd300, 'sample start-of-block callback');
    // the mixer routine
    let ecx = 0x80000000;
    while (esi < send) {
      if (resample) {
        const s = ecx + frac;
        esi = (esi + stepInt + (s > 0xffffffff ? 1 : 0)) >>> 0;
        ecx = s >>> 0;
      } else esi = (esi + 1) >>> 0;
      edi = (edi + stride) >>> 0;
      if (!(edi < bend)) break;
    }
    m.w32(h + buf * 4 + 0x18, esi - start);
    if (esi < send) return; // build buffer full
    if (m.u32(h + 0x84c) !== 0) sampleCallback(g, m.u32(h + 0x84c), h, 0xbd3dd); // end of buffer
    const loops = m.u32(h + 0x30);
    if (loops === 1) {
      const other = buf ^ 1;
      if (m.u32(h + other * 4 + 0x20) !== 0) {
        m.w32(h + 4, 2); // done
        if (m.u32(h + 0x850) !== 0) g.unsupported(0xbd3a9, 'sample end-of-sample callback');
        return;
      }
      if (m.u32(h + other * 4 + 0x10) === 0 || m.u32(h + other * 4 + 0x18) !== 0) return;
      m.w32(h + 0x28, other);
    } else if (loops !== 0) m.w32(h + 0x30, loops - 1);
    m.w32(h + m.u32(h + 0x28) * 4 + 0x18, 0);
    if (!(edi < bend)) return;
  }
}
