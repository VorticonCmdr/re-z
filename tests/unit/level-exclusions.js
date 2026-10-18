// Byte ranges (live addresses) the level-init comparisons do not check, each with its reason.
// Every range is listed here and nowhere else; the tests assert the exact number of bytes that
// still differ outside these ranges. See docs/evidence/level-init.md ("Exclusions").
//
// tests: which comparisons a range applies to ('load', 'start', 'chain').
const D = 0x1fe000; // obj3 static -> live
const ALL = ['load', 'start', 'chain'];
const isr = (a, n, what) => ({ lo: a + D, hi: a + D + n, tests: ALL, reason: `70 Hz timer ISR (FUN_0006e84c): ${what}` });

export const LEVEL_EXCLUSIONS = [
  // --- 70 Hz timer interrupt: how many ticks fall into the load and where is real-time
  // behaviour of the DOSBox run, not game logic (the port runs synchronously)
  isr(0xd6a5c, 4, 'level clock (seconds), +1 every 70 ticks'),
  isr(0xf3f13, 4, 'tick counter'),
  isr(0xfe96a, 1, 'ticks since the last frame (reset by the swap wait)'),
  isr(0xfe96d, 1, 'elapsed ticks stored by the swap wait FUN_00081712 (never read)'),
  isr(0xfe96f, 7, 'VGA register reads stored by the pointer redraw FUN_0008153d/815b4 (ISR callback 0x807d8)'),
  isr(0xff344, 2, 'pointer blink state'),
  isr(0x10cbfa, 4, 'tick counter'),
  isr(0x10cc4f, 4, 'countdown'),
  isr(0x10d4c6, 4, 'wait counter of FUN_0006e83d'),
  isr(0x115667, 1, 'tick counter modulo 32'),
  isr(0x129db3, 4, 'tick counter'),
  isr(0x129df4, 4, 'tick counter'),
  isr(0x13a5e2, 4, 'return address of the interrupted code'),
  isr(0x1d59eb, 1, 'pointer animation frame (FUN_00080dbb, timer driven)'),
  isr(0x1d59f0, 4, 'tick counter'),
  isr(0x1d5a2c, 1, 'blink colour toggled every N ticks'),
  isr(0x1d5b03, 2, 'sub-second tick counter of the level clock'),
  isr(0x1f242c, 8, 'four word tick counters'),
  { lo: 0x129dac + D, hi: 0x129dae + D, tests: ALL,
    reason: 'low word of the ISR tick counter 0xf3f13 copied by FUN_0002cebe (timing derived)' },
  // --- Miles AIL sound driver state (the port does not emulate the driver; AIL API calls are
  // environment, see src/game/sound.js g.env.ail). No game code references these addresses
  // (tools/xref.py: none, or only library code at 0x9f74f..0xb7000).
  { lo: 0x143cba + D, hi: 0x143cd5 + D, tests: ALL, reason: 'AIL/C library data (written by library code, e.g. 0xb66c1)' },
  { lo: 0x144150 + D, hi: 0x144156 + D, tests: ALL, reason: 'AIL driver state (no game references)' },
  { lo: 0x144188 + D, hi: 0x14418a + D, tests: ALL, reason: 'AIL driver state (no game references)' },
  { lo: 0x144ba4 + D, hi: 0x144c72 + D, tests: ALL, reason: 'AIL driver state (no game references)' },
  { lo: 0x1fe380 + D, hi: 0x1fe3e9 + D, tests: ALL, reason: 'AIL XMIDI sequence state (TIMB chunk copy of the playing sequence; written by AIL_init_sequence)' },
  // --- Watcom C run-time heap (DPMI block 0x402000, size 0x8000): FILE structures and buffers
  // of the C stdio the sound module uses, AIL driver allocations. Not game state.
  { lo: 0x402000, hi: 0x40a000, tests: ALL, reason: 'Watcom C run-time heap (stdio FILE buffers, AIL allocations)' },
  // --- chain only: level_load and level_start were captured in two different DOSBox runs;
  // these bytes already differ between level_load's exit and level_start's entry (also seen
  // between two fresh runs, docs/re/NOTES.md "Determinism")
  ...[[0xf4000, 2, 'run-to-run difference (unknown, see NOTES Determinism)'],
    [0x1d59ea, 1, 'run-to-run difference (pointer/timer state)'],
    [0x1e0f68, 0x53, 'JV film player state (read ring, fill, frame counter, sound buffers; how far the last boot film was read, run-to-run difference)'],
    [0x1fe14c, 2, 'run-to-run difference (unknown, see NOTES Determinism)']]
    .map(([a, n, reason]) => ({ lo: a + D, hi: a + D + n, tests: ['chain'], reason })),
];

// Uint8Array mask over [lo, lo+len): 1 = excluded
export function exclusionMask(lo, len, test, extra = []) {
  const m = new Uint8Array(len);
  const add = (a, b) => {
    const s = Math.max(a, lo) - lo;
    const e = Math.min(b, lo + len) - lo;
    if (e > s) m.fill(1, s, e);
  };
  for (const x of LEVEL_EXCLUSIONS) if (x.tests.includes(test)) add(x.lo, x.hi);
  for (const [a, b] of extra) add(a, b);
  return m;
}

// number of capture bytes inside an exclusion that differ between entry and exit (what the
// exclusion hides), for the documentation
export function excludedChanges(inp, out, lo, x) {
  let n = 0;
  for (let a = Math.max(x.lo, lo); a < Math.min(x.hi, lo + out.length); a++) if (inp[a - lo] !== out[a - lo]) n++;
  return n;
}

// differing bytes outside the mask; runs are [liveStart, length] of differing stretches
export function diffMasked(mem, expected, mask, lo) {
  let count = 0;
  const runs = [];
  let start = -1;
  let last = -10;
  const cur = mem.u8a;
  for (let i = 0; i < expected.length; i++) {
    if (mask[i] || cur[lo + i] === expected[i]) continue;
    count++;
    const a = lo + i;
    if (a > last + 16) {
      if (start >= 0) runs.push([start, last - start + 1]);
      start = a;
    }
    last = a;
  }
  if (start >= 0) runs.push([start, last - start + 1]);
  return { count, runs };
}

export const showRuns = (runs, n = 24) =>
  runs.slice(0, n).map(([a, len]) => `${(a >= 0x2ce000 && a < 0x402000 ? a - 0x1fe000 : a).toString(16)}+${len}`).join(' ');
