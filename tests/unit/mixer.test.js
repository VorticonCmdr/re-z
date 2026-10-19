// Miles digital mixer PCM (src/game/miles.js: DIG service 0xadd10, mixer FUN_000bd1d0 with the
// 8-bit mono routines of table 0xbb5a4, build buffer clear FUN_000bd47e, copy FUN_000bd3eb)
// against the build buffer the original wrote (live 0x402038..0x404038, dword accumulators).
//
// The DIG service mixes when the DMA moves on to the other half; in the pass captures this
// happens between two segment stops. For every pair of consecutive stops (k, k+1) whose build
// buffer differs, the test runs one DIG service call on the state at k (the HDIGDRIVER facts
// installed, the DMA half read = [0x1fe370] at k+1, the half last mixed the other one) and
// compares byte for byte at k+1: the whole build buffer, the 16 HSAMPLE records (position,
// status, buffer, loop count, everything else unchanged), the mixer statics 0x144f74..0x144f93
// and the service variables 0x1fe364..0x1fe37b. Covered: routine 0x61 (13000 Hz resampled to
// 11025 Hz, volume 10, pan 64, three loops: p000/p001), routine 0x41 at pan 0 (right table
// all zero, p400) and at pan 64 with volume 0x7f (select_move seg_205), sample ends (status
// 2), loop restarts inside a mix, the empty mixes after a sample (cleared buffer).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPass, memoryFrom } from './passes.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import { installDigDriver, REFERENCE_DIG, referenceAudio } from '../../src/game/ail.js';
import { digService, convertBuild } from '../../src/game/miles.js';

const BUILD = 0x402038;
const BUILD_END = 0x404038;
const HS = (i) => 0x84c038 + i * 0x894;
const u32 = (s, lo, a) => (s[a - lo] | (s[a - lo + 1] << 8) | (s[a - lo + 2] << 16) | (s[a - lo + 3] << 24)) >>> 0;

// ranges compared after the mix (live addresses)
const CHECKED = [[BUILD, BUILD_END], [S(0x144f74), S(0x144f94)], [S(0x1fe364), S(0x1fe37c)], [HS(0), HS(16)]];

function differs(a, b, lo) {
  for (let x = BUILD; x < BUILD_END; x++) if (a[x - lo] !== b[x - lo]) return true;
  return false;
}

// the mix pairs of a capture: consecutive stops with a changed build buffer
function mixPairs(cap) {
  const out = [];
  let prev = cap.stateAt(0);
  for (let k = 0; k < cap.diffs.length; k++) {
    const next = cap.stateAt(k + 1);
    if (differs(prev, next, cap.lo)) out.push([k, prev, next]);
    prev = next;
  }
  return out;
}

// one DIG service call on `before`; returns the game and the DMA writes
async function mixOnce(before, after, lo, { mutate, dig = REFERENCE_DIG } = {}) {
  const mem = await memoryFrom(before, lo);
  const g = new Game(mem, { strict: true });
  const half = u32(after, lo, S(0x1fe370));
  const writes = [];
  g.env = { audio: { ...referenceAudio(), dmaHalf: () => half, dmaWrite: (h, bytes) => writes.push([h, bytes]) } };
  installDigDriver(g, { ...dig, dmaActive: 1, lastHalf: half ^ 1 }, null);
  if (mutate) mutate(g);
  digService(g, g.d(0x1e4888));
  return { g, writes, half };
}

function diffCount(g, expected, lo) {
  let n = 0;
  const first = [];
  for (const [a, b] of CHECKED) {
    for (let x = a; x < b; x++) {
      if (g.m.u8(x) !== expected[x - lo]) {
        if (first.length < 8) first.push(`0x${x.toString(16)}: ${g.m.u8(x)} != ${expected[x - lo]}`);
        n++;
      }
    }
  }
  return { n, first };
}

const CAPTURES = [
  ['p000', 7], ['p001', 6], ['p400', 14], ['../scenarios/select_move/seg_205', 8],
];
const cache = new Map();
function pairsOf(name) {
  if (!cache.has(name)) {
    const cap = loadPass(name);
    cache.set(name, { cap, pairs: mixPairs(cap) });
  }
  return cache.get(name);
}

for (const [name, expectPairs] of CAPTURES) {
  test(`mixer PCM bit-exact against the captured build buffer: ${name}`, async () => {
    const { cap, pairs } = pairsOf(name);
    assert.ok(pairs.length >= 3, `${name}: only ${pairs.length} mixes`);
    if (expectPairs !== null) assert.equal(pairs.length, expectPairs);
    let withSample = 0;
    for (const [k, before, after] of pairs) {
      const { g, writes, half } = await mixOnce(before, after, cap.lo);
      const d = diffCount(g, after, cap.lo);
      assert.equal(d.n, 0, `${name} mix after stop ${k}: ${d.n} bytes differ: ${d.first.join(', ')}`);
      // the DMA output: one write into the half the card plays next, 1024 stereo frames
      assert.equal(writes.length, 1);
      assert.equal(writes[0][0], half ^ 1);
      assert.equal(writes[0][1].length, 0x800);
      if (u32(after, cap.lo, S(0x1fe378)) > 0) withSample++;
    }
    assert.ok(withSample >= 3, `${name}: ${withSample} mixes with a sample`);
  });
}

// The DMA half bytes of a captured build buffer: bits 8..15 of (accumulator ^ 0x8000), left
// then right; clamped only with more than one sample mixed (flag 0x40 of the copy).
test('DMA copy FUN_000bd3eb: byte conversion and clamping', async () => {
  const { cap, pairs } = pairsOf('p000');
  const [, , after] = pairs[0];
  const g = new Game(await memoryFrom(after, cap.lo), { strict: true });
  g.env = { audio: referenceAudio() };
  installDigDriver(g, REFERENCE_DIG, null);
  const dig = g.d(0x1e4888);
  const out = convertBuild(g, dig, 0x10);
  for (let i = 0; i < 0x800; i++) {
    const v = g.m.s32(BUILD + i * 4);
    assert.equal(out[i], ((v ^ 0x8000) >> 8) & 0xff);
  }
  assert.ok(out.some((b) => b !== 0x80), 'the sample is audible');
  g.m.w32(BUILD, 0x12345);
  g.m.w32(BUILD + 4, -0x9000 >>> 0);
  assert.equal(convertBuild(g, dig, 0x10)[0], 0xa3); // 0x12345 ^ 0x8000 = 0x1a345: bits 8..15
  assert.equal(convertBuild(g, dig, 0x10)[1], 0xf0); // -0x9000 ^ 0x8000 = -0x1000 (0xfffff000)
  const c = convertBuild(g, dig, 0x50);
  assert.equal(c[0], 0xff); // clamped to 0x7fff
  assert.equal(c[1], 0x00); // clamped to -0x8000
});

// Negative controls: each variation of the mixer arithmetic or of its inputs must change the
// result on the captured mixes.
test('mixer PCM negative controls', async () => {
  const fails = async (name, opts, pick = 0) => {
    const { cap, pairs } = pairsOf(name);
    const [, before, after] = pairs[pick];
    const { g } = await mixOnce(before, after, cap.lo, opts);
    return diffCount(g, after, cap.lo).n;
  };
  // the build buffer is cleared before mixing: the previous mix's accumulators are non-zero
  // at the start of the compared mixes, so a mixer adding to them would differ
  {
    const { cap, pairs } = pairsOf('p400');
    const [, before] = pairs[1];
    let nz = 0;
    for (let x = BUILD; x < BUILD_END; x++) if (before[x - cap.lo]) nz++;
    assert.ok(nz > 1000, `stale accumulators ${nz}`);
  }
  // the volume / pan tables come from the sample record: other tables, other PCM
  assert.ok(await fails('p000', { mutate: (g) => g.m.w32(HS(0) + 0x48 + 0x90 * 4, g.m.u32(HS(0) + 0x48 + 0x90 * 4) + 1) }) > 0);
  // left and right tables swapped (pan 0 in p400: the right channel is silent)
  assert.ok(await fails('p400', {
    mutate: (g) => {
      const h = HS(0);
      for (let i = 0; i < 0x100; i++) {
        const l = g.m.u32(h + 0x48 + i * 4);
        g.m.w32(h + 0x48 + i * 4, g.m.u32(h + 0x448 + i * 4));
        g.m.w32(h + 0x448 + i * 4, l);
      }
    },
  }) > 0);
  // the play position: one byte later, other PCM
  assert.ok(await fails('p400', { mutate: (g) => g.m.w32(HS(0) + 0x18, g.m.u32(HS(0) + 0x18) + 1) }, 1) > 0);
  // the playback rate decides the resampling step (13000 Hz in p000): 13001 Hz differs
  assert.ok(await fails('p000', { mutate: (g) => g.m.w32(HS(0) + 0x3c, 13001) }) > 0);
  // an output rate of 11000 Hz (driver fact) changes the step
  assert.ok(await fails('p000', { dig: { ...REFERENCE_DIG, rate: 11000 } }) > 0);
  // mono output format (driver fact 0 instead of 2): one accumulator per frame
  assert.ok(await fails('p400', { dig: { ...REFERENCE_DIG, format: 0 } }, 1) > 0);
});
