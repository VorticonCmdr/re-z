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

const SEQ_SIZE = 0x718;
const callbacks = new Map(); // static address -> fn(g, ...args)

// Game code reached through a sequence callback pointer (e.g. the trigger callback
// FUN_0002314e, src/game/sound.js) registers here.
export function registerSequenceCallback(staticAddr, fn) {
  callbacks.set(staticAddr, fn);
}

function callback(g, ptr, where, ...args) {
  const f = callbacks.get(ptr - 0x20f000);
  if (!f) {
    g.unsupported(where, `XMIDI callback 0x${(ptr - 0x20f000).toString(16)} not ported`);
    return 0;
  }
  return f(g, ...args);
}

function output(g, name, ...args) {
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
    if (m.u32(seq + 4) === 4) sequencePeriod(g, seq);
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
    if (!(c > 0)) events(g, seq);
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
    if (i === 0x20) {
      g.unsupported(0xb11ea, 'XMIDI note queue full (AIL_stop_sequence)');
      return;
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
      if (lc - 1 === 0) {
        g.unsupported(0xb0f05, 'XMIDI end of sequence (AIL_stop_sequence)');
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
function refreshVolume(g, seq) {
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
function channelMessage(g, seq, status, d1, d2, fromSequence) {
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
