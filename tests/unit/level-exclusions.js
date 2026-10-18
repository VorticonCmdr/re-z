// Byte ranges (live addresses) the level-init comparisons do not check, each with its reason.
// Every range is listed here and nowhere else; the tests assert the exact number of bytes that
// still differ outside these ranges. See docs/evidence/level-init.md.
//
// tests: which comparisons a range applies to ('load', 'start', 'chain').

export const LEVEL_EXCLUSIONS = [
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
