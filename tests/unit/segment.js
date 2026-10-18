// Segment checks: one main-loop step of a pass capture (tests/unit/passes.js) reproduced by
// the port. A segment ends at the next executed CALL site, so it covers: the subsystem call,
// the keyboard drain after it, inline code, and the next step's marker writes.
import { loadPass, memoryFrom } from './passes.js';
import { Game } from '../../src/game/core.js';
import { STEPS, keyboardDrain, INLINE_AFTER, marker } from '../../src/game/pass.js';
import { S } from '../../src/game/memory.js';
import { diffMemory } from './calls.js';

// Bytes changed by asynchronous interrupt handlers, not by the code of the segment.
// 70 Hz timer callback (0x6e84c) counters - see docs/re/NOTES.md "Timing":
export const TIMER_ISR_STATIC = [0xf3f13, 0xf3f14, 0xf3f15, 0xf3f16, 0xfe96a, 0xff344, 0xff345, 0x10cbfa, 0x10cbfb,
  0x10cbfc, 0x10cbfd, 0x10d4c6, 0x10d4c7, 0x10d4c8, 0x10d4c9, 0x115667, 0x129db3, 0x129db4, 0x129db5, 0x129db6,
  0x129df4, 0x129df5, 0x129df6, 0x129df7, 0x1d59f0, 0x1d59f1, 0x1d59f2, 0x1d59f3, 0x1d5b03, 0x1d5b04, 0x1d5a2c,
  0xd6a5c, 0xd6a5d, 0x1f242c, 0x1f242d, 0x1f242e, 0x1f242f, 0x1f2430, 0x1f2431, 0x1f2432, 0x1f2433, 0x10cc4f,
  0x10cc50, 0x10cc51, 0x10cc52];
// Miles sound driver state updated by its own interrupt (static addresses / live block)
// Written by the Miles sound interrupt while a sample plays: driver state at 0x144140..,
// 0x144c40.., 0x144f79, the sample structure byte 0x84c051, and the DMA/mix buffer in the
// DPMI block 0x402000..0x404800 [obs: identical runs in unrelated p400 segments (sample
// playing), e.g. update_group_timers, animation, monitor_speech].
// The channel block 0x144b00..0x144c80 is driver-owned too: no relocated reference of the game
// code points into 0x144000..0x145000; the only ones come from the linked Miles library (e.g.
// the lock counter 0x144262, the pan table 0x144c84 read by src/game/ail.js) [static:
// tools/xref.py], and 0x144ba0..0x144c3e change in p400 segments of unrelated steps.
// 0x84c03c / 0x84c050: play position fields of the playing HSAMPLE [obs: p400].
export const SOUND_ISR_RANGES = [[S(0x144140), S(0x1441a0)], [S(0x144b00), S(0x144c80)], [S(0x144f79), S(0x144f7a)],
  [0x84c03c, 0x84c03d], [0x84c050, 0x84c052], [0x402000, 0x404800]];
export const STACK_RANGE = [0x3f0000, 0x401630];

export function segmentExclusions() {
  const ex = [STACK_RANGE, ...SOUND_ISR_RANGES];
  for (const a of TIMER_ISR_STATIC) ex.push([S(a), S(a) + 1]);
  return ex;
}

// Locate the segment that starts at the CALL of step `site`.
export function segmentOf(pass, site) {
  const segs = pass.index.segments;
  const j = segs.findIndex((s) => parseInt(s.stop_at, 16) === site);
  if (j < 0) throw new Error(`site 0x${site.toString(16)} not executed in this capture`);
  return j + 1; // state before the call = stateAt(j+1), after the segment = stateAt(j+2)
}

export async function runStepSegment(passName, site, impl) {
  const pass = loadPass(passName);
  const k = segmentOf(pass, site);
  const mem = await memoryFrom(pass.stateAt(k), pass.lo);
  const g = new Game(mem, { strict: true });
  const i = STEPS.findIndex((s) => s[0] === site);
  if (i < 0) throw new Error('site not in STEPS');
  const [, , , , drain] = STEPS[i];
  impl(g);
  if (drain) keyboardDrain(g);
  const inl = INLINE_AFTER.get(site);
  if (inl) inl(g);
  const next = STEPS[i + 1];
  if (next && next[2]) marker(g, next[2], next[3], next[0]);
  return { g, expected: pass.stateAt(k + 1), lo: pass.lo };
}

// Environment for segment runs. Audio: any Miles call means an unexpected path unless a case
// supplies a provider, so the default provider refuses it (the test fails) instead of inventing
// a driver answer. Video: DAC writes are recorded (output only).
export function strictEnv() {
  const calls = [];
  const audio = new Proxy({}, {
    get: (_, name) => (...args) => {
      throw new Error(`unexpected Miles call ${String(name)}(${args.map((a) => '0x' + (a >>> 0).toString(16)).join(',')})`);
    },
  });
  return { audio, video: { setDac: (...a) => calls.push(['dac', ...a]) }, calls };
}

export function withEnv(impl, env) {
  return (g) => {
    g.env = env;
    return impl(g);
  };
}

// Diff of one step segment of a pass capture against the port. The segment of the last step
// (0x17724) runs into the tail: the pass counter (0x17729), the keyboard drain (0x1772f) and
// the marker of 0x49072 (0x1774a, site 0x1778f) belong to it; the shared harness stops at the
// next STEPS entry, so they are applied here.
export async function stepDiff(passName, site, impl, exclusions = segmentExclusions()) {
  const i = STEPS.findIndex((s) => s[0] === site);
  const next = STEPS[i + 1];
  const wrapped = (g) => {
    const r = impl(g);
    if (!next) {
      g.setd(0xf3f78, g.d(0xf3f78) + 1);
      keyboardDrain(g);
      marker(g, 0x49072, 0x1774a, 0x1778f);
    }
    return r;
  };
  const { g, expected, lo } = await runStepSegment(passName, site, wrapped);
  return { ...diffMemory(g.m, expected, exclusions, lo), g, expected, lo };
}
