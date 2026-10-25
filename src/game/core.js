// Game context: original-layout memory plus environment hooks. DOM- and clock-free.
import { S } from './memory.js';
import { rngStep } from './rng.js';
import { crash, divideError, unreachableDivide, loopWrap } from './crash.js';

export class UnsupportedPath extends Error {
  constructor(where, detail) {
    super(`unsupported original code path at ${where}: ${detail}`);
    this.where = where;
  }
}

export class Game {
  // env: injected environment. env.fs (SyncFS: find(name, level) -> bytes|null) for file
  // reads; further providers (input, timer ticks, audio status) are added as they are ported.
  constructor(mem, { strict = true, env = {} } = {}) {
    this.m = mem;
    this.strict = strict;
    this.env = env;
    this.recoveries = []; // non-strict mode: every substituted behaviour is recorded here
  }
  // Called where the port has not translated an original branch. Strict mode stops with a
  // diagnostic; non-strict (demo) mode records it and lets the caller continue.
  unsupported(where, detail) {
    const e = new UnsupportedPath(typeof where === 'number' ? '0x' + where.toString(16) : where, detail);
    if (this.strict) throw e;
    this.recoveries.push(e.message);
  }
  // The original itself dies here (a CPU exception or its own fatal error JMP): the typed crash outcome (src/game/crash.js), never returns.
  crash(spec) { return crash(this, spec); }
  // #DE at the DIV / IDIV at static address `addr` (never returns)
  divideError(addr, where, regs) { return divideError(this, addr, where, regs); }
  // a LOOP with ECX = 0 over memory (2^32 iterations): undefined outcome
  loopWrap(addr, where) { return loopWrap(this, addr, where); }
  // a DIV that provably cannot fault (an internal error if it does)
  unreachableDivide(addr, proof) { return unreachableDivide(addr, proof); }
  // static-address accessors (globals); record pointers in memory are live addresses
  b(a) { return this.m.u8(S(a)); }
  sb(a) { return this.m.s8(S(a)); }
  w(a) { return this.m.u16(S(a)); }
  sw(a) { return this.m.s16(S(a)); }
  d(a) { return this.m.u32(S(a)); }
  setb(a, v) { this.m.w8(S(a), v & 0xff); }
  setw(a, v) { this.m.w16(S(a), v); }
  setd(a, v) { this.m.w32(S(a), v); }
}

// ZED.EXE FUN_0006f215: main RNG. `ret` is the static address of the instruction after the
// original CALL; it is logged in the debug ring exactly as the original logs its caller.
export function rand(g, ret) {
  const m = g.m;
  const ring = S(0x13a1e2) + g.d(0x1d5afa);
  let pass = g.d(0xf3f78);
  if (g.b(0x10d438)) pass = (pass | 0x80000000) >>> 0;
  m.w32(ring, pass);
  // both the return address and the 0x1001f immediate are relocated: static offset results
  m.w32(ring + 4, (ret - 0x1001f) >>> 0);
  m.w32(ring + 8, g.d(0xfe934));
  m.w32(ring + 12, g.d(0x11d530));
  g.setd(0x1d5afa, (g.d(0x1d5afa) + 0x10) & 0x3ff);
  const v = rngStep(g.w(0xf3cdf));
  g.setw(0xf3cdf, v);
  if (g.b(0x1d5b02) === 0 && g.b(0x1a4709) === 1) {
    m.w16(S(0x13a1e2) + g.d(0x1d5afa), v);
    g.setd(0x1d5afa, (g.d(0x1d5afa) + 2) & 0x3ff);
  }
  return v;
}

// FUN_0006f178: secondary stream (state word 0xf3ec1). It swaps 0xf3ec1 into 0xf3cdf, calls
// FUN_0006f215 with 0x1d5b02=1, then restores 0xf3cdf, the ring index and only the FIRST
// dword of the ring slot: bytes +4..+15 of the slot keep the record written by the call
// (caller = 0x6f1ad). Reproduced exactly.
export function randAlt(g) {
  const slot = S(0x13a1e2) + g.d(0x1d5afa);
  const savedFirst = g.m.u32(slot);
  const savedIndex = g.d(0x1d5afa);
  const savedState = g.w(0xf3cdf);
  g.setb(0x1d5b02, 1);
  g.setw(0xf3cdf, g.w(0xf3ec1));
  const v = rand(g, 0x6f1ad);
  g.setw(0xf3ec1, v);
  g.setw(0xf3cdf, savedState);
  g.setb(0x1d5b02, 0);
  g.setd(0x1d5afa, savedIndex);
  g.m.w32(slot, savedFirst);
  return v;
}
