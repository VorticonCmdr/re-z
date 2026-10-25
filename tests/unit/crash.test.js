// Crashes of the original [oracle] (tests/unit/pokescen.js CRASH_SCENARIOS, docs/re/NOTES.md "Crashes of the original"): where the real game dies (its own fatal-error JMP or a
// CPU exception delivered to the handlers it installs at 0x651fa) the port reports the typed outcome (src/game/crash.js GameCrash: Session.pass() returns 'crash').
// The oracle (tools/oracle/emu_m2.py --exc) runs the original code to the fault and then the original handler up to the fatal error screen's wait for a key; the fixture
// NAME.crash.json holds the registers at the fault, the code byte, the register dump the handler stored and the 80 x 50 text screen; NAME.fault.bin the memory at the fault.
// Checked per scenario: the port crashes in the same pass with the same code / EIP word, the memory at the fault equals the oracle's outside the environment classes, the
// registers the port tracks equal the oracle's (the others are reported null), the text screen equals the oracle's cell for cell (char and attribute) except the digits of the
// untracked registers; negative controls change the scenario and must leave the oracle's outcome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gameFile } from './fixtures.js';
import { INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import '../../src/game/level.js';
import { Session } from '../../src/host/session.js';
import { CRASH_SCENARIOS } from './pokescen.js';
import { pokeFixture, pokeStart, POKE_DIR } from './pokefix.js';

const D3 = 0x1fe000;
const CLASSES = { ...INGAME_CLASSES, speechStub: [[0x11d630 + D3, 0x11d631 + D3], [0x11d730 + D3, 0x11d73c + D3], [0x13c96e + D3, 0x13c970 + D3]],
  scratchEsi: [[0x136354 + D3, 0x136358 + D3]] };
const NAMES = Object.keys(CLASSES);
const LO = 0x21f000;
const REGS = ['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp'];

function classify(mem, o) {
  const cls = new Int8Array(o.length).fill(-1);
  NAMES.forEach((k, i) => { for (const [a, b] of CLASSES[k]) cls.fill(i, Math.max(a, LO) - LO, Math.max(Math.min(b, LO + o.length) - LO, 0)); });
  const rest = [];
  for (let i = 0; i < o.length; i++) if (mem[LO + i] !== o[i] && cls[i] < 0) rest.push(LO + i);
  return rest;
}

import { buildingDamage } from '../../src/game/subsys/blast.js';
import { S } from '../../src/game/memory.js';
import { rangeMap } from '../../src/game/subsys/fxcommon.js';
import { secondsLeft42188 } from '../../src/game/subsys/draw.js';
import { selectionBar } from '../../src/game/subsys/panel.js';
const CALLS = { buildingDamage: (g, a) => buildingDamage(g, a.ax, a.bx, a.dl, S(a.ebp)), rangeMap: (g, a) => rangeMap(g, a.eax, a.bx, a.cx),
  secondsLeft: (g, a) => secondsLeft42188(g, S(a.ebp)), selectionBar: (g, a) => selectionBar(g, a.ebx, a.ecx, a.edx) };
let exe;
// runs the scenario in the port until the first crash; returns { session, memAtFault }
async function run(sc, mutate) {
  exe ??= await gameFile('hd:ZED.EXE');
  const start = pokeStart(pokeFixture(`base_${sc.start}.bin`), mutate ? mutate(sc.pokes) : sc.pokes);
  const { mem } = buildMemory(exe);
  mem.set(LO, start);
  const s = new Session(mem, { strict: true, fs: await nodeSyncFS() });
  let atFault = null;
  s.g.onCrashFault = () => { atFault = mem.u8a.slice(); };
  let r = 'continue';
  let pass = 0;
  if (sc.call) { // a call scenario: the original function is called with the registers of the scenario (the oracle: tools/dev/mkpoke.mjs stage 1)
    try { CALLS[sc.call.fn](s.g, sc.call.args); } catch (e) { return s.crashed(e) === 'crash' ? { s, r: 'crash', atFault, pass } : null; }
  }
  for (; pass < sc.passes && r !== 'crash'; pass++) {
    s.addTicks(4);
    r = s.pass();
  }
  return { s, r, atFault, pass };
}

const crashFixture = (name) => JSON.parse(fs.readFileSync(path.join(POKE_DIR, `${name}.crash.json`), 'utf8')).crash;
const hex = (v) => parseInt(v, 16) >>> 0;

// digit cells of the register dump (rows 21 / 22, columns 14 + 13 * i + 4 .. + 11) of the registers the port does not track
function maskedCells(regs) {
  const skip = new Set();
  REGS.forEach((r, i) => {
    if (regs[r] !== null) return;
    const row = 21 + (i >> 2), col = 14 + 13 * (i & 3) + 4;
    for (let k = 0; k < 8; k++) skip.add(row * 80 + col + k);
  });
  return skip;
}

for (const sc of CRASH_SCENARIOS) {
  test(`crash ${sc.name}: the port dies where the oracle does, with its fatal error screen (${sc.what})`, async () => {
    const { s, r, atFault } = await run(sc);
    assert.equal(r, 'crash', 'the port did not crash');
    const c = s.crash;
    const o = crashFixture(sc.name);
    if (sc.wildAt !== undefined) { // a call to a wild address: the oracle faults there (its exception class is a model guess, not compared), the port reports the wild call
      assert.equal(c.kind, 'wild');
      assert.equal(c.landing, sc.wildAt);
      assert.equal(hex(o.eip), sc.wildAt, 'the oracle faults at the same address');
      const rest = classify(atFault, pokeFixture(`${sc.name}.fault.bin`));
      assert.deepEqual(rest.slice(0, 16).map((a) => a.toString(16)), [], `${rest.length} unclassified bytes differ at the fault`);
      for (const rg of REGS) if (c.regs[rg] !== null) assert.equal(c.regs[rg] >>> 0, hex(o.regs[rg]), `register ${rg}`);
      return;
    }
    assert.equal(c.kind, o.kind, 'the kind of crash');
    if (o.kind === 'wild') { // a jump into low memory: the landing address and the registers there (what runs from there is not claimed)
      assert.equal(c.landing, hex(o.landing), 'the landing address');
      const rest = classify(atFault, pokeFixture(`${sc.name}.fault.bin`));
      assert.deepEqual(rest.slice(0, 16).map((a) => a.toString(16)), [], `${rest.length} unclassified bytes differ at the landing`);
      for (const rg of REGS) if (c.regs[rg] !== null) assert.equal(c.regs[rg] >>> 0, hex(o.fault_regs[rg]), `register ${rg}`);
      assert.equal(c.cells, null);
      return;
    }
    assert.equal(c.code, o.code, 'the error code byte [0xff330]');
    // the memory at the fault (before the handler writes) equals the oracle's
    const rest = classify(atFault, pokeFixture(`${sc.name}.fault.bin`));
    assert.deepEqual(rest.slice(0, 16).map((a) => a.toString(16)), [], `${rest.length} unclassified bytes differ at the fault`);
    // the registers: tracked ones equal the oracle's at the fault (a null one is not tracked)
    const want = o.fault_regs || o.regs;
    for (const rg of REGS) if (c.faultRegs[rg] !== null) assert.equal(c.faultRegs[rg] >>> 0, hex(want[rg]), `register ${rg} at the fault`);
    if (o.kind === 'exception') assert.equal(c.regs.esp, hex(o.regdump.esp), 'the ESP the handler dumps (the extender\'s exception stack)');
    if (o.kind === 'exception') assert.equal(c.eip, hex(o.eip), 'the faulting EIP');
    assert.equal(hex(o.eip_word), o.kind === 'exception' ? hex(o.eip) : s.g.d(0x6592c) >>> 0, 'the EIP word [0x6592c]');
    // the screen: char and attribute of every cell, except the untracked registers' digits
    const text = Buffer.from(o.text, 'hex');
    const skip = maskedCells(c.regs);
    const bad = [];
    for (let i = 0; i < 4000; i++) {
      if (skip.has(i)) continue;
      const w = text[2 * i] | (text[2 * i + 1] << 8);
      if (c.cells[i] !== w) bad.push(`cell ${i} (row ${Math.floor(i / 80)}, col ${i % 80}): port 0x${c.cells[i].toString(16)} oracle 0x${w.toString(16)}`);
    }
    assert.deepEqual(bad.slice(0, 8), [], `${bad.length} screen cells differ`);
  });
}

// negative controls: another unit with the same order gives another register dump / a missing order poke gives no crash in the same pass
test('crash negative controls: a missing order poke does not crash; the screen differs for another gun', async () => {
  const sc = CRASH_SCENARIOS.find((x) => x.name === 'crash-gun5');
  const none = await run(sc, (pk) => pk.filter((_, i) => i !== 4));
  assert.notEqual(none.r, 'crash', 'no order poke: no crash');
  const b = CRASH_SCENARIOS.find((x) => x.name === 'crash-gun5-b');
  const a = await run(sc);
  const bb = await run(b);
  assert.notDeepEqual([...a.s.crash.cells], [...bb.s.crash.cells], 'another gun: another register dump');
  const ob = crashFixture(b.name);
  assert.notEqual(hex(ob.fault_regs.ebp), a.s.crash.regs.ebp, 'the oracle differs too');
});

// the closed form of the 2^32-iteration stepper loop (projectiles.js bresenhamN) equals the plain loop for the lengths the loop can be run for
import { bresenhamN } from '../../src/game/subsys/projectiles.js';
test('bresenhamN equals the plain Bresenham loop (the LOOP with ECX = 0 runs 2^32 times)', () => {
  const plain = (d, si, w6, n) => { let c = 0; for (let k = 0; k < n; k++) { d = (d - si) & 0xffff; if (d & 0x8000) { d = (d + w6) & 0xffff; c++; } } return { d, carries: c }; };
  for (const [d, si, w6] of [[0, 5, 10], [100, 7, 300], [0x7fff, 0x1234, 0x2000], [3, 0, 5], [65535, 1, 1], [10, 300, 20], [0x8000, 9, 0x40]]) {
    for (const n of [1, 2, 100, 70000, 200001, 333333]) assert.deepEqual(bresenhamN(d, si, w6, n), plain(d, si, w6, n), `d=${d} si=${si} w6=${w6} n=${n}`);
  }
  // 2^32 steps = 65536 * 65536: the state after the cycle structure is consistent: n and n + (a multiple of the period) agree
  const a = bresenhamN(5, 7, 300, 4294967296), b = bresenhamN(5, 7, 300, 4294967296 - 65536 * 7), c = bresenhamN(5, 7, 300, 65536 * 7);
  assert.ok(a.carries > b.carries && a.carries > c.carries);
});

// negative controls: a unit of another kind in the same place does not crash; state 0x48 is undefined behaviour (reported, [static])
import { CRASH_ENV } from './pokescen.js';
test('crash negative controls: another kind does not crash; unit state 0x48 reports undefined behaviour', async () => {
  const sc = CRASH_SCENARIOS.find((x) => x.name === 'crash-draw26');
  const other = await run(sc, (pk) => pk.map(([a, h]) => (h === '26' ? [a, '22'] : [a, h])));
  assert.notEqual(other.r, 'crash', 'kind 0x22: drawn without a crash');
  const s48 = await run({ start: 'l1_4290', passes: 3, pokes: [] }, () => [...CRASH_ENV, [0x162e54 + 0xb8 * 4 + 0x35, '48']]);
  assert.equal(s48.r, 'crash');
  assert.equal(s48.s.crash.kind, 'undefined');
});
