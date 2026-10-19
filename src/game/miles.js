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
  // EOI, STI. While the AIL API lock [0x144262] is held (JG 0xac436: FUN_000ac35c / 0xac369
  // around e.g. AIL_allocate_sample_handle) no callback runs: the due counts 0x1441cc stay and
  // the dispatch loop of the next PIT interrupt without the lock runs them all (the 70 Hz
  // callback included, so a game tick is late, not lost) [static] [obs: r500b pass 487]
  let ticks = 0;
  const locked = (g.d(API_LOCK) | 0) > 0;
  for (let i = 0; i < 15 && !locked; i++) {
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

// PIT interrupts that fall while the AIL API lock is held (the environment names how many,
// env.timing.pitInLock, called by the library's lock FUN_000ac35c in src/game/ail.js): the
// accumulators advance and callbacks become due, none runs.
export function pitInterruptsInLock(g, n) {
  for (let i = 0; i < n; i++) pitInterrupt(g);
}

// FUN_000ac35c / FUN_000ac369 (thunks 0x9fc12 / 0x9fc17): the AIL API lock, +1 / -1 on
// [0x144262]. PIT interrupts the environment places inside the locked section are delivered
// at the lock: inside it they only advance the accumulators and due counts, so where exactly
// they fall does not matter.
export function apiLock(g) {
  g.setd(API_LOCK, g.d(API_LOCK) + 1);
  const t = g.env && g.env.timing;
  if (t && typeof t.pitInLock === 'function') pitInterruptsInLock(g, t.pitInLock(g) | 0);
}
export function apiUnlock(g) {
  g.setd(API_LOCK, g.d(API_LOCK) - 1);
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
  clearBuild(g, dig);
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
  copyBuild(g, dig, (half ^ 1) & 0xffff); // XOR SI,1: into the half the card plays next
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

// FUN_000bd47e: clear the build buffer [dig+0x50], [dig+0x4c] bytes (REP STOSB of the
// remainder, then REP STOSD).
export function clearBuild(g, dig) {
  const m = g.m;
  m.fill(m.u32(dig + 0x50), m.u32(dig + 0x4c), 0);
}

// FUN_000bd3eb(dig, half): the mixer flags, then the copy of the build buffer (dword
// accumulators) into DMA half `half` by the routine of table 0xbb3a4 for the flags. The DMA
// buffer belongs to the driver (DOS memory at [dig+0x2c + half * 4], outside the game's
// memory), so the converted bytes are audio output: audio.dmaWrite(half, bytes) when the
// environment takes them (optional: nothing in the game reads them back). Without `half`
// only the flags are set.
export function copyBuild(g, dig, half) {
  const m = g.m;
  let f = m.u32(dig + 0x1c) & 0xf;
  const fmt = m.u32(dig + 0x18);
  if (fmt === 2 || fmt === 3) f |= 0x10;
  if (fmt === 1 || fmt === 3) f |= 0x20;
  if (m.u32(dig + 0x64) > 1) f |= 0x40;
  if (m.u32(dig + 0x1c) & 0x20) f |= 8;
  g.setd(0x144f74, f);
  if (half === undefined) return;
  const audio = g.env && g.env.audio;
  if (!audio || typeof audio.dmaWrite !== 'function') return;
  const bytes = convertBuild(g, dig, g.d(0x144f74));
  if (bytes) audio.dmaWrite(half, bytes);
}

// The copy routines of table 0xbb3a4 for 8-bit output, read: 0xbb7a4 (index 0x00, mono),
// 0xbbab7 (0x40, mono, clamped), 0xbb7c1 (0x10, stereo), 0xbbb0c (0x50, stereo, clamped).
// ECX = [dig+0x48] frames; per channel the byte is bits 8..15 of (accumulator ^ 0x8000), the
// accumulator first clamped to -0x8000..0x7fff when more than one sample was mixed (flag
// 0x40); stereo stores the word (right << 8 | left). [static]
export function convertBuild(g, dig, f) {
  const m = g.m;
  if (m.u32(dig + 0x1c) & 0x20) {
    g.unsupported(0xbd451, 'DMA copy: driver flag 0x20 (one buffer)');
    return null;
  }
  if (f !== 0x00 && f !== 0x10 && f !== 0x40 && f !== 0x50) {
    g.unsupported(0xbd46f, `DMA copy routine for flags 0x${f.toString(16)} not read`);
    return null;
  }
  const frames = m.u32(dig + 0x48);
  if (frames === 0 || frames > 0x10000) {
    g.unsupported(0xbd46f, `DMA copy of ${frames} frames`);
    return null;
  }
  const n = f & 0x10 ? frames * 2 : frames;
  const clamp = (f & 0x40) !== 0;
  const out = new Uint8Array(n);
  const dv = m.dv;
  let esi = m.u32(dig + 0x50);
  for (let i = 0; i < n; i++, esi += 4) {
    let v = dv.getInt32(esi, true);
    if (clamp) {
      if (v > 0x7fff) v = 0x7fff;
      else if (v < -0x8000) v = -0x8000;
    }
    out[i] = ((v ^ 0x8000) >> 8) & 0xff;
  }
  return out;
}

// FUN_000bd1d0: mix one sample into the build buffer. Flags into [0x144f74] (bit 0 stereo
// output, 1 stereo source, 2 swapped source channels, 3 16-bit source, 4 signed data, 5
// resampling, 6 volume scaling by the sample's tables +0x48 / +0x448), the 16.16 step, then
// per buffer segment the mixer routine of table 0xbb5a4 (index = flags) from ESI = [0x144f78]
// while source < end ([0x144f7c]) and build < end ([0x144f84]); position +0x18 = source -
// start; at the end of the data: loop count 0 restarts, > 1 decrements and restarts, 1 ends
// (the other buffer's done flag gives status 2). The routines for 8-bit mono sources are
// ported (MIXERS below); the others are gated.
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
  if ((d >>> 0) > g.d(0x1fe2cc)) {
    const stepInt = step >>> 16;
    g.setd(0x144f88, (step << 16) >>> 0);
    g.setd(0x144f8c, stepInt); // doubled for stereo / 16-bit sources (gated above)
    g.setd(0x144f90, stepInt + 1);
    g.setd(0x144f74, g.d(0x144f74) | 0x20);
  }
  const bstart = m.u32(dig + 0x50);
  g.setd(0x144f80, bstart);
  const bend = (bstart + m.u32(dig + 0x4c)) >>> 0;
  g.setd(0x144f84, bend);
  const routine = g.d(0x144f74);
  let mix = MIXERS[routine];
  if (!mix) {
    g.unsupported(0xbd325, `mixer routine for flags 0x${routine.toString(16)} not read`);
    mix = mixer8(routine, false); // non-strict: positions only
  }
  let edi = bstart;
  for (;;) {
    const buf = m.u32(h + 0x28);
    const start = m.u32(h + buf * 4 + 0x8);
    g.setd(0x144f78, (start + m.u32(h + buf * 4 + 0x18)) >>> 0);
    const send = (start + m.u32(h + buf * 4 + 0x10)) >>> 0;
    g.setd(0x144f7c, send);
    if (m.u32(h + 0x848) !== 0) g.unsupported(0xbd300, 'sample start-of-block callback');
    // CALL [flags * 4 + 0xbb5a4] with ESI = [0x144f78], EDI, EDX = h + 0x48, ECX = 0x80000000
    const r = mix(g, g.d(0x144f78), edi, h + 0x48);
    const esi = r[0];
    edi = r[1];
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

// A mixer routine of table 0xbb5a4 for an 8-bit mono source (e.g. 0xbcd67 for flags 0x61):
//   loop: CMP ESI,[0x144f7c] / JNC done; AL = [ESI]; advance ESI (INC ESI, or with flag 0x20
//   ADD ECX,[0x144f88] / ADC ESI,[0x144f8c], ECX starting at 0x80000000 on every call); add
//   the value to the dword accumulator at [EDI] (and [EDI+4] for stereo output, flag 0x01),
//   wrapping; EDI += 4 or 8; CMP EDI,[0x144f84] / JC loop.
//   value with flag 0x40: [EDX + AL*4] (left / mono) and [EDX + AL*4 + 0x400] (right), the
//     sample's volume/pan tables +0x48 / +0x448 (EAX's upper bytes are 0);
//   without 0x40: MOVSX of AX with AH = the byte, XOR 0x8000 unless signed (flag 0x10), AL =
//     0; the same value into both channels.
// Read: 0xbc3e2 (0x00), 0xbc403 (0x01), 0xbc53e (0x10), 0xbc55a (0x11), 0xbc65a (0x20),
// 0xbc686 (0x21), 0xbc820 (0x30), 0xbc847 (0x31), 0xbc9a6 (0x40), 0xbc9c2 (0x41), 0xbcd40
// (0x60), 0xbcd67 (0x61). [static] Returns [ESI, EDI].
function mixer8(flags, accumulate = true) {
  const stereo = (flags & 1) !== 0;
  const resample = (flags & 0x20) !== 0;
  const scaled = (flags & 0x40) !== 0;
  const flip = flags & 0x10 ? 0 : 0x80;
  const stride = stereo ? 8 : 4;
  return (g, esi, edi, tbl) => {
    const m = g.m;
    const u8 = m.u8a;
    const dv = m.dv;
    const send = g.d(0x144f7c);
    const bend = g.d(0x144f84);
    const frac = g.d(0x144f88);
    const stepInt = g.d(0x144f8c);
    let ecx = 0x80000000;
    while (esi < send) {
      const b = u8[esi];
      if (resample) {
        const s = ecx + frac;
        esi = (esi + stepInt + (s > 0xffffffff ? 1 : 0)) >>> 0;
        ecx = s >>> 0;
      } else esi = (esi + 1) >>> 0;
      if (accumulate) {
        let l;
        let r;
        if (scaled) {
          l = dv.getInt32(tbl + b * 4, true);
          if (stereo) r = dv.getInt32(tbl + b * 4 + 0x400, true);
        } else {
          l = ((b ^ flip) << 24) >> 16;
          r = l;
        }
        dv.setInt32(edi, (dv.getInt32(edi, true) + l) | 0, true);
        if (stereo) dv.setInt32(edi + 4, (dv.getInt32(edi + 4, true) + r) | 0, true);
      }
      edi = (edi + stride) >>> 0;
      if (!(edi < bend)) break;
    }
    return [esi, edi];
  };
}
const MIXERS = {};
for (const f of [0x00, 0x01, 0x10, 0x11, 0x20, 0x21, 0x30, 0x31, 0x40, 0x41, 0x60, 0x61]) MIXERS[f] = mixer8(f);
