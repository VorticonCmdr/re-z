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
//   - The XMIDI/MDI API functions (sequences) are not ported, except AIL_branch_index
//     (src/game/xmidi.js): they are forwarded to `g.env.audio.<AIL name>(...args)`, and the
//     values the game uses (RETURNS) are environment inputs (referenceAudio() gives the
//     reference run's values).
//   - The services the Miles timer interrupt runs (src/game/miles.js): the sample mixer
//     0xadd10 (positions, loop counts, done status) and the XMIDI sequencer 0xb0cc0
//     (src/game/xmidi.js, HSEQUENCE records, trigger callbacks) are ported. Environment: the
//     sound card's DMA clock (which half of the DMA buffer is playing, audio.dmaHalf(), advanced
//     by audio.pitInterrupt(us)), the driver structures' facts (installDigDriver), and the
//     audio output (the mixed buffer, audio.midiMessage / audio.midiSysex). A host mixer can
//     read the HSAMPLE records (status +4 = 4 playing, address +8, length +0x10, position
//     +0x18, rate +0x3c, volume +0x40, pan +0x44, loop count +0x30).
import { S } from './memory.js';
import { branchIndex } from './xmidi.js';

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
//   sequenceHandle 0x404040 [obs: 0x1e0fc4 in level_load/level_start], mdiDriverType 2 [obs:
//   sequence prefix 'C'].
//   dmaHalfUs: the time the sound card takes to play one half of the DMA buffer, 1024 frames at
//     11025 Hz [approx: the card's real rate (SB Pro time constant) is not known; in the
//     breakpoint-driven DOSBox captures the DMA advances with host time, far faster than
//     emulated time (p000: five half buffers within six PIT periods), so captures do not
//     constrain it].
export const REFERENCE_DIG = {
  format: 2, sampleBase: 0x84c038, sampleCount: 16, dmaActive: 0, masterVolume: 0x28, rate: 11025, flags: 0,
  buildBase: 0x402038, buildSize: 0x2000, lastHalf: null,
};
// HMDIDRIVER [0x1e4890] = 0x19f430 facts (src/game/xmidi.js): the 8 sequence records from
// 0x404040 carry the driver pointer at +0, the next one does not [obs: r260 start]; the XMIDI
// service period 8333 us (+0x10, used by volume/tempo ramps) = the period of its Miles timer
// [obs: timer slot 1]; no channel locks, no event trap; master volume +0x1b0 (output only) [?].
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
    midiMessage: zero, // channel message to the .MDI driver (status, d1, d2)
    midiSysex: zero, // System Exclusive message (live address, length)
    AIL_allocate_sequence_handle: () => p.sequenceHandle, // 0xa29bd (mdi)
    AIL_release_sequence_handle: zero, // 0xa2aa2 (seq)
    AIL_init_sequence: zero, // 0xa2b0f (seq, data, track) -> status, unused
    AIL_start_sequence: zero, // 0xa2c08 (seq)
    AIL_stop_sequence: zero, // 0xa2c75 (seq)
    AIL_end_sequence: zero, // 0xa2d4f (seq)
    AIL_set_sequence_volume: zero, // 0xa2e3e (seq, volume, ms)
    AIL_set_XMIDI_master_volume: zero, // 0xa32ca (mdi, volume)
    AIL_MDI_driver_type: () => p.mdiDriverType, // 0xa351e (mdi)
    AIL_register_trigger_callback: zero, // 0xa3e9c (seq, callback live address)
  };
}

// environment calls whose result the game uses
const RETURNS = new Set(['AIL_allocate_sequence_handle', 'AIL_MDI_driver_type']);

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
export function ail(g, name, ...args) {
  if (g.d(DEBUG_LOG) !== 0) g.unsupported(DEBUG_LOG, `AIL debug trace log (${name})`);
  g.setd(NEST, g.d(NEST) + 1);
  const f = LIB[name];
  const r = f ? f(g, ...args) : env(g, name, args);
  g.setd(NEST, g.d(NEST) - 1);
  return r >>> 0;
}

// --- sample library (0xad9f0..0xaf1ee). The lock pair 0x9fc12/0x9fc17 (+1/-1 on 0x144262)
// around allocate is net zero and has no other effect.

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
    return 0;
  }
  const h = (m.u32(dig + 0x5c) + Math.imul(i, HS_SIZE)) >>> 0;
  ail(g, 'AIL_init_sample', h);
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
