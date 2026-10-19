// The XMIDI sequencer of the Miles library linked into ZED.EXE (static addresses): the 120 Hz
// service 0xb0cc0 that plays the sequences, its channel-message handler 0xb0350, the
// controller log 0xb0180 and AIL_branch_index 0xb29c0. Called from the Miles timer interrupt
// (src/game/miles.js). Evidence: docs/re/NOTES.md "Miles timer interrupt, sample playback and
// XMIDI service".
//
// The sequence records (HSEQUENCE, 0x718 bytes, 8 of them from 0x404040 in the reference run)
// are game memory and are ported byte for byte. The HMDIDRIVER structure (0x19f430) lies in a
// DPMI block no capture covers: its fields are environment facts (src/game/ail.js
// installMdiDriver). What the library sends to the .MDI driver (channel messages, FUN_000afc70,
// and System Exclusive data, FUN_000b6310, through the driver's own buffer [mdi+8]) is audio
// output: audio.midiMessage(status, d1, d2) and audio.midiSysex(addr, length).
//
// HSEQUENCE layout: +0 driver, +4 status (4 = playing), +0xc RBRN, +0x10 EVNT, +0x14 event
// pointer, +0x18 ICA, +0x1c prefix callback, +0x20 trigger callback, +0x24 beat callback,
// +0x28 end callback, +0x2c loop count, +0x30 interval countdown, +0x34 interval counter,
// +0x38/+0x3c/+0x40/+0x44 volume, target, accumulator, period, +0x48/+0x4c/+0x50/+0x54 tempo
// (percent), target, accumulator, period, +0x58 tempo error, +0x5c beat, +0x60 measure, +0x64
// beats per measure, +0x68 beat step, +0x6c beat fraction, +0x70 time per beat, +0x74 FOR
// pointers [4], +0x84 FOR counts [4], +0x94 channel map [16], +0xd4 controller log, +0x2d4
// indirect values [16], +0x554 notes queued, +0x558 note channels [32], +0x5d8 note keys,
// +0x658 note times.

import { S } from './memory.js';
import { apiLock, apiUnlock } from './miles.js';
import { ailDelay, timePoint } from './timepoint.js';

const SEQ_SIZE = 0x718;
// static address -> fn(g, ...args); a var: sound.js registers while this module may still be
// evaluating (import cycle through miles.js)
var callbacks; // eslint-disable-line no-var

// Game code reached through a sequence callback pointer (e.g. the trigger callback
// FUN_0002314e, src/game/sound.js) registers here.
export function registerSequenceCallback(staticAddr, fn) {
  (callbacks ||= new Map()).set(staticAddr, fn);
}

export function callback(g, ptr, where, ...args) {
  const f = callbacks && callbacks.get(ptr - 0x20f000);
  if (!f) {
    g.unsupported(where, `XMIDI callback 0x${(ptr - 0x20f000).toString(16)} not ported`);
    return 0;
  }
  return f(g, ...args);
}

export function output(g, name, ...args) {
  const a = g.env.audio;
  if (!a || typeof a[name] !== 'function') g.unsupported('env.audio', `XMIDI output needs audio.${name}`);
  else a[name](...args);
}

// FUN_000afe50: variable-length number (at most 4 bytes) at the pointer stored at `pp`
function varlen(m, pp) {
  let v = 0;
  for (let n = 4; ;) {
    const p = m.u32(pp);
    const b = m.u8(p);
    v = ((v << 7) | (b & 0x7f)) >>> 0;
    m.w32(pp, p + 1);
    if (!(b & 0x80) || --n === 0) break;
  }
  return v;
}

// length of a channel message by its status nibble (0x10b14b)
const msgLen = (b) => {
  const s = b & 0xf0;
  if (s === 0x80 || s === 0x90 || s === 0xa0 || s === 0xb0 || s === 0xe0) return 3;
  if (s === 0xc0 || s === 0xd0) return 2;
  return 0;
};

// 0xb0cc0: one 120 Hz period for every playing sequence of the driver
export function mdiService(g, mdi) {
  const m = g.m;
  if (m.u32(mdi + 0x14) !== 0) return;
  if (g.d(0x144d90) !== 0) return;
  g.setd(0x1fe394, m.u32(mdi + 0x1c));
  g.setd(0x144d90, 1);
  g.setd(0x1fe388, m.u32(mdi + 0x18));
  while (g.d(0x1fe394) !== 0) {
    const seq = g.d(0x1fe388);
    if (m.u32(seq + 4) === 4 && sequencePeriod(g, seq)) return; // note queue overflow (0xb1220)
    g.setd(0x1fe394, g.d(0x1fe394) - 1);
    g.setd(0x1fe388, g.d(0x1fe388) + SEQ_SIZE);
  }
  // messages buffered for the driver are sent with function 0x502 (output: the buffer is
  // the environment's, audio.midiMessage)
  if (m.s32(mdi + 0x1a8) > 0) g.unsupported(0xb142d, 'MDI message buffer count set');
  g.setd(0x144d90, 0);
}

function sequencePeriod(g, seq) {
  const m = g.m;
  m.w32(seq + 0x34, m.u32(seq + 0x34) + 1);
  g.setd(0x1fe3a4, 0); // end of track seen in this period
  m.w32(seq + 0x58, m.u32(seq + 0x58) + m.u32(seq + 0x48));
  while (m.s32(seq + 0x58) >= 0x64) {
    m.w32(seq + 0x58, m.s32(seq + 0x58) - 0x64);
    if (m.s32(seq + 0x554) > 0) noteTimers(g, seq);
    const c = (m.s32(seq + 0x30) - 1) | 0;
    m.w32(seq + 0x30, c);
    if (!(c > 0) && events(g, seq)) return true;
    if (g.d(0x1fe3a4) !== 0) continue;
    // beat count (0xb12b1)
    m.w32(seq + 0x6c, m.s32(seq + 0x6c) + m.s32(seq + 0x68));
    if (m.s32(seq + 0x6c) >= m.s32(seq + 0x70)) {
      m.w32(seq + 0x6c, m.s32(seq + 0x6c) - m.s32(seq + 0x70));
      m.w32(seq + 0x5c, m.s32(seq + 0x5c) + 1);
      if (m.s32(seq + 0x5c) >= m.s32(seq + 0x64)) {
        m.w32(seq + 0x5c, 0);
        m.w32(seq + 0x60, m.s32(seq + 0x60) + 1);
      }
      if (m.u32(seq + 0x24) !== 0) g.unsupported(0xb12fe, 'XMIDI beat callback');
    }
  }
  if (g.d(0x1fe3a4) !== 0) return;
  // volume ramp (0xb1340)
  if (m.u32(seq + 0x38) !== m.u32(seq + 0x3c)) {
    m.w32(seq + 0x40, m.u32(seq + 0x40) + m.u32(m.u32(seq) + 0x10));
    while (m.s32(seq + 0x40) >= m.s32(seq + 0x44)) {
      m.w32(seq + 0x40, m.s32(seq + 0x40) - m.s32(seq + 0x44));
      const v = m.s32(seq + 0x38);
      m.w32(seq + 0x38, m.s32(seq + 0x3c) > v ? v + 1 : v - 1);
      if (m.u32(seq + 0x38) === m.u32(seq + 0x3c)) break;
    }
    if ((m.u8(seq + 0x34) & 7) === 0) refreshVolume(g, seq);
  }
  // tempo ramp (0xb13a4)
  if (m.u32(seq + 0x48) !== m.u32(seq + 0x4c)) {
    m.w32(seq + 0x50, m.u32(seq + 0x50) + m.u32(m.u32(seq) + 0x10));
    while (m.s32(seq + 0x50) >= m.s32(seq + 0x54)) {
      m.w32(seq + 0x50, m.s32(seq + 0x50) - m.s32(seq + 0x54));
      const v = m.s32(seq + 0x48);
      m.w32(seq + 0x48, m.s32(seq + 0x4c) > v ? v + 1 : v - 1);
      if (m.u32(seq + 0x48) === m.u32(seq + 0x4c)) break;
    }
  }
}

// 0xb0d5c: queued notes count down; at 0 the note is released
function noteTimers(g, seq) {
  const m = g.m;
  for (let i = 0; i < 0x20; i++) {
    g.setd(0x1fe38c, i);
    const a = seq + i * 4;
    if (m.s32(a + 0x558) === -1) continue;
    const t = (m.s32(a + 0x658) - 1) | 0;
    m.w32(a + 0x658, t);
    if (0 < t) continue;
    channelMessage(g, seq, (m.u32(a + 0x558) & ~0xff) | ((m.u32(a + 0x558) | 0x80) & 0xff), m.u32(a + 0x5d8), 0, 0);
    m.w32(a + 0x558, -1);
    const c = m.s32(seq + 0x554) - 1;
    m.w32(seq + 0x554, c);
    if (c === 0) return;
  }
  g.setd(0x1fe38c, 0x20);
}

// 0xb0e09: the events due now, up to the next delay byte
function events(g, seq) {
  const m = g.m;
  for (;;) {
    const ptr = m.u32(seq + 0x14);
    const b = m.u8(ptr);
    g.setd(0x1fe3a0, b);
    if (b < 0x80 || g.d(0x1fe3a4) !== 0) { // delay (0xb1282)
      if (g.d(0x1fe3a4) === 0) {
        m.w32(seq + 0x14, ptr + 1);
        m.w32(seq + 0x30, b);
      }
      return;
    }
    if (b === 0xff) {
      meta(g, seq, ptr);
      continue;
    }
    if (b === 0xf0 || b === 0xf7) { // System Exclusive (0xb103d)
      g.setd(0x1fe37c, ptr + 1);
      const len = varlen(m, 0x1fe37c + 0x1fe000);
      const total = (len + (g.d(0x1fe37c) - ptr)) >>> 0;
      g.setd(0x1fe3a8, total);
      output(g, 'midiSysex', ptr, Math.min(total, 0x200));
      m.w32(seq + 0x14, m.u32(seq + 0x14) + total);
      continue;
    }
    if (b > 0xf0) g.unsupported(0xb10d6, `XMIDI status byte 0x${b.toString(16)}`);
    // channel message (0xb10d6)
    g.setd(0x1fe380, ptr);
    g.setd(0x1fe384, b & 0xf);
    g.setd(0x1fe3a0, b & 0xf0);
    channelMessage(g, seq, b, m.u8(ptr + 1), m.u8(ptr + 2), 1);
    if (g.d(0x1fe3a0) !== 0x90) {
      const p = m.u32(seq + 0x14);
      if (g.d(0x1fe380) !== p) continue; // the message moved the pointer (branch, loop)
      m.w32(seq + 0x14, p + msgLen(m.u8(p)));
      continue;
    }
    // note on: queue the release (0xb11ae)
    let i = 0;
    while (i < 0x20 && m.s32(seq + i * 4 + 0x558) !== -1) i++;
    g.setd(0x1fe38c, i);
    if (i === 0x20) { // 0xb11ea: queue overflow, the sequence is stopped, the service ends
      errorText(g, 0x148d04, 30); // "Internal note queue overflow\n"
      wrapped(g, 'AIL_stop_sequence', () => stopSequence(g, seq));
      g.setd(0x144d90, 0);
      m.w32(seq + 4, 2);
      return true;
    }
    m.w32(seq + 0x554, m.u32(seq + 0x554) + 1);
    m.w32(seq + i * 4 + 0x558, g.d(0x1fe384));
    m.w32(seq + i * 4 + 0x5d8, m.u8(m.u32(seq + 0x14) + 1));
    m.w32(seq + 0x14, m.u32(seq + 0x14) + 3);
    m.w32(seq + i * 4 + 0x658, varlen(m, seq + 0x14));
  }
}

// 0xb0e61: meta event
function meta(g, seq, ptr) {
  const m = g.m;
  const type = m.u8(ptr + 1);
  g.setd(0x1fe3ac, type);
  m.w32(seq + 0x14, ptr + 2);
  const len = varlen(m, seq + 0x14);
  g.setd(0x1fe3a8, len);
  const d = m.u32(seq + 0x14);
  if (type === 0x2f) { // end of track (0xb0ea8)
    g.setd(0x1fe3a4, 1);
    const lc = m.u32(seq + 0x2c);
    if (lc !== 0) {
      m.w32(seq + 0x2c, lc - 1);
      if (lc - 1 === 0) { // 0xb0f05: the last loop has ended
        m.w32(seq + 0x2c, 1);
        wrapped(g, 'AIL_stop_sequence', () => stopSequence(g, seq));
        m.w32(seq + 4, 2);
        if (m.u32(seq + 0x28) !== 0) callback(g, m.u32(seq + 0x28), 0xb0f2b, seq);
        m.w32(seq + 0x14, m.u32(seq + 0x14) + g.d(0x1fe3a8));
        return;
      }
    }
    m.w32(seq + 0x5c, 0);
    m.w32(seq + 0x60, 0xffffffff);
    m.w32(seq + 0x14, m.u32(seq + 0x10) + 8);
    m.w32(seq + 0x6c, 0);
    if (m.u32(seq + 0x24) !== 0) g.unsupported(0xb0ef6, 'XMIDI beat callback');
  } else if (type === 0x51) { // tempo (0xb0f44)
    const v = (m.u8(d) << 16) + (m.u8(d + 1) << 8) + m.u8(d + 2);
    g.setd(0x1fe39c, v);
    m.w32(seq + 0x70, v << 4);
  } else if (type === 0x58) { // time signature (0xb0f87)
    m.w32(seq + 0x64, m.u8(d));
    let x = (m.u8(d + 1) - 2) | 0;
    g.setd(0x1fe39c, x);
    const div = g.d(0x1fe2e0) | 0;
    if (div === 0) g.unsupported(0xb0fbd, 'XMIDI service rate preference 0');
    let q = Math.trunc(0xf42400 / div) | 0;
    g.setd(0x1fe398, q);
    if (x < 0) {
      x = -x;
      g.setd(0x1fe39c, x);
      q >>= x & 31;
    } else q <<= x & 31;
    m.w32(seq + 0x68, q);
    m.w32(seq + 0x6c, 0);
    m.w32(seq + 0x5c, 0);
    m.w32(seq + 0x60, m.u32(seq + 0x60) + 1);
    m.w32(seq + 0x6c, (0 - m.u32(seq + 0x68)) >>> 0);
    if (m.u32(seq + 0x24) !== 0) g.unsupported(0xb1019, 'XMIDI beat callback');
  }
  m.w32(seq + 0x14, m.u32(seq + 0x14) + g.d(0x1fe3a8));
}

// 0xb0c80: send every logged channel volume again (during a volume ramp)
export function refreshVolume(g, seq) {
  const m = g.m;
  for (let ch = 0; ch < 16; ch++) {
    const v = m.u32(seq + 0x394 + ch * 4);
    if (v !== 0xffffffff) channelMessage(g, seq, 0xb0 | ch, 7, v, 0);
  }
}

// 0xb0180: controller log of the sequence (+0xd4), for the restore on stop/resume
const LOG_CTRL = new Map([[0x5d, 0x400], [0x70, 0x180], [0x73, 0x200], [0x77, 0x240], [0x72, 0x1c0], [0x6e, 0xc0],
  [0x6f, 0x100], [0x6b, 0x140], [0x0a, 0x300], [0x40, 0x380], [0x5b, 0x3c0], [0x0b, 0x340], [0x06, 0x440], [0x07, 0x2c0],
  [0x01, 0x280]]);
function logControl(m, log, status, d1, d2) {
  const e = log + (status & 0xf) * 4;
  const s = status & 0xf0;
  if (s === 0xc0) m.w32(e, d1 & 0xff);
  else if (s === 0xe0) {
    m.w32(e + 0x40, d1 & 0xff);
    m.w32(e + 0x80, d2 & 0xff);
  } else if (s === 0xb0) {
    const o = LOG_CTRL.get(d1);
    if (o !== undefined) m.w32(e + o, d2 & 0xff);
  }
}

// 0xb0350: one channel message of a sequence (status, d1, d2; `fromSequence` = the
// fifth argument, 1 for messages read from the event stream)
export function channelMessage(g, seq, status, d1, d2, fromSequence) {
  const m = g.m;
  const mdi = m.u32(seq);
  const ch = status & 0xf;
  const st = status & 0xf0;
  const phys = m.u32(seq + 0x94 + ch * 4);
  if (st === 0xb0 || st === 0xc0 || st === 0xe0) logControl(m, seq + 0xd4, ch | st, d1, d2);
  if (st === 0xb0) {
    if (fromSequence !== 0) {
      const x = m.u32(seq + 0x2d4 + ch * 4);
      if (x !== 0xffffffff) {
        d2 = x;
        m.w32(seq + 0x2d4 + ch * 4, 0xffffffff);
      }
    }
    const lock = mdi + phys * 4;
    switch (d1) {
      case 0x73: // indirect controller prefix
        m.w32(seq + 0x2d4 + ch * 4, m.u8(m.u32(seq + 0x18) + d2));
        break;
      case 0x6c: // callback prefix
        if (m.u32(seq + 0x1c) !== 0) g.unsupported(0xb04ae, 'XMIDI prefix callback');
        break;
      case 0x06: // data entry: reset the RPN
        channelMessage(g, seq, 0xb0 | ch, 0x64, 0, 0);
        channelMessage(g, seq, 0xb0 | ch, 0x65, 0, 0);
        channelMessage(g, seq, 0xb0 | ch, 0x26, 0, 0);
        break;
      case 0x07: { // volume, scaled by the sequence and master volume (output only)
        let v = Math.trunc(Math.imul(Math.imul(m.s32(seq + 0x38), d2), m.s32(mdi + 0x1b0)) / 0x3f01);
        if (v > 0x7f) v = 0x7f;
        if (v < 0) v = 0;
        d2 = v;
        break;
      }
      case 0x76: // clear beat / measure count
        m.w32(seq + 0x5c, 0);
        m.w32(seq + 0x6c, 0);
        m.w32(seq + 0x60, 0);
        m.w32(seq + 0x6c, (0 - m.u32(seq + 0x68)) >>> 0);
        if (m.u32(seq + 0x24) !== 0) g.unsupported(0xb05ae, 'XMIDI beat callback');
        return;
      case 0x77: // callback trigger
        if (m.u32(seq + 0x20) !== 0) callback(g, m.u32(seq + 0x20), 0xb05cc, seq, ch, d2);
        return;
      case 0x74: { // FOR
        let i = 0;
        while (i < 4 && m.u32(seq + 0x84 + i * 4) !== 0xffffffff) i++;
        if (i === 4) return;
        m.w32(seq + 0x84 + i * 4, d2);
        m.w32(seq + 0x74 + i * 4, m.u32(seq + 0x14));
        return;
      }
      case 0x75: { // NEXT / BREAK
        if (d2 < 0x40) return;
        let i = 3;
        while (i >= 0 && m.u32(seq + 0x84 + i * 4) === 0xffffffff) i--;
        if (i < 0) return;
        const c = m.u32(seq + 0x84 + i * 4);
        if (c === 0) {
          m.w32(seq + 0x14, m.u32(seq + 0x74 + i * 4));
          return;
        }
        m.w32(seq + 0x84 + i * 4, c - 1);
        if (c - 1 !== 0) m.w32(seq + 0x14, m.u32(seq + 0x74 + i * 4));
        else m.w32(seq + 0x84 + i * 4, 0xffffffff);
        return;
      }
      case 0x6d: // branch to a marker
        branchIndexWrapped(g, seq, d2);
        return;
      case 0x6f: // channel lock protection (driver state)
        if (m.u32(lock + 0x20) === 1) return;
        m.w32(lock + 0x20, d2 < 0x40 ? 0 : 2);
        return;
      case 0x6e: // channel lock
        g.unsupported(0xb06bf, 'XMIDI channel lock');
        return;
      default:
        break;
    }
  }
  // output (0xb0504)
  const e = mdi + phys * 4;
  if (m.u32(e + 0x20) === 1 && seq !== m.u32(e + 0x60)) return;
  if (st === 0x90) m.w32(e + 0x160, m.u32(e + 0x160) + 1);
  else if (st === 0x80) m.w32(e + 0x160, m.u32(e + 0x160) - 1);
  m.w32(e + 0xe0, seq);
  if (st === 0x90 && m.s32(seq + ch * 4 + 0x214) >= 0x40) return;
  if (m.u32(mdi + 0x1a0) !== 0) g.unsupported(0xb07a4, 'MDI event trap');
  output(g, 'midiMessage', (st | phys) >>> 0, d1, d2);
}

// AIL_branch_index through its wrapper 0xa3d39 (API nesting counter, debug trace off)
function branchIndexWrapped(g, seq, marker) {
  if (g.d(0x1fc5d4) !== 0) g.unsupported(0x1fc5d4, 'AIL debug trace log (AIL_branch_index)');
  g.setd(0x1fc5e4, g.d(0x1fc5e4) + 1);
  branchIndex(g, seq, marker);
  g.setd(0x1fc5e4, g.d(0x1fc5e4) - 1);
}

// FUN_000b29c0 AIL_branch_index: continue at marker `marker` of the RBRN table
export function branchIndex(g, seq, marker) {
  const m = g.m;
  if (seq === 0) return 0;
  const rbrn = m.u32(seq + 0xc);
  if (rbrn === 0) return 0;
  const n = m.s16(rbrn + 8);
  let i = 0;
  while (i < n && m.u16(rbrn + 0xa + i * 6) !== marker >>> 0) i++;
  if (i === n) return 0;
  m.w32(seq + 0x30, 0);
  m.w32(seq + 0x14, m.u32(seq + 0x10) + 8 + m.u32(rbrn + 0xa + i * 6 + 2));
  if (g.d(0x1fe2f0) === 0) for (let k = 0; k < 4; k++) m.w32(seq + 0x84 + k * 4, 0xffffffff);
  return 0;
}

// --- XMIDI sequence API (0xb1ed0..0xb2a85), reached through the AIL_* wrappers of
// src/game/ail.js (LIB). Error texts go to the AIL error string 0x1fe198 as in the library.

// a call of another AIL function through its wrapper (API nesting counter +1/-1, debug
// trace off), e.g. AIL_stop_sequence 0xa2c75 from AIL_start_sequence
function wrapped(g, name, f) {
  if (g.d(0x1fc5d4) !== 0) g.unsupported(0x1fc5d4, `AIL debug trace log (${name})`);
  if (name === 'AIL_stop_sequence') timePoint(g, 0xa2c75); // ail.js TIMED_ENTRIES
  g.setd(0x1fc5e4, g.d(0x1fc5e4) + 1);
  const r = f();
  g.setd(0x1fc5e4, g.d(0x1fc5e4) - 1);
  return r;
}
const errorText = (g, src, n) => g.m.copy(S(0x1fe198), S(src), n);
const bswap = (v) => (((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0; // FUN_000afe80

// FUN_0009f5f5 strncmp(a, s, n) against a string in the data object (static address)
function strncmp(m, a, sStatic, n) {
  const s = S(sStatic);
  for (let i = 0; i < n; i++) {
    const c = m.u8(a + i);
    const d = m.u8(s + i);
    if (c !== d) return c - d;
    if (c === 0) return 0;
  }
  return 0;
}
const FORM = 0x148cec;
const CAT = 0x148cf4;
const XMID = 0x148cfc;

// FUN_000b0ba0: reset the playback state of a sequence
function resetSequence(g, seq) {
  const m = g.m;
  for (let i = 0; i < 16; i++) m.w32(seq + 0x94 + i * 4, i); // channel map
  m.fill(seq + 0xd4, 0x480, 0xff); // controller log and indirect values (memset -1)
  for (let i = 0; i < 4; i++) m.w32(seq + 0x84 + i * 4, 0xffffffff); // FOR counts
  for (let i = 0; i < 0x20; i++) m.w32(seq + 0x558 + i * 4, 0xffffffff); // queued notes
  m.w32(seq + 0x554, 0);
  m.w32(seq + 0x30, 0);
  m.w32(seq + 0x5c, 0);
  m.w32(seq + 0x60, 0xffffffff);
  m.w32(seq + 0x6c, 0);
  m.w32(seq + 0x68, 0);
  m.w32(seq + 0x64, 4);
  m.w32(seq + 0x70, 0x7a1200);
  m.w32(seq + 0x34, 0);
}

// FUN_000afec0: the FORM XMID of sequence `n` in an XMIDI file (FORM XDIR, then CAT XMID of
// FORM XMID; a lone FORM XMID for n = 0), or 0
function findSequence(g, data, n) {
  const m = g.m;
  let p = data;
  let len = 0;
  for (;;) {
    p = (p + len) >>> 0;
    if (strncmp(m, p, FORM, 4) !== 0 && strncmp(m, p, CAT, 4) !== 0) return 0;
    len = (bswap(m.u32(p + 4)) + 8) >>> 0;
    if (strncmp(m, p + 8, XMID, 4) === 0) break;
  }
  if (strncmp(m, p, FORM, 4) === 0) return n === 0 ? p : 0;
  const end = (p + len) >>> 0;
  for (let q = p + 0xc; q < end; q = (q + bswap(m.u32(q + 4)) + 8) >>> 0) {
    if (strncmp(m, q + 8, XMID, 4) === 0 && --n === -1) return q;
  }
  return 0;
}

// FUN_000b1ed0 AIL_allocate_sequence_handle (inside the API lock 0x9fc12 / 0x9fc17)
export function allocateSequence(g, mdi) {
  const m = g.m;
  apiLock(g); // 0xb1ed6
  let i = 0;
  const n = m.s32(mdi + 0x1c);
  for (let p = m.u32(mdi + 0x18); i < n && m.u32(p + 4) !== 1; p += SEQ_SIZE) i++;
  if (i === m.s32(mdi + 0x1c)) {
    errorText(g, 0x148e6c, 25); // "Out of sequence handles\n"
    apiUnlock(g);
    return 0;
  }
  const seq = (m.u32(mdi + 0x18) + Math.imul(i, SEQ_SIZE)) >>> 0;
  m.w32(seq + 4, 2);
  resetSequence(g, seq);
  m.w32(seq + 0x28, 0);
  apiUnlock(g);
  return seq;
}

// FUN_000b1f50 AIL_release_sequence_handle
export function releaseSequence(g, seq) {
  if (seq === 0) return 0;
  wrapped(g, 'AIL_stop_sequence', () => stopSequence(g, seq));
  g.m.w32(seq + 4, 1);
  return 0;
}

// FUN_000b1f70 AIL_init_sequence(seq, data, track): 1, 0 (invalid sequence) or -1 (timbres)
export function initSequence(g, seq, data, track) {
  const m = g.m;
  if (seq === 0) return 0;
  m.w32(seq + 4, 2);
  const form = findSequence(g, data, track);
  if (form === 0) {
    errorText(g, 0x148e88, 24); // "Invalid XMIDI sequence\n"
    return 0;
  }
  const end = (form + bswap(m.u32(form + 4)) + 8) >>> 0;
  m.w32(seq + 8, 0);
  m.w32(seq + 0xc, 0);
  m.w32(seq + 0x10, 0);
  for (let p = form + 0xc; p < end; p = (p + bswap(m.u32(p + 4)) + 8) >>> 0) {
    if (strncmp(m, p, 0x148ea0, 4) === 0) m.w32(seq + 8, p); // TIMB
    if (strncmp(m, p, 0x148ea8, 4) === 0) m.w32(seq + 0xc, p); // RBRN
    if (strncmp(m, p, 0x148eb0, 4) === 0) m.w32(seq + 0x10, p); // EVNT
  }
  if (m.u32(seq + 0x10) === 0) {
    errorText(g, 0x148e88, 24);
    return 0;
  }
  for (const o of [0x18, 0x1c, 0x20, 0x24, 0x28]) m.w32(seq + o, 0);
  m.w32(seq + 0x2c, 1);
  resetSequence(g, seq);
  m.w32(seq + 0x44, 0);
  m.w32(seq + 0x40, 0);
  m.w32(seq + 0x48, 0x64);
  m.w32(seq + 0x4c, 0x64);
  m.w32(seq + 0x54, 0);
  m.w32(seq + 0x50, 0);
  m.w32(seq + 0x58, 0);
  m.w32(seq + 0x14, m.u32(seq + 0x10) + 8);
  m.w32(seq + 0x38, g.d(0x1fe2e8)); // default sequence volume (preference)
  m.w32(seq + 0x3c, g.d(0x1fe2e8));
  const timb = m.u32(seq + 8);
  if (timb === 0) return 1;
  // the TIMB chunk (patch, bank pairs) into 0x1fe3b0, at most 0x200 bytes
  let n = (bswap(m.u32(timb + 4)) + 8) >>> 0;
  if (n > 0x200) n = 0x200;
  m.copy(S(0x1fe3b0), timb, n);
  const mdi = m.u32(seq);
  if (m.u32(mdi + 0x1a4) !== 0) g.unsupported(0xb21ac, 'XMIDI timbre status callback [mdi+0x1a4]');
  if (g.w(0x1fe3b8) === 0) return 1;
  if (g.d(0x14425e) !== 0) { // inside the timer interrupt
    errorText(g, 0x148eb8, 19); // "No timbres loaded\n"
    return 0xffffffff;
  }
  m.w32(mdi + 0x14, m.u32(mdi + 0x14) + 1);
  if (m.s32(mdi + 0x1a8) > 0) g.unsupported(0xb229a, 'MDI message buffer count set');
  // the list (0x200 bytes from 0x1fe3b0) goes into the driver's buffer [mdi+8]+0x100 (DOS
  // memory) and the driver installs those timbres (function 0x503); its answer: AX = status
  // word (0 = a timbre could not be installed), BX = bank << 8 | patch of that timbre
  const a = g.env.audio;
  let r = null;
  if (!a || typeof a.mdiDriver !== 'function') g.unsupported('env.audio', 'MDI driver function 0x503 (install timbres)');
  else r = a.mdiDriver(0x503, m.get(S(0x1fe3b0), 0x200).slice());
  m.w32(mdi + 0x14, m.u32(mdi + 0x14) - 1);
  const status = r && typeof r === 'object' ? r.status : r;
  if (typeof status !== 'number') {
    g.unsupported('env.audio', 'MDI driver function 0x503 returned no status');
    return 1;
  }
  if ((status & 0xffff) !== 0) return 1;
  // sprintf(0x1fe198, "Driver could not install timbre bank %u, patch %u\n", bank, patch)
  const w = (r && r.timbre) || 0;
  const txt = `Driver could not install timbre bank ${((w << 16) >> 24) >>> 0}, patch ${w & 0xff}\n`;
  for (let i = 0; i < txt.length; i++) m.w8(S(0x1fe198) + i, txt.charCodeAt(i));
  m.w8(S(0x1fe198) + txt.length, 0);
  return 0xffffffff;
}

// FUN_000b2360 AIL_start_sequence
export function startSequence(g, seq) {
  const m = g.m;
  if (seq === 0 || m.u32(seq + 4) === 1) return 0;
  wrapped(g, 'AIL_stop_sequence', () => stopSequence(g, seq));
  resetSequence(g, seq);
  timePoint(g, 0xb2381, seq); // a PIT interrupt before the status store does not reach the sequence
  m.w32(seq + 4, 4);
  m.w32(seq + 0x14, m.u32(seq + 0x10) + 8);
  return 0;
}

// FUN_000b07e0: release every queued note now
function flushNotes(g, seq) {
  const m = g.m;
  let n = 0;
  for (let i = 0; i < 0x20; i++) {
    const a = seq + i * 4;
    const v = m.u32(a + 0x558);
    if (v === 0xffffffff) continue;
    n++;
    channelMessage(g, seq, ((v & ~0xff) | ((v | 0x80) & 0xff)) >>> 0, m.u32(a + 0x5d8), 0, 0);
    m.w32(a + 0x558, 0xffffffff);
  }
  m.w32(seq + 0x554, 0);
  if (m.s32(m.u32(seq) + 0x1a8) > 0) g.unsupported(0xb0851, 'MDI message buffer count set');
  if (n !== 0 && g.d(0x14425e) === 0) {
    wrapped(g, 'AIL_delay', () => { // AIL_delay(3): three vertical retraces
      ailDelay(g, 3);
    });
  }
}

// FUN_000b23a0 AIL_stop_sequence: status 8, queued notes off, then per channel sustain off,
// channel protection cleared, controller 0x70 off, a locked channel released
export function stopSequence(g, seq) {
  const m = g.m;
  if (seq === 0 || m.u32(seq + 4) !== 4) return 0;
  m.w32(seq + 4, 8);
  flushNotes(g, seq);
  const mdi = m.u32(seq);
  for (let ch = 0; ch < 16; ch++) {
    const o = seq + ch * 4;
    const phys = m.u32(o + 0x94);
    if (m.s32(o + 0x454) >= 0x40) output(g, 'midiMessage', (phys | 0xb0) >>> 0, 0x40, 0); // FUN_000afc70
    if (m.s32(o + 0x1d4) >= 0x40) m.w32(mdi + phys * 4 + 0x20, 0);
    if (m.s32(o + 0x254) >= 0x40) output(g, 'midiMessage', (phys | 0xb0) >>> 0, 0x70, 0);
    if (m.s32(o + 0x194) >= 0x40) g.unsupported(0xb243b, 'AIL_release_channel (locked channel at stop)');
  }
  return 0;
}

// FUN_000b2500 AIL_end_sequence
export function endSequence(g, seq) {
  const m = g.m;
  if (seq === 0) return 0;
  const st = m.u32(seq + 4);
  if (st === 1 || st === 2) return 0;
  wrapped(g, 'AIL_stop_sequence', () => stopSequence(g, seq));
  m.w32(seq + 4, 2);
  if (m.u32(seq + 0x28) !== 0) callback(g, m.u32(seq + 0x28), 0xb252e, seq);
  return 0;
}

// FUN_000b25c0 AIL_set_sequence_volume(seq, volume, ms)
export function setSequenceVolume(g, seq, vol, ms) {
  const m = g.m;
  if (seq === 0) return 0;
  const mdi = m.u32(seq);
  m.w32(mdi + 0x14, m.u32(mdi + 0x14) + 1);
  m.w32(seq + 0x3c, vol);
  if (m.u32(seq + 0x38) === m.u32(seq + 0x3c)) {
    m.w32(mdi + 0x14, m.u32(mdi + 0x14) - 1);
    return 0;
  }
  if (ms === 0) m.w32(seq + 0x38, m.u32(seq + 0x3c));
  else {
    const us = Math.imul(ms | 0, 1000); // ms + 124 ms, times 8
    const d = Math.abs((m.s32(seq + 0x38) - m.s32(seq + 0x3c)) | 0);
    m.w32(seq + 0x40, 0);
    m.w32(seq + 0x44, Math.trunc(us / d));
  }
  refreshVolume(g, seq);
  m.w32(mdi + 0x14, m.u32(mdi + 0x14) - 1);
  return 0;
}

// FUN_000b2690 AIL_set_XMIDI_master_volume(mdi, volume): the controller-7 values of every
// playing sequence are sent again, scaled by it (FUN_000b0350)
export function setXmidiMasterVolume(g, mdi, vol) {
  const m = g.m;
  if (vol >>> 0 === m.u32(mdi + 0x1b0)) return 0;
  m.w32(mdi + 0x1b0, vol);
  m.w32(mdi + 0x14, m.u32(mdi + 0x14) + 1);
  let p = m.u32(mdi + 0x18);
  for (let n = m.u32(mdi + 0x1c); n !== 0; n = (n - 1) >>> 0, p += SEQ_SIZE) {
    if (m.u32(p + 4) === 4) refreshVolume(g, p);
  }
  m.w32(mdi + 0x14, m.u32(mdi + 0x14) - 1);
  return 0;
}

// FUN_000b2a70 AIL_register_trigger_callback: returns the previous callback
export function registerTriggerCallback(g, seq, cb) {
  if (seq === 0) return 0;
  const old = g.m.u32(seq + 0x20);
  g.m.w32(seq + 0x20, cb);
  return old;
}
