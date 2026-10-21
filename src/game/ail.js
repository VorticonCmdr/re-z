// Miles Sound System (AIL 3.x) boundary of ZED.EXE: the single entry point for every AIL_* call
// the game makes, used by the level-init sound module (./sound.js) and the main-loop sample
// layer (./subsys/sound.js).
//
// What is game code and what is environment:
//   - The AIL API is linked into ZED.EXE: the wrappers 0x9f74f..0xa4000 (one per AIL_* name,
//     identified by their debug format strings 0x147ead..) and the mixer-side library
//     0xad9f0..0xaf1ee. The sample functions of that library only touch memory (the HSAMPLE
//     records, 0x894 bytes each, in the sound block 0x84c000..), so they are ported here
//     (LIB below) and their memory effects are byte-exact.
//   - The digital driver structure HDIGDRIVER ([0x1e4888] = 0x19f1b8 in the reference run) is
//     built by AIL_install_DIG_driver at boot (not ported) inside the Watcom DPMI block
//     0x19f000, which no capture covers. The fields the sample functions read are therefore
//     environment facts that the host installs into memory with installDigDriver() (see
//     REFERENCE_DIG for the values of the reference run and their evidence). The library reads
//     them from memory like the original does; AIL_set_digital_master_volume writes +0x68.
//   - The runtime-loaded .DIG driver (real-mode code reached through INT 66h, FUN_000ac9fb) is
//     environment: `g.env.audio.callDriver(fn, regs)`; its own memory is driver state.
//   - The XMIDI sequence API (allocate/release/init/start/stop/end, sequence and master
//     volume, trigger callback, branch index) is library code and ported (src/game/xmidi.js);
//     the .MDI driver's answer to the timbre install (function 0x503) is environment
//     (audio.mdiDriver). Other AIL calls without a port are forwarded to
//     `g.env.audio.<AIL name>(...args)`; the values the game uses (RETURNS) are environment
//     inputs (referenceAudio() gives the reference run's values).
//   - The services the Miles timer interrupt runs (src/game/miles.js): the sample mixer
//     0xadd10 (positions, loop counts, done status, and the mixed PCM in the build buffer,
//     bit-exact) and the XMIDI sequencer 0xb0cc0 (src/game/xmidi.js, HSEQUENCE records,
//     trigger callbacks) are ported. Environment: the sound card's DMA clock (which half of the
//     DMA buffer is playing, audio.dmaHalf(), advanced by audio.pitInterrupt(us)), the driver
//     structures' facts (installDigDriver), and the audio output: the DMA halves the copy
//     FUN_000bd3eb fills (audio.dmaWrite(half, bytes), optional) and the MIDI stream
//     (audio.midiMessage / audio.midiSysex); src/host/sound.js renders them.
import { S } from './memory.js';
import {
  branchIndex, allocateSequence, releaseSequence, initSequence, startSequence, stopSequence, endSequence,
  setSequenceVolume, setXmidiMasterVolume, registerTriggerCallback, output as mdiOutputRaw,
} from './xmidi.js';
import { copyBuild, clearBuild, apiLock, apiUnlock } from './miles.js';
import { ailDelay, timerStop, timePoint } from './timepoint.js';

const NEST = 0x1fc5e4; // API nesting counter, +1/-1 around every call (net zero)
const DEBUG_LOG = 0x1fc5d4; // AIL debug trace file (off in the reference setup)
const HS_SIZE = 0x894;

// Values the reference setup's environment supplied (SBPRO2 digital + MDI drivers):
//   dig: HDIGDRIVER fields, evidence in docs/re/NOTES.md "Miles sample API":
//     format (+0x18) 2 = DIG_F_STEREO_8: the volume tables of a mono sample are built on the
//       stereo path (both pan tables written) [obs: select_move seg_205]; 3 would do the same
//       for these calls, SB Pro output is 8-bit [?: 2 vs 3 not distinguished by a capture].
//     sampleBase (+0x5c) 0x84c038, sampleCount (+0x60) 16: the 16 records 0x84c038 + i*0x894
//       carry the driver pointer at +0 and the next one does not [obs: seg_205 entry].
//     dmaActive (+0x54): whether the driver's DMA runs (start_sample calls the driver with
//       0x401 when it is 0; the mixer stops it after three mixes without a playing sample).
//       Not observable in captured memory [?]; 0 is used: at the loop heads of the captures the
//       last mix had no playing sample ([0x1fe378] = 0) [obs: r260 start, p000].
//     masterVolume (+0x68) 0x28: set by the game itself, AIL_set_digital_master_volume with
//       [0x13446f] & 0x7f at level start (FUN_0004589b); [0x13446f] = 0x28 and the volume
//       tables written in seg_205 require exactly 0x28 [obs].
//     rate (+0x14) 11025: the mixer's step for a 13000 Hz sample is 0x12ddc = 13000 * 65536 /
//       11025 [obs: 0x144f88 = 0x2ddc0000, 0x144f8c = 1 in r260].
//     flags (+0x1c) 0: the copy into the DMA half leaves the mixer flags 0x10 [obs: 0x144f74 =
//       0x10 at rest in r260].
//     buildBase (+0x50) 0x402038, buildSize (+0x4c) 0x2000: [obs: 0x144f80 / 0x144f84]; 1024
//       output frames per mix [obs: p000, 0x4b7 source bytes per mix at step 0x12ddc].
//     lastHalf (+0x38): the half last mixed; the service leaves it in [0x1fe370] too, so it is
//       taken from there (game memory) unless given.
//     halfFrames (+0x48) 0x400: the frame count of the copy into a DMA half (FUN_000bd3eb, ECX);
//       read only by that copy (audio output). Not observed [?]: taken as the frames of one
//       build buffer, 0x2000 bytes / 8 (stereo dword accumulators), which the mixer fills per
//       half [obs: 1024 source bytes per mix at step 0x10000, p400 / seg_205 positions].
//   mdiDriverType 2 [obs: sequence prefix 'C']. (The sequence handle 0x404040 [obs: 0x1e0fc4
//   in level_load/level_start] is now the ported allocation's first free record.)
//   dmaHalfUs: the time the sound card takes to play one half of the DMA buffer, 1024 frames at
//     11025 Hz [approx: the card's real rate (SB Pro time constant) is not known; in the
//     breakpoint-driven DOSBox captures the DMA advances with host time, far faster than
//     emulated time (p000: five half buffers within six PIT periods), so captures do not
//     constrain it].
export const REFERENCE_DIG = {
  format: 2, sampleBase: 0x84c038, sampleCount: 16, dmaActive: 0, masterVolume: 0x28, rate: 11025, flags: 0,
  buildBase: 0x402038, buildSize: 0x2000, lastHalf: null, halfFrames: 0x400,
};
// HMDIDRIVER [0x1e4890] = 0x19f430 facts (src/game/xmidi.js): the 8 sequence records from
// 0x404040 carry the driver pointer at +0, the next one does not [obs: r260 start]; the XMIDI
// service period 8333 us (+0x10, used by volume/tempo ramps) = the period of its Miles timer
// [obs: timer slot 1]; no channel locks, no event trap; master volume +0x1b0 = 0x7f (the
// install's value, 0xb1a02; scales the controller-7 output).
export const REFERENCE_MDI = { sequenceBase: 0x404040, sequenceCount: 8, serviceUs: 8333, masterVolume: 0x7f };
export const AIL_REFERENCE = { sequenceHandle: 0x404040, mdiDriverType: 2, dmaHalfUs: 92880 };

// Install the environment's driver facts into the HDIGDRIVER structure [0x1e4888] and the
// HMDIDRIVER structure [0x1e4890].
export function installDigDriver(g, dig = REFERENCE_DIG, mdi = REFERENCE_MDI) {
  const d = g.d(0x1e4888);
  const m = g.m;
  m.w32(d + 0x14, dig.rate ?? REFERENCE_DIG.rate);
  m.w32(d + 0x18, dig.format);
  m.w32(d + 0x1c, dig.flags ?? REFERENCE_DIG.flags);
  m.w32(d + 0x38, dig.lastHalf ?? g.d(0x1fe370));
  m.w32(d + 0x48, dig.halfFrames ?? REFERENCE_DIG.halfFrames);
  m.w32(d + 0x4c, dig.buildSize ?? REFERENCE_DIG.buildSize);
  m.w32(d + 0x50, dig.buildBase ?? REFERENCE_DIG.buildBase);
  m.w32(d + 0x54, dig.dmaActive);
  m.w32(d + 0x58, dig.dmaActive ? 0 : 3);
  m.w32(d + 0x5c, dig.sampleBase);
  m.w32(d + 0x60, dig.sampleCount);
  m.w32(d + 0x64, g.d(0x1fe378));
  m.w32(d + 0x68, dig.masterVolume);
  if (mdi) installMdiDriver(g, mdi);
}

export function installMdiDriver(g, mdi = REFERENCE_MDI) {
  const p = g.d(0x1e4890);
  const m = g.m;
  m.w32(p + 0x10, mdi.serviceUs);
  m.w32(p + 0x14, 0);
  m.w32(p + 0x18, mdi.sequenceBase);
  m.w32(p + 0x1c, mdi.sequenceCount);
  m.w32(p + 0x1a0, 0);
  m.w32(p + 0x1a8, 0);
  m.w32(p + 0x1b0, mdi.masterVolume);
}

// The sound card's DMA as the DIG service sees it: the driver's current-half word, 0 when the
// DMA starts (driver function 0x401) and toggled every `halfUs` microseconds of PIT time. Which
// half the driver reports right after a start is not known [?]; with 0 the first mix waits
// for the first half to play unless the half last mixed was 1.
export function dmaClock(halfUs) {
  let running = false;
  let half = 0;
  let us = 0;
  const start = () => {
    running = true;
    half = 0;
    us = 0;
  };
  return {
    driverCall(fn) {
      if (fn === 0x401) start();
      else if (fn === 0x402) running = false;
    },
    pitInterrupt(dt) {
      if (!running) return;
      us += dt;
      while (us >= halfUs) {
        us -= halfUs;
        half ^= 1;
      }
    },
    // asked only while the driver structure says the DMA runs: a run that starts with the DMA
    // running starts the clock at the first question
    dmaHalf() {
      if (!running) start();
      return half;
    },
    // where the card is in the DMA buffer (for an audio output that follows this clock; read
    // only, never game input): running, the half playing, microseconds into it
    position: () => ({ running, half, us, halfUs }),
  };
}

// Environment provider of the reference run: the XMIDI/MDI answers, the DMA clock and sinks
// for the driver calls and the audio output.
export function referenceAudio(p = AIL_REFERENCE) {
  const zero = () => 0;
  const dma = dmaClock(p.dmaHalfUs);
  return {
    callDriver: (fn) => { // INT 66h driver function (0x401 start DMA, 0x402 stop); no result used
      dma.driverCall(fn);
      return 0;
    },
    pitInterrupt: (us) => dma.pitInterrupt(us),
    dmaHalf: () => dma.dmaHalf(),
    dmaPosition: () => dma.position(), // output side only (src/host/sound.js)
    midiMessage: zero, // channel message to the .MDI driver (status, d1, d2)
    midiSysex: zero, // System Exclusive message (live address, length)
    // .MDI driver function 0x503 (install the timbres of a sequence's TIMB list, read by the
    // driver from its GTL file SAMPLE.AD / SAMPLE.OPL): AX = 1, all installed (the driver
    // returns 0 only when the GTL file did not open; the install has both files) [?: answer
    // not observed in a capture]
    mdiDriver: (fn) => (fn === 0x503 ? { status: 1, timbre: 0 } : 0),
    AIL_MDI_driver_type: () => p.mdiDriverType, // 0xa351e (mdi)
  };
}

// environment calls whose result the game uses
const RETURNS = new Set(['AIL_MDI_driver_type']);

// FUN_000afc70: a channel message into the .MDI driver's buffer (output)
const mdiOutput = (g, status, d1, d2) => mdiOutputRaw(g, 'midiMessage', status >>> 0, d1, d2);

function env(g, name, args) {
  const a = g.env.audio;
  if (!a || typeof a[name] !== 'function') {
    g.unsupported('env.audio', `Miles call ${name} has no environment provider`);
    return 0;
  }
  const r = a[name](...args);
  if (RETURNS.has(name)) {
    if (typeof r !== 'number') g.unsupported('env.audio', `${name} returned no value`);
    return r >>> 0;
  }
  return 0;
}

// One AIL_* call through its wrapper (e.g. 0xa0e8d): nesting counter, debug trace gate, call.
// API entries whose effect on what the PIT interrupts do (start or stop a sample or sequence)
// makes them time points (src/game/timepoint.js): their wrapper addresses, passed by every call
// through the wrapper (the game's and the library's own, e.g. src/game/xmidi.js wrapped)
export const TIMED_ENTRIES = { AIL_start_sample: 0xa1355, AIL_end_sample: 0xa149c, AIL_start_sequence: 0xa2c08,
  AIL_stop_sequence: 0xa2c75, AIL_end_sequence: 0xa2d4f };

export function ail(g, name, ...args) {
  if (g.d(DEBUG_LOG) !== 0) g.unsupported(DEBUG_LOG, `AIL debug trace log (${name})`);
  if (TIMED_ENTRIES[name]) timePoint(g, TIMED_ENTRIES[name]);
  const depth = g.d(NEST);
  g.setd(NEST, depth + 1);
  const f = LIB[name];
  const r = f ? f(g, ...args) : env(g, name, args);
  g.setd(NEST, g.d(NEST) - 1);
  // dev aid (tools/dev/ail_script.mjs): the answers of the game's own calls to the sample
  // handle allocator and the status query, replayed by the oracle (emu_m2.py --ail-returns)
  if (g.ailLog && depth === 0 && (name === 'AIL_allocate_sample_handle' || name === 'AIL_sample_status')) g.ailLog.push([name, r >>> 0]);
  return r >>> 0;
}

// --- sample library (0xad9f0..0xaf1ee). The lock pair 0x9fc12/0x9fc17 (+1/-1 on 0x144262,
// src/game/miles.js apiLock: PIT interrupts inside it defer the timer callbacks)
// around allocate is net zero.

const panTable = (g, i) => g.b(0x144c84 + i);

// FUN_000ad9f0: clamp volume/pan and build the sample's scale tables (+0x48: 256 dwords left
// or mono, +0x448: 256 dwords right) from volume x master volume and the pan table 0x144c84
function buildVolume(g, h) {
  const m = g.m;
  const clamp = (o) => {
    const v = m.s32(h + o);
    if (v > 0x7f) m.w32(h + o, 0x7f);
    else if (v < 0) m.w32(h + o, 0);
  };
  clamp(0x40);
  clamp(0x44);
  const dig = m.u32(h);
  let t = Math.trunc(Math.imul(m.s32(h + 0x40), m.s32(dig + 0x68)) / 0x7f);
  const pan = m.s32(h + 0x44);
  if (t < 0) t = 0;
  if (t > 0x7f) t = 0x7f;
  const type = m.s32(h + 0x34);
  if (type === 1 || type === 3) {
    m.w32(h + 0x48, Math.trunc(Math.imul(panTable(g, 0x7f - pan), t) / 0x7f));
    m.w32(h + 0x448, Math.trunc(Math.imul(panTable(g, pan), t) / 0x7f));
    return;
  }
  if (t !== 0) t++;
  const fmt = m.s32(dig + 0x18);
  const stereo = fmt === 2 || fmt === 3 || ((fmt === 0 || fmt === 1) && (type === 2 || type === 3));
  const step = t << 8;
  const neg = ((t << 17) - t) << 15; // = -t * 0x8000 (32-bit)
  const signed = (m.u8(h + 0x38) & 1) !== 0;
  let a = h + 0x48;
  let b = h + 0x448;
  // the 256 entries: unsigned 8-bit data runs -0x8000..0x7f00 in one loop; with flag bit 0
  // the first 128 entries hold 0..0x7f00 and the last 128 -0x8000..-0x100
  const starts = signed ? [[0, 128], [neg, 128]] : [[neg, 256]];
  if (stereo) {
    const bl = panTable(g, 0x7f - pan);
    const si = panTable(g, pan);
    for (const [c0, n] of starts) {
      let c = c0;
      for (let i = 0; i < n; i++) {
        const s = c >> 7;
        m.w32(a, Math.imul(s, bl) >> 7);
        m.w32(b, Math.imul(s, si) >> 7);
        a += 4;
        b += 4;
        c = (c + step) | 0;
      }
    }
    return;
  }
  for (const [c0, n] of starts) {
    let c = c0;
    for (let i = 0; i < n; i++) {
      m.w32(a, c >> 7);
      a += 4;
      c = (c + step) | 0;
    }
  }
}

// FUN_000aed90 AIL_init_sample
function initSample(g, h) {
  if (h === 0) return 0;
  const m = g.m;
  m.w32(h + 0x4, 2);
  for (const o of [0x8, 0x10, 0x18, 0x20, 0xc, 0x14, 0x1c]) m.w32(h + o, 0);
  m.w32(h + 0x24, 1);
  m.w32(h + 0x28, 0);
  m.w32(h + 0x2c, 0xfffffffe);
  m.w32(h + 0x30, 1);
  m.w32(h + 0x34, 0);
  m.w32(h + 0x38, 0);
  m.w32(h + 0x40, g.d(0x1fe2c8)); // default volume
  m.w32(h + 0x3c, 0x2b11);
  const fmt = m.u32(m.u32(h) + 0x18);
  m.w32(h + 0x44, fmt === 0 || fmt === 1 ? 0 : 0x40);
  m.w32(h + 0x848, 0);
  m.w32(h + 0x84c, 0);
  m.w32(h + 0x850, 0);
  buildVolume(g, h);
  return 0;
}

// FUN_000aed10 AIL_allocate_sample_handle: the first record with status 1 (free), initialised
function allocateSample(g, dig) {
  const m = g.m;
  const n = m.s32(dig + 0x60);
  if (n <= 0 && m.u32(dig + 0x5c) === 0) {
    g.unsupported('env.audio', 'HDIGDRIVER facts not installed (installDigDriver)');
    return 0;
  }
  apiLock(g); // 0xaed16
  let i = 0;
  if (n > 0) {
    let p = m.u32(dig + 0x5c);
    while (m.u32(p + 4) !== 1) {
      i++;
      p += HS_SIZE;
      if (i >= m.s32(dig + 0x60)) break;
    }
  }
  if (i === m.s32(dig + 0x60)) {
    m.copy(S(0x1fe198), S(0x148c30), 23); // AIL error text "Out of sample handles\n"
    apiUnlock(g);
    return 0;
  }
  const h = (m.u32(dig + 0x5c) + Math.imul(i, HS_SIZE)) >>> 0;
  ail(g, 'AIL_init_sample', h);
  apiUnlock(g); // 0xaed72
  return h;
}

// FUN_000af0c0 AIL_end_sample
function endSample(g, h) {
  if (h === 0) return 0;
  const m = g.m;
  const st = m.u32(h + 4);
  if (st === 1 || st === 2) return 0;
  m.w32(h + 4, 2);
  if (m.u32(h + 0x84c) !== 0) g.unsupported(0xaf0e8, 'sample end-of-buffer callback');
  if (m.u32(h + 0x850) !== 0) g.unsupported(0xaf0fb, 'sample end-of-sample callback');
  return 0;
}

// FUN_000aefc0 AIL_start_sample
function startSample(g, h) {
  if (h === 0) return 0;
  const m = g.m;
  if (m.u32(h + 4) === 1) return 0;
  const buf = h + m.u32(h + 0x28) * 4;
  if (m.u32(buf + 0x10) === 0 || m.u32(buf + 0x8) === 0) return 0;
  m.w32(buf + 0x18, 0);
  m.w32(h + 4, 4);
  const dig = m.u32(h);
  if (m.u32(dig + 0x54) !== 0) return 0;
  // driver function 0x401 (start DMA) with CX = word [dig+0x14], DX = word [dig+0x18]; SI/DI
  // of the register block are uninitialised stack words in the original
  ail(g, 'callDriver', 0x401, { cx: m.u16(dig + 0x14), dx: m.u16(dig + 0x18) });
  m.w32(dig + 0x54, 1);
  return 0;
}

const LIB = {
  AIL_allocate_sample_handle: allocateSample, // 0xa0e8d -> 0xaed10
  AIL_release_sample_handle: (g, h) => { // 0xa1071 -> 0xaed80
    if (h !== 0) g.m.w32(h + 4, 1);
    return 0;
  },
  AIL_init_sample: initSample, // 0xa10de -> 0xaed90
  AIL_sample_status: (g, h) => (h === 0 ? 0 : g.m.u32(h + 4)), // -> 0xaee60
  AIL_set_sample_address: (g, h, addr, len) => { // 0xa1251 -> 0xaee70
    if (h === 0) return 0;
    g.m.w32(h + 0xc, 0);
    g.m.w32(h + 0x14, 0);
    g.m.w32(h + 0x8, addr);
    g.m.w32(h + 0x10, len);
    return 0;
  },
  AIL_set_sample_type: (g, h, format, flags) => { // 0xa12d3 -> 0xaeea0
    if (h === 0) return 0;
    if (g.m.u32(h + 0x34) === format >>> 0 && g.m.u32(h + 0x38) === flags >>> 0) return 0;
    g.m.w32(h + 0x34, format);
    g.m.w32(h + 0x38, flags);
    buildVolume(g, h);
    return 0;
  },
  AIL_set_sample_playback_rate: (g, h, rate) => { // 0xa1509 -> 0xaeee0
    if (h !== 0) g.m.w32(h + 0x3c, rate);
    return 0;
  },
  AIL_set_sample_volume: (g, h, v) => { // 0xa157f -> 0xaef00
    if (h === 0 || g.m.u32(h + 0x40) === v >>> 0) return 0;
    g.m.w32(h + 0x40, v);
    buildVolume(g, h);
    return 0;
  },
  AIL_set_sample_pan: (g, h, v) => { // 0xa15f5 -> 0xaef30
    if (h === 0 || g.m.u32(h + 0x44) === v >>> 0) return 0;
    g.m.w32(h + 0x44, v);
    buildVolume(g, h);
    return 0;
  },
  AIL_set_sample_loop_count: (g, h, n) => { // 0xa166b -> 0xaefb0
    if (h !== 0) g.m.w32(h + 0x30, n);
    return 0;
  },
  AIL_start_sample: startSample, // 0xa1355 -> 0xaefc0
  AIL_end_sample: endSample, // 0xa149c -> 0xaf0c0
  AIL_branch_index: branchIndex, // 0xa3d39 -> 0xb29c0
  AIL_allocate_sequence_handle: allocateSequence, // 0xa29bd -> 0xb1ed0
  AIL_release_sequence_handle: releaseSequence, // 0xa2aa2 -> 0xb1f50
  AIL_init_sequence: initSequence, // 0xa2b0f -> 0xb1f70
  AIL_start_sequence: startSequence, // 0xa2c08 -> 0xb2360
  AIL_stop_sequence: stopSequence, // 0xa2c75 -> 0xb23a0
  AIL_end_sequence: endSequence, // 0xa2d4f -> 0xb2500
  AIL_set_sequence_volume: setSequenceVolume, // 0xa2e3e -> 0xb25c0
  AIL_set_XMIDI_master_volume: setXmidiMasterVolume, // 0xa32ca -> 0xb2690
  AIL_register_trigger_callback: registerTriggerCallback, // 0xa3e9c -> 0xb2a70
  AIL_set_digital_master_volume: (g, dig, v) => { // 0xa1b5a -> 0xaf1b0
    const m = g.m;
    m.w32(dig + 0x68, v);
    for (let i = 0; i < m.s32(dig + 0x60); i++) {
      const h = (m.u32(dig + 0x5c) + Math.imul(i, HS_SIZE)) >>> 0;
      if (m.u32(h + 4) !== 1) buildVolume(g, h);
    }
    return 0;
  },
};

// --- timer service API (0xac35c..0xacd2e) and start-up/shutdown (0xad4ef, 0xad601): the
// library's own memory (timer table 0x1440cc.., PIT period 0x14425a, divisor 0x144256, the
// preferences 0x1fe2b4, the driver list 0x1fe158) is ported; the hardware (PIT ports, the
// INT 8 vector, DPMI page locks) and the driver loaders are environment.

const T_CB = 0x1440cc;
const T_ST = 0x14410c;
const T_ACC = 0x14414c;
const T_PER = 0x14418c;
const T_PEND = 0x1441cc;
const T_DATA = 0x14420c;
const PIT_US = 0x14425a;
const DIVISOR = 0x144256;
const PREFS = 0x1fe2b4;
const DRIVERS = 0x1fe158; // 16 installed driver descriptors
const fill16 = (g, a, v) => { for (let i = 0; i < 16; i++) g.setd(a + i * 4, v); };

// FUN_000ac4cc / FUN_000ac49c: PIT divisor for a period in microseconds (0 = 65536 for the
// BIOS rate 0xd68d and above); the port writes are hardware
function pitProgram(g, us) {
  const d = us >>> 0 >= 0xd68d ? 0 : Math.floor((us * 10000) / 0x20bc);
  g.setd(DIVISOR, d);
}

// FUN_000ac4ff: the PIT runs at the shortest period of the timers in use
function retime(g) {
  let min = 0xffffffff;
  for (let o = 0; o < 0x40; o += 4) {
    if (g.d(T_ST + o) !== 0 && g.d(T_PER + o) < min) min = g.d(T_PER + o);
  }
  if (min === g.d(PIT_US)) return;
  g.setd(PIT_US, min);
  pitProgram(g, min);
  fill16(g, T_ACC, 0);
}

const DIG_SHUTDOWN = 0xae4c0;
const MDI_SHUTDOWN = 0xb1550;

// FUN_000ae4c0: the digital driver's shutdown callback (argument: HDIGDRIVER)
function digShutdown(g, dig) {
  const m = g.m;
  if (m.u32(dig + 0x54) !== 0) {
    ail(g, 'callDriver', 0x402, { cx: 0, dx: 0 }); // stop the DMA
    m.w32(dig + 0x54, 0);
    clearBuild(g, dig); // FUN_000bd47e
    copyBuild(g, dig, 0); // FUN_000bd3eb(dig, 0), (dig, 1): silence into both DMA halves (output)
    copyBuild(g, dig, 1);
    ail(g, 'AIL_delay', 10);
  }
  ail(g, 'AIL_release_timer_handle', m.u32(dig + 0xc));
}

// FUN_000b1550: the MIDI driver's shutdown callback (argument: HMDIDRIVER)
function mdiShutdown(g, mdi) {
  const m = g.m;
  for (let i = 0; i < m.s32(mdi + 0x1c); i++) ail(g, 'AIL_end_sequence', (m.u32(mdi + 0x18) + i * 0x718) >>> 0);
  ail(g, 'AIL_release_timer_handle', m.u32(mdi + 0xc));
}

// the library side of AIL_install_DIG_INI / AIL_install_MDI_INI (FUN_000aec50 -> driver file
// loader 0xa0d33.., FUN_000b1d20 ..): the loader (environment: audio.installDriver) reads the
// driver file, initialises the card and builds the driver structures; it returns the status
// (0 installed, 1 no device, else error), the driver structure and its descriptor (the
// descriptor goes into the driver list 0x1fe158 [obs: boot call0.out, DIG then MDI]). The
// library then (0xaea4c.. / 0xb1a45..) frees the sample records, registers the driver's service
// timer, points the descriptor's shutdown callback at itself and starts the timer.
function installDriver(g, kind, out) {
  const a = g.env.audio;
  if (!a || typeof a.installDriver !== 'function') {
    g.unsupported('env.audio', 'driver loader audio.installDriver missing');
    return 2;
  }
  const r = a.installDriver(kind);
  if (!r || typeof r !== 'object') { g.unsupported('env.audio', 'installDriver returned no result'); return 2; }
  if (r.status !== 0) return r.status >>> 0;
  const m = g.m;
  const drv = r.driver >>> 0;
  m.w32(out, drv);
  m.w32(r.descriptor + 0x20, r.descriptorTimer ?? 0xffffffff); // loader-built descriptor field
  for (let i = 0; i < 16; i++) {
    if (g.d(DRIVERS + i * 4) === 0) { g.setd(DRIVERS + i * 4, r.descriptor); break; }
  }
  // the loader read the driver file into a C heap block, copied it to DOS memory and freed the
  // block; the library's next allocations reuse it (the MIDI sequence records), so the file's
  // bytes stay where nothing writes them (environment: r.image = { addr, data }, optional)
  if (r.image) driverImage(g, r.image);
  if (kind === 'dig') {
    if (out !== S(0x1e4888)) g.unsupported(0xaec50, 'DIG driver handle outside 0x1e4888');
    installDigDriver(g, r.facts || REFERENCE_DIG, null); // the structure the loader built
    for (let i = 0; i < m.s32(drv + 0x60); i++) {
      const h = (m.u32(drv + 0x5c) + i * HS_SIZE) >>> 0;
      m.w32(h + 4, 1);
      m.w32(h, drv);
    }
  } else {
    if (out !== S(0x1e4890)) g.unsupported(0xb1d20, 'MDI driver handle outside 0x1e4890');
    installMdiDriver(g, r.facts || REFERENCE_MDI);
    // 0xb19a3: the sequence records are free (status 1) and point at the driver
    for (let i = 0; i < m.s32(drv + 0x1c); i++) {
      const s = (m.u32(drv + 0x18) + i * 0x718) >>> 0;
      m.w32(s + 4, 1);
      m.w32(s, drv);
    }
  }
  const t = ail(g, 'AIL_register_timer', S(kind === 'dig' ? 0xadd10 : 0xb0cc0));
  m.w32(drv + 0xc, t);
  if (t === 0xffffffff) { g.unsupported(0xaea88, 'no free Miles timer for the driver service'); return 2; }
  ail(g, 'AIL_set_timer_user', t, drv);
  if (kind === 'dig') {
    ail(g, 'AIL_set_timer_frequency', t, g.d(PREFS)); // DIG_SERVICE_RATE
    ail(g, 'AIL_start_timer', t);
    m.w32(r.descriptor + 0x24, S(DIG_SHUTDOWN));
    m.w32(r.descriptor + 0x28, drv);
    clearBuild(g, drv); // FUN_000bd47e
    copyBuild(g, drv, 0); // FUN_000bd3eb(dig, 0) and (dig, 1): silence into both DMA halves
    copyBuild(g, drv, 1);
  } else {
    m.w32(r.descriptor + 0x24, S(MDI_SHUTDOWN));
    m.w32(r.descriptor + 0x28, drv);
    // 0xb1ae0: per channel the controller resets go to the driver (FUN_000afc70, output:
    // audio.midiMessage): bank 0, program 0, pitch bend centre, controller 0x70 0, modulation 0,
    // volume [0x1fe2e8], pan 0x40, expression 0x7f, sustain 0, reverb 0x28, chorus 0, RPN 0 /
    // 0, data entry LSB 0, data entry [0x1fe2f4] (pitch bend range); AIL_delay(3) after
    // channels 0, 4, 8 and 12
    for (let ch = 0; ch < 16; ch++) {
      const msgs = [[0xb0, 0x72, 0], [0xc0, 0, 0], [0xe0, 0, 0x40], [0xb0, 0x70, 0], [0xb0, 1, 0],
        [0xb0, 7, g.d(0x1fe2e8)], [0xb0, 0x0a, 0x40], [0xb0, 0x0b, 0x7f], [0xb0, 0x40, 0], [0xb0, 0x5b, 0x28],
        [0xb0, 0x5d, 0], [0xb0, 0x64, 0], [0xb0, 0x65, 0], [0xb0, 0x26, 0], [0xb0, 6, g.d(0x1fe2f4)]];
      for (const [st, d1, d2] of msgs) mdiOutput(g, st | ch, d1, d2 & 0xff);
      if ((ch & 3) === 0) ail(g, 'AIL_delay', 3);
    }
    ail(g, 'AIL_set_timer_frequency', t, g.d(PREFS + 0x2c)); // MDI_SERVICE_RATE
    ail(g, 'AIL_start_timer', t);
  }
  return 0;
}

// the driver file's bytes where the loader read them
function driverImage(g, { addr, data }) {
  g.m.set(addr, data);
}

// The links the driver installs wrote into the driver structures and descriptors (the DPMI block
// 0x19f000.., outside memory images taken from 0x21f000 such as the DOSBox run captures):
// each driver's service timer handle (+0xc: the timer slot whose callback is its service) and
// each descriptor's shutdown callback (+0x24, +0x28) and descriptor timer (+0x20), as
// installDriver leaves them. For replays that start from such an image.
export function restoreDriverLinks(g, drivers) {
  const m = g.m;
  for (const [kind, service, shutdown] of [['dig', 0xadd10, DIG_SHUTDOWN], ['mdi', 0xb0cc0, MDI_SHUTDOWN]]) {
    const { driver, descriptor } = drivers[kind];
    let t = 0xffffffff;
    for (let o = 0; o < 0x3c; o += 4) if (g.d(T_CB + o) === S(service) && g.d(T_ST + o) !== 0) t = o;
    if (t === 0xffffffff) { g.unsupported(service, `no running timer for the ${kind} service`); return; }
    m.w32(driver + 0xc, t);
    m.w32(descriptor + 0x20, 0xffffffff);
    m.w32(descriptor + 0x24, S(shutdown));
    m.w32(descriptor + 0x28, driver);
  }
}

// FUN_000ad3db: uninstall one driver (descriptor `desc`)
function uninstallDriver(g, desc) {
  const m = g.m;
  const cb = m.u32(desc + 0x24);
  if (cb === S(DIG_SHUTDOWN)) digShutdown(g, m.u32(desc + 0x28));
  else if (cb === S(MDI_SHUTDOWN)) mdiShutdown(g, m.u32(desc + 0x28));
  else if (cb !== 0) g.unsupported(0xad3ec, `driver shutdown callback 0x${cb.toString(16)}`);
  if (m.u32(desc + 0x20) !== 0xffffffff) ail(g, 'AIL_release_timer_handle', m.u32(desc + 0x20));
  env(g, 'uninstallDriver', [desc]); // driver function 0x306, INT 66h vector, DOS memory
  // the library frees the driver's heap blocks: what the run-time's free writes into them
  // (environment, optional: audio.uninstallWrites(desc) -> [[addr, dword], ...])
  const a = g.env.audio;
  if (a && typeof a.uninstallWrites === 'function') for (const [addr, v] of a.uninstallWrites(desc)) g.m.w32(addr, v);
  for (let i = 0; i < 16; i++) if (g.d(DRIVERS + i * 4) === desc) g.setd(DRIVERS + i * 4, 0);
}

// AIL_startup defaults (FUN_000ad4ef), preference number -> value
const DEFAULT_PREFS = [0xc8, 1, 0x8000, 0x64, 0x10, 0x64, 0x28f, 0, 0, 1, 0, 0x78, 8, 0x7f, 1, 0, 2, 1, 1];

// FUN_0009f909 AIL_startup (without the AIL_DEBUG trace set-up)
function startup(g) {
  if (g.d(0x143c18) === 0) g.setd(0x143c18, 1); // FUN_0009f74f: lock the API data once
  g.setd(0x1fc5d4, 0);
  g.setd(0x1fc5d8, 0);
  const envStrings = (g.env.boot && g.env.boot.envStrings) || [];
  if (envStrings.some((s) => s.toUpperCase().startsWith('AIL_DEBUG='))) {
    g.unsupported(0x9f93c, 'AIL_startup with AIL_DEBUG set (trace file)');
    return 0;
  }
  // FUN_000ad4ef
  if (g.d(0x144c80) === 0) g.setd(0x144c80, 1); // FUN_000acd53: lock the library data once
  DEFAULT_PREFS.forEach((v, n) => ail(g, 'AIL_set_preference', n, v));
  fill16(g, DRIVERS, 0);
  g.setb(0x1fe198, 0); // last error text
  // FUN_000ac564: the timer service
  g.setw(0x144266, (g.env.boot && g.env.boot.dataSelector) ?? 0x168); // DS for the ISR
  g.setd(0x14425e, 0);
  g.setd(0x144262, 0);
  g.setd(PIT_US, 0xffffffff);
  g.setd(0x144268, 0xffffffff);
  for (const a of [T_ST, T_ACC, T_PER, T_PEND]) fill16(g, a, 0);
  // the old INT 8 vectors (DOS/4GW: real mode via INT 31h/0200h, protected mode via INT 21h/35h)
  const v = g.env.boot || {};
  const pm = v.pmVectors && v.pmVectors[8];
  const rm = v.rmVectors && v.rmVectors[8];
  if (!pm || !rm) { g.unsupported('env.boot', 'INT 8 vectors for the Miles timer'); return 0; }
  g.setd(0x14424c, pm[1]);
  g.setw(0x144250, pm[0]);
  g.setd(0x144252, ((rm[0] << 16) | rm[1]) >>> 0);
  env(g, 'setTimerVector', []); // INT 21h/25h: INT 8 -> 0xac376
  g.setd(T_ST + 0x3c, 2); // slot 15: the BIOS clock chain
  ail(g, 'AIL_set_timer_period', 0x3c, 0xd68d);
  return 0;
}

// FUN_000ad601 AIL_shutdown
function shutdown(g) {
  for (let i = 15; i >= 0; i--) {
    const d = g.d(DRIVERS + i * 4);
    if (d !== 0) ail(g, 'AIL_uninstall_driver', d);
  }
  ail(g, 'AIL_release_all_timers');
  pitProgram(g, 0); // FUN_000ac652: PIT back to the BIOS rate, old INT 8 vector
  env(g, 'restoreTimerVector', []);
  return 0;
}

Object.assign(LIB, {
  AIL_startup: startup, // 0x9f909
  AIL_shutdown: shutdown, // 0x9fa85 -> 0xad601
  AIL_set_preference: (g, n, v) => { // 0x9fb18 -> 0xad194
    const a = PREFS + (n | 0) * 4;
    const old = g.d(a);
    g.setd(a, v);
    return old;
  },
  AIL_install_DIG_INI: (g, out) => installDriver(g, 'dig', out), // 0xa0c42 -> 0xaec50
  AIL_install_MDI_INI: (g, out) => installDriver(g, 'mdi', out), // 0xa277e -> 0xb1d20
  AIL_uninstall_driver: uninstallDriver, // 0xa0bd5 -> 0xad3db
  AIL_register_timer: (g, cb) => { // 0xa0372 -> 0xacb1e: returns the slot offset (slot * 4)
    for (let o = 0; o < 0x3c; o += 4) {
      if (g.d(T_ST + o) === 0) {
        g.setd(T_ST + o, 1);
        g.setd(T_CB + o, cb);
        return o;
      }
    }
    return 0xffffffff;
  },
  AIL_set_timer_user: (g, t, v) => { // 0xa045d -> 0xacb65
    if (t >>> 0 === 0xffffffff) return 0;
    const old = g.d(T_DATA + t);
    g.setd(T_DATA + t, v);
    return old;
  },
  AIL_set_timer_period: (g, t, us) => { // 0xa0550 -> 0xacc80
    g.setd(T_PER + t, us);
    g.setd(T_ACC + t, 0);
    retime(g);
    return 0;
  },
  AIL_set_timer_frequency: (g, t, hz) => { // 0xa05c6 -> 0xaccb0
    ail(g, 'AIL_set_timer_period', t, Math.floor(1000000 / (hz >>> 0)));
    return 0;
  },
  AIL_start_timer: (g, t) => { // 0xa0790 -> 0xacbd8
    if (t >>> 0 !== 0xffffffff && g.d(T_ST + t) === 1) g.setd(T_ST + t, 2);
    return 0;
  },
  AIL_release_timer_handle: (g, t) => { // 0xa092e -> 0xacb8d
    // the game's 70 Hz callback stops ticking here: a recorded environment delivers the ticks
    // the original took before (src/game/timepoint.js timerStop)
    if (t >>> 0 !== 0xffffffff && g.d(T_ST + t) === 2 && g.d(0x1440cc + t) === S(0x6e84c)) timerStop(g);
    if (t >>> 0 !== 0xffffffff) g.setd(T_ST + t, 0);
    return 0;
  },
  AIL_release_all_timers: (g) => { // 0xa099b -> 0xacbb4
    for (let o = 0x38; o >= 0; o -= 4) ail(g, 'AIL_release_timer_handle', o);
    return 0;
  },
  AIL_interrupt_divisor: (g) => g.d(DIVISOR), // 0xa06b2 -> 0xacd22
  AIL_delay: (g, n) => { // 0x9ffa7 -> 0xacad5: n vertical retraces (port 0x3da), one frame each
    ailDelay(g, n);
    return 0;
  },
  // streamed sample (the films' sound): double buffer +0x8/+0x10/+0x18/+0x20 per buffer,
  // +0x28 the buffer playing, +0x2c the last buffer handed out, +0x84c the end-of-buffer callback
  AIL_register_EOB_callback: (g, h, cb) => { // 0xa2263 -> 0xaf130
    if (h === 0) return 0;
    const old = g.m.u32(h + 0x84c);
    g.m.w32(h + 0x84c, cb);
    return old;
  },
  AIL_sample_position: (g, h) => (h === 0 ? 0 : g.m.u32(h + g.m.u32(h + 0x28) * 4 + 0x18)), // 0xa2091 -> 0xaef50
  AIL_load_sample_buffer: (g, h, buf, addr, len) => { // 0xa1f8c -> 0xaf2b0
    if (h === 0) return 0;
    const m = g.m;
    const b = h + (buf >>> 0) * 4;
    m.w32(b + 0x18, 0);
    m.w32(b + 0x20, len === 0 ? 1 : 0);
    m.w32(b + 0x10, len);
    m.w32(b + 0x8, addr);
    if (len === 0 || m.u32(h + 4) === 4) return 0;
    m.w32(h + 4, 4);
    const dig = m.u32(h);
    if (m.u32(dig + 0x54) !== 0) return 0;
    ail(g, 'callDriver', 0x401, { cx: m.u16(dig + 0x14), dx: m.u16(dig + 0x18) });
    m.w32(dig + 0x54, 1);
    return 0;
  },
  AIL_sample_buffer_ready: (g, h) => { // 0xa1ea7 -> 0xaf340
    if (h === 0) return 0xffffffff;
    const m = g.m;
    const last = m.u32(h + 0x2c);
    if (last === 0xfffffffe) { // first call after init: buffer 0
      m.w32(h + 0x24, 0);
      m.w32(h + 0x2c, 0xffffffff);
      return 0;
    }
    if (last === 0xffffffff) { // second call: buffer 1
      m.w32(h + 0x2c, m.u32(h + 0x28));
      return 1;
    }
    const cur = m.u32(h + 0x28);
    if (last === cur) return 0xffffffff;
    m.w32(h + 0x2c, cur);
    return (cur ^ 1) >>> 0;
  },
});
