import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gameFile, DATA_ROOT } from './fixtures.js';
import { loadTick } from './ticks.js';
import { loadPass } from './passes.js';
import { segmentOf } from './segment.js';
import { buildMemory } from '../../src/game/image.js';
import { S, Memory } from '../../src/game/memory.js';
import { Game } from '../../src/game/core.js';
import { SpriteFile } from '../../src/formats/rsc.js';
import { vga6ToRgba } from '../../src/formats/palette.js';
import { Framebuffer } from '../../src/render/framebuffer.js';
import { Playfield, VIEW_W, VIEW_H } from '../../src/render/playfield.js';
import { drawStateFromLoopHead } from '../../src/render/loophead.js';
import { Panels, panelGates, renderPanels } from '../../src/render/panel.js';
import { Session } from '../../src/host/session.js';

// The whole displayed 640x400 frame (viewport, control panel, bottom bar, pointer) vs DOSBox
// main-loop-head captures (docs/evidence/playfield.md, "Panels"). The panel buffers live in
// the heap (around 0x79ed9c / 0x7d4138), so the captured range is copied up to the end of the
// port's memory (0x880000), unlike the viewport test.
const LO = 0x2ce000;
const HI = 0x880000;
const SCN = path.join(DATA_ROOT, 'local/captures/scenarios');

let base;
let sprites;
async function setup() {
  if (!base) {
    base = buildMemory(await gameFile('hd:ZED.EXE')).mem;
    sprites = new SpriteFile(await gameFile('hd:SPRITES.RSC'));
  }
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const indexCache = new Map();
function scenarioIndex(run) {
  if (!indexCache.has(run)) {
    const p = path.join(SCN, run, 'index.json');
    if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dosbox/capture_scenario.py ${run})`);
    indexCache.set(run, JSON.parse(fs.readFileSync(p, 'utf8')));
  }
  return indexCache.get(run);
}
function readScn(run, name, want) {
  const p = path.join(SCN, run, name);
  if (!fs.existsSync(p)) throw new Error(`SETUP FAILURE: missing ${p} (tools/dosbox/capture_scenario.py ${run})`);
  const b = new Uint8Array(fs.readFileSync(p));
  if (want && sha(b) !== want) throw new Error(`SETUP FAILURE: checksum mismatch ${p}`);
  return b;
}

// loop head k of a run: { mem (port Memory), rgb, dac }
const frameCache = new Map();
async function capture(run, k) {
  await setup();
  const key = `${run}/${k}`;
  if (frameCache.has(key)) return frameCache.get(key);
  let raw, rgb, dac;
  if (run.startsWith('l1s_')) {
    const t = loadTick(run, k);
    raw = t.mem.subarray(LO, HI);
    rgb = t.rgb;
    dac = t.dac;
  } else {
    const ix = scenarioIndex(run).ticks[String(k)];
    if (!ix) throw new Error(`no tick ${k} in ${run}`);
    raw = readScn(run, `tick${k}.mem`, ix.mem_sha256).subarray(0, HI - LO);
    rgb = readScn(run, `tick${k}.rgb`, ix.rgb_sha256);
    dac = readScn(run, `tick${k}.dac`);
  }
  const mem = new Memory(base.u8a.length);
  mem.u8a.set(base.u8a);
  mem.set(LO, raw);
  const out = { mem, rgb, dac, raw };
  if (frameCache.size > 4) frameCache.delete(frameCache.keys().next().value);
  frameCache.set(key, out);
  return out;
}

function clone(m) {
  const c = new Memory(m.u8a.length);
  c.u8a.set(m.u8a);
  return c;
}

const inViewport = (x, y) => x < VIEW_W && y < VIEW_H;
// mismatching pixels after mapping indices through the captured DAC; region(x, y) selects
function mismatches(fb, t, region = () => true) {
  const lut = vga6ToRgba(t.dac);
  let n = 0;
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < 640; x++) {
      if (!region(x, y)) continue;
      const c = lut[fb.pixels[y * 640 + x]];
      const o = (y * 640 + x) * 3;
      if ((c & 0xff) !== t.rgb[o] || ((c >> 8) & 0xff) !== t.rgb[o + 1] || ((c >> 16) & 0xff) !== t.rgb[o + 2]) n++;
    }
  }
  return n;
}
const outsideViewport = (x, y) => !inViewport(x, y);

function renderFrame(mem, tweak) {
  const ds = drawStateFromLoopHead(mem, sprites);
  const pf = new Playfield(ds.mem, sprites, { strict: true });
  if (tweak) tweak(pf);
  const fb = new Framebuffer();
  pf.render(fb);
  return { fb, pf, ambiguous: ds.ambiguous };
}

const ticksOf = (run) => Object.keys(scenarioIndex(run).ticks).map(Number).sort((a, b) => a - b);

// Loop heads without a selection whose whole frame is rendered strictly. Left out (each
// asserted below): idle_long 477..480 (a particle burst: do_pixel_fx is gated), the loop
// heads where the viewport adapter reports the fort-factory clock as not determinable, and
// passes 0..2 of the l1s runs (DAC all black).
const L1S = [['l1s_runA', 3], ['l1s_runA', 4], ['l1s_runA', 5], ['l1s_runB', 3], ['l1s_runB', 4], ['l1s_runB', 5],
  ['l1s_runC', 60], ['l1s_runC', 61], ['l1s_runC', 200], ['l1s_runC', 201], ['l1s_runC', 400], ['l1s_runC', 401]];
const PIXEL_FX = new Set(['idle_long/477', 'idle_long/478', 'idle_long/479', 'idle_long/480']);
const CLOCK_AMBIGUOUS = new Set(['idle_long/97', 'idle_long/114', 'idle_long/477', 'idle_long/579',
  'idle_202/216', 'idle_202/233', 'idle_202/250']);

test('full frame 640x400 (viewport, panels, pointer): 0 mismatching pixels on every loop head without a selection', async () => {
  const cases = [...L1S];
  for (const run of ['idle_long', 'idle_202', 'idle_259']) for (const k of ticksOf(run)) cases.push([run, k]);
  for (const k of [196]) cases.push(['select_move', k]);
  let n = 0;
  for (const [run, k] of cases) {
    const key = `${run}/${k}`;
    const t = await capture(run, k);
    if (PIXEL_FX.has(key)) {
      assert.throws(() => renderFrame(t.mem), /pixelFx/, key);
      continue;
    }
    const { fb, pf, ambiguous } = renderFrame(t.mem);
    if (CLOCK_AMBIGUOUS.has(key)) {
      assert.equal(ambiguous.length, 1, key);
      assert.match(ambiguous[0], /^0x41594 /, key);
    } else {
      assert.deepEqual(ambiguous, [], key);
    }
    assert.deepEqual(pf.g.recoveries, [], key);
    assert.equal(mismatches(fb, t), 0, key);
    n++;
  }
  assert.equal(n, 12 + 47 + 53 + 12 + 1);
});

// With a selection the strict viewport stops at the untranslated selection drawers
// (show_current_order, print_lock, call_command_select, show_selected_name; target_aquired
// after the move order), so the panels are rendered on their own and compared outside the
// viewport. 201 and 206 are excluded: DOSBox's displayed frame there is byte-identical to the
// previous loop head's (stale capture, asserted).
test('selection: panels and bottom bar exact outside the viewport (select_move 200..260)', async () => {
  for (const k of [199, 200, 202, 205, 207, 210, 220, 240, 260]) {
    const t = await capture('select_move', k);
    // the loop-head adapter's panel checks (buffers written after the copy) on selection frames
    const ds = drawStateFromLoopHead(t.mem, sprites);
    assert.deepEqual(ds.ambiguous.filter((a) => /^0x(2e5df|36c31) /.test(a)), [], `select_move ${k}`);
    const fb = new Framebuffer();
    const p = renderPanels(ds.mem, fb);
    assert.deepEqual(p.g.recoveries, []);
    assert.equal(mismatches(fb, t, outsideViewport), 0, `select_move ${k}`);
  }
  // the selection panel is really on screen in these frames
  const t = await capture('select_move', 202);
  assert.equal(t.mem.u8(S(0xf3d6b)), 4);
  assert.equal(t.mem.u16(S(0xf3ce1)), 1);
  // and the viewport would need the untranslated drawers
  assert.throws(() => renderFrame(t.mem), /unsupported original code path at currentOrder/);
});

test('stale captures: frames 201 and 206 of select_move equal the frames 200 and 205', async () => {
  for (const [a, b] of [[200, 201], [205, 206]]) {
    const ta = await capture('select_move', a);
    const tb = await capture('select_move', b);
    assert.ok(Buffer.from(ta.rgb).equals(Buffer.from(tb.rgb)), `${a}/${b}`);
    // while the loop-head state did change (the panel buffers show the new selection/speech)
    const fb = new Framebuffer();
    renderPanels(tb.mem, fb, { strict: false });
    assert.ok(mismatches(fb, tb, outsideViewport) > 1000, `${b}: state unchanged`);
  }
});

// ---- the loop-head contract: buffers written only inside strips copied in the same pass ----

// rows of the main panel (from the source offset table 0x11fa80, 0x60 bytes per row) and the
// lower panel copied in one pass, from the copy flags before the panel step and after it
// (flag at copy time = 3 when set in the step; the copy shifts it once)
function copiedRows(g, before, after) {
  const copied = (a) => (before(a) & 1) !== 0 || after(a) === 1;
  const strips = [];
  if (copied(0x12e9ee)) strips.push([0, g.d(0xf412c)]);
  else {
    if (copied(0x12e9ed)) strips.push([0x2a, 0x4a]);
    strips.push([0x120, g.d(0x129eb6)]);
    if (copied(0x12e9ec)) strips.push([0x106, 0x18]);
    if (copied(0x12e9eb)) strips.push([6, 0x18]);
    if (copied(0x12e9ea)) strips.push([0x7a, 0xe]);
    if (copied(0x12e9e7)) strips.push([0x90, 0x64]);
    else if (copied(0x12e9e9)) strips.push([0xd0, 0xe]);
  }
  const main = new Set();
  for (const [ebx, n] of strips) {
    const off = g.d(0x11fa80 + ebx * 4);
    for (let r = 0; r < n; r++) main.add(off / 0x60 + r);
  }
  return { main, lower: copied(0x12e9e6) };
}

// bytes of the two panel buffers that differ between two states (Uint8Array views of LO..)
function bufferDiff(g, a, b) {
  const rowsMain = new Set();
  let lower = 0;
  const main = g.d(0x129f10) - LO;
  for (let i = 0; i < 0x60 * 400; i++) if (a[main + i] !== b[main + i]) rowsMain.add(Math.floor(i / 0x60));
  const low = g.d(0x129f14) - LO;
  for (let i = 0; i < 0x220 * 32; i++) if (a[low + i] !== b[low + i]) lower++;
  return { rowsMain, lower };
}

const PASSES = ['p000', 'p001', 'p200', 'p400', '../scenarios/select_move/seg_200', '../scenarios/select_move/seg_205',
  '../scenarios/select_move/seg_230'];

test('original, segmented passes: the panel buffers change only in the panel step, inside the strips it copies', async () => {
  await setup();
  const seen = { main: 0, lower: 0, strips: new Set() };
  for (const name of PASSES) {
    const p = loadPass(name);
    assert.equal(p.lo, LO);
    const k = segmentOf(p, 0x170a2);
    const n = p.index.segments.length;
    const [s0, sb, sa, sn] = [p.stateAt(0), p.stateAt(k), p.stateAt(k + 1), p.stateAt(n)];
    const mem = new Memory(base.u8a.length);
    mem.set(LO, sb);
    const g = new Game(mem);
    for (const [x, y, what] of [[s0, sb, 'before the panel step'], [sa, sn, 'after the panel step']]) {
      const d = bufferDiff(g, x, y);
      assert.deepEqual([d.rowsMain.size, d.lower], [0, 0], `${name}: buffers written ${what}`);
    }
    const flag = (s) => (a) => s[S(a) - LO];
    const c = copiedRows(g, flag(sb), flag(sa));
    const d = bufferDiff(g, sb, sa);
    for (const r of d.rowsMain) assert.ok(c.main.has(r), `${name}: main panel row ${r} changed, not copied`);
    if (d.lower) assert.ok(c.lower, `${name}: lower panel changed, not copied`);
    seen.main += d.rowsMain.size;
    seen.lower += d.lower;
    for (const a of [0x12e9e6, 0x12e9e7, 0x12e9ea, 0x12e9eb, 0x12e9ee]) if (flag(sa)(a) === 1) seen.strips.add(a);
  }
  // the evidence covers the level-start full copy (p000), the selection panel and portrait
  // (select_move 200) and the lower panel, not only the radar/face strips
  assert.ok(seen.main > 300 && seen.lower > 0, JSON.stringify([seen.main, seen.lower]));
  assert.deepEqual([...seen.strips].sort(), [0x12e9e6, 0x12e9e7, 0x12e9ea, 0x12e9ee]);
});

test('original, consecutive loop heads: buffer changes lie inside the strips copied in that pass', async () => {
  await setup();
  let pairs = 0;
  let changedRows = 0;
  const runs = [['select_move', ticksOf('select_move')], ['idle_long', ticksOf('idle_long')], ['idle_202', ticksOf('idle_202')],
    ['idle_259', ticksOf('idle_259')], ['l1s_runC', [0, 1, 2, 60, 61, 200, 201, 400, 401]], ['l1s_runA', [0, 1, 2, 3, 4, 5]]];
  for (const [run, ks] of runs) {
    for (const k of ks) {
      if (!ks.includes(k + 1)) continue;
      const a = await capture(run, k);
      const b = await capture(run, k + 1);
      const g = new Game(b.mem);
      assert.equal(new Game(a.mem).d(0x129f10), g.d(0x129f10));
      const flag = (t) => (x) => t.mem.u8(S(x));
      const c = copiedRows(g, flag(a), flag(b));
      const d = bufferDiff(g, a.raw, b.raw);
      for (const r of d.rowsMain) assert.ok(c.main.has(r), `${run} ${k}->${k + 1}: main panel row ${r} changed, not copied`);
      if (d.lower) assert.ok(c.lower, `${run} ${k}->${k + 1}: lower panel changed, not copied`);
      changedRows += d.rowsMain.size;
      pairs++;
    }
  }
  assert.equal(pairs, 5 + 41 + 52 + 10 + 5 + 5);
  assert.ok(changedRows > 1000, `changed rows ${changedRows}`);
});

// ---- order, gates, controls ----

test('the pointer is drawn over the panels (synthetic: pointer moved to (600, 240))', async () => {
  const t = await capture('l1s_runC', 400);
  const mem = clone(t.mem);
  mem.w16(S(0xf3cdb), 600);
  mem.w16(S(0xf3cdd), 240);
  const full = renderFrame(mem).fb;
  const noCursor = renderFrame(mem, (pf) => pf.skip.add('cursor')).fb;
  let n = 0;
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < 640; x++) {
      if (full.pixels[y * 640 + x] === noCursor.pixels[y * 640 + x]) continue;
      n++;
      assert.ok(x >= 600 && x < 616 && y >= 240 && y < 256, `pointer pixel at ${x},${y}`);
    }
  }
  assert.ok(n > 20, `pointer pixels over the panel: ${n}`);
  // and without the pointer the panel equals the capture (the change is only the pointer)
  assert.ok(mismatches(noCursor, t, outsideViewport) === 0);
});

test('negative controls: missing panel parts, a bank step, a 1 px shift, another loop head are detected', async () => {
  const t = await capture('l1s_runC', 400);
  const count = (tweak) => mismatches(renderFrame(t.mem, tweak).fb, t);
  assert.ok(count((pf) => pf.panels.skip.add('main')) > 20000, 'main panel');
  assert.ok(count((pf) => pf.panels.skip.add('lower')) > 10000, 'lower panel');
  assert.ok(count((pf) => pf.skip.add('panels')) > 30000, 'both');
  // without the bank step between rows (0x2e732) the rows after the first bank end are lost
  assert.ok(count((pf) => { pf.panels.noBankStep = true; }) > 1000, 'bank step');
  // the main panel moved one pixel left
  assert.ok(count((pf) => {
    const orig = pf.panels.movs;
    pf.panels.movs = function (fb, edi, bank, esi, n) { return orig.call(this, fb, n === 0x60 ? edi - 1 : edi, bank, esi, n); };
  }) > 0, '1 px shift');
  // the state of loop head 200 against the frame of 400 (clock, radar dots)
  const other = await capture('l1s_runC', 200);
  const fb = renderFrame(other.mem).fb;
  assert.ok(mismatches(fb, t, outsideViewport) > 50, 'other loop head');
});

test('panel gates: all closed in the captures; each opened one stops strict rendering', async () => {
  const t = await capture('l1s_runC', 400);
  const open = (mem) => Object.entries(panelGates(new Game(mem))).filter(([, f]) => f()).map(([n]) => n);
  for (const [run, k] of [...L1S, ['select_move', 202], ['select_move', 260], ['idle_202', 230]]) {
    assert.deepEqual(open((await capture(run, k)).mem), [], `${run} ${k}`);
  }
  const cases = {
    lowRes: (m) => m.w8(S(0xff352), 0),
    chipset: (m) => m.w8(S(0x1e6896), 0x10),
    multiplayer: (m) => m.w8(S(0xfe91e), 1),
    barRestore: (m) => m.w32(S(0xf435c), m.u32(S(0xf42ec))),
    radarRenderer: (m) => m.w8(S(0x12e9f6), 0),
    radarTooltip: (m) => {
      m.w8(S(0x12e9f5), 1);
      m.w16(S(0xf3cdb), 0x21e + m.u32(S(0x12a968)) + 2);
      m.w16(S(0xf3cdd), m.u32(S(0x12a96c)) + 2);
    },
    selectionKind: (m) => m.w8(S(0xf3d6b), 2),
    productionRings: (m) => {
      // an own type-8 building (the player's team) with [0xf3f68] = 0
      for (let i = 0; i < 0x23; i++) {
        const a = S(0x17c0d8) + i * 0x50;
        if (m.u8(a + 4) === 0xff) continue;
        m.w8(a + 4, 8);
        m.w8(m.u32(a + 0x1e) + 8, m.u8(S(0xfe91d)));
        return;
      }
    },
  };
  assert.deepEqual(Object.keys(cases).sort(), Object.keys(panelGates(new Game(t.mem))).sort());
  for (const [name, f] of Object.entries(cases)) {
    const mem = clone(t.mem);
    f(mem);
    assert.deepEqual(open(mem).includes(name), true, name);
    assert.throws(() => renderPanels(mem, new Framebuffer()), new RegExp(`panel:${name}`), name);
  }
});

test('loop-head adapter: panel buffers written after the copy are reported', async () => {
  const t = await capture('l1s_runC', 400);
  {
    const mem = clone(t.mem);
    mem.w8(S(0x12e9ee), 3); // full copy requested after the copy (panel init 0x2d70e)
    const { ambiguous } = drawStateFromLoopHead(mem, sprites);
    assert.deepEqual(ambiguous.map((s) => s.split(' ')[0]), ['0x2e5df']);
  }
  // strip flags left at 3 by the full-copy passes after the level-start init are legitimate
  for (const k of [1, 2]) {
    const t1 = await capture('l1s_runC', k);
    assert.equal(t1.mem.u8(S(0x12e9eb)), 3, `loop head ${k}`);
    const { ambiguous } = drawStateFromLoopHead(t1.mem, sprites);
    assert.deepEqual(ambiguous.filter((s) => /^0x(2e5df|36c31) /.test(s)), [], `loop head ${k}`);
  }
  {
    const mem = clone(t.mem);
    mem.w32(S(0x11eab4), 1); // building panel open ...
    mem.w32(S(0x129dd5), 1); // ... and speech block 0 opening its scope
    const { ambiguous } = drawStateFromLoopHead(mem, sprites);
    assert.ok(ambiguous.some((s) => s.startsWith('0x36c31 ')), ambiguous.join('; '));
  }
});

test('panel rendering does not write to the game memory', async () => {
  const t = await capture('l1s_runC', 401);
  const before = Uint8Array.from(t.mem.u8a);
  renderPanels(t.mem, new Framebuffer());
  assert.ok(Buffer.from(before).equals(Buffer.from(t.mem.u8a)));
  const p = new Panels(new Game(t.mem));
  assert.equal(p.render(new Framebuffer()).width, 640);
});

test('session render (browser path): the whole frame of a loop head equals the capture', async () => {
  const t = await capture('l1s_runC', 400);
  const s = new Session(clone(t.mem));
  s.dac.set(t.dac);
  const fb = s.render();
  assert.deepEqual(s.ambiguous, []);
  assert.equal(mismatches(fb, t), 0);
  assert.deepEqual(Array.from(fb.palette6), Array.from(t.dac));
});
