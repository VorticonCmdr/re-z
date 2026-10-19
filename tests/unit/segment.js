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
// The Miles timer interrupt (200 Hz PIT, src/game/miles.js) between the steps of a pass:
// what it writes is ported (deterministic given the interrupt schedule), but a segment run
// does not deliver interrupts, so segment checks exclude it:
//   - the timer accumulators and due counts 0x14414c..0x14420c,
//   - the mixer statics 0x144f74..0x144f93 (FUN_000bd1d0 / FUN_000bd3eb),
//   - in every HSAMPLE record (0x84c038 + i * 0x894): status +4, positions +0x18/+0x1c,
//     current buffer +0x28, loop count +0x30,
//   - the 8 HSEQUENCE records 0x404040 + i * 0x718 (XMIDI service 0xb0cc0).
// The rest of the page 0x144000..0x145000 stays checked: the Miles library linked into
// ZED.EXE references it (lock counter 0x144262, pan table 0x144c84, read/written by
// src/game/ail.js) [static: tools/xref.py].
const HS = (i) => 0x84c038 + i * 0x894;
export const MILES_ISR_RANGES = [[S(0x14414c), S(0x14420c)], [S(0x144f74), S(0x144f94)],
  ...Array.from({ length: 16 }, (_, i) => [[HS(i) + 4, HS(i) + 8], [HS(i) + 0x18, HS(i) + 0x20],
    [HS(i) + 0x28, HS(i) + 0x2c], [HS(i) + 0x30, HS(i) + 0x34]]).flat(),
  [0x404040, 0x404040 + 8 * 0x718]];
// Never game state, not modelled, excluded everywhere:
//   - the timer interrupt's own stack 0x144b00..0x144c74 and its saved SS:ESP
//     0x144c74..0x144c7c: what the interrupt pushes depends on the interrupted instruction,
//   - the mixer's build buffer 0x402038..0x404038 ([dig+0x50], 0x2000 bytes): mixed audio,
//     read only by the copy into the DMA buffer (FUN_000bd3eb). The port mixes it bit-exactly
//     (tests/unit/mixer.test.js), but which mix it holds at a stop depends on the DMA clock
//     (host time in the captures), so stop-to-stop comparisons exclude it.
// [static: the only code that addresses them is the timer ISR 0xac376 (SS:ESP = 0x144c74) and
// the mixer through [dig+0x50]; tools/xref.py lists no other reference to 0x144b00..0x144c7c]
export const AUDIO_OUTPUT_RANGES = [[S(0x144b00), S(0x144c7c)], [0x402038, 0x404038]];
export const SOUND_ISR_RANGES = [...MILES_ISR_RANGES, ...AUDIO_OUTPUT_RANGES];
export const STACK_RANGE = [0x3f0000, 0x401630];

export function segmentExclusions() {
  const ex = [STACK_RANGE, ...SOUND_ISR_RANGES];
  for (const a of TIMER_ISR_STATIC) ex.push([S(a), S(a) + 1]);
  return ex;
}

// Whole-run replays (tools/dev/replay_run.mjs, tests/unit/replay.test.js) compare loop heads
// and deliver the timer ticks and the PIT interrupts, so they exclude only:
//   - the part of the stack a pass uses, 0x401000..0x401630 (ESP = 0x4015ac at the loop head;
//     the port does not model stack contents) [obs: r260, stale stack bytes differ at loop
//     heads down to 0x4013e0, none below], instead of STACK_RANGE, which also covers obj3
//     variables;
//   - the audio output (AUDIO_OUTPUT_RANGES);
//   - two DIG-service variables that depend on the DMA clock (environment, see
//     src/game/ail.js dmaClock): [0x1fe370] the half the DMA was playing at the last mix and
//     [0x1fe378] the number of samples in that mix (in the breakpoint-driven captures the DMA
//     runs on host time: r260 checkpoint 130 already shows the mix after the end of the sample
//     started 124 PIT periods earlier, which needs at least 8 half buffers, i.e. more than 1024
//     frames per 77 ms).
export const REPLAY_STACK_RANGE = [0x401000, 0x401630];
export const DMA_CLOCK_VARS = [[S(0x1fe370), S(0x1fe370) + 4], [S(0x1fe378), S(0x1fe378) + 4]];
export function replayExclusions() {
  return [REPLAY_STACK_RANGE, ...AUDIO_OUTPUT_RANGES, ...DMA_CLOCK_VARS];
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
