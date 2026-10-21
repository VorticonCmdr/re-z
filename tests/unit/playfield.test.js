import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameFile } from './fixtures.js';
import { loadTick } from './ticks.js';
import { buildMemory } from '../../src/game/image.js';
import { S, Memory } from '../../src/game/memory.js';
import { SpriteFile } from '../../src/formats/rsc.js';
import { vga6ToRgba } from '../../src/formats/palette.js';
import { Framebuffer } from '../../src/render/framebuffer.js';
import { Playfield, VIEW_W, VIEW_H } from '../../src/render/playfield.js';
import { drawStateFromLoopHead } from '../../src/render/loophead.js';

// Playfield renderer vs DOSBox main-loop-head captures (docs/evidence/playfield.md).
// The port's memory is built from the user's ZED.EXE; only the captured live range
// 0x2ce000..0x480000 (obj3 data + heap) is copied from the tick. The sprite cache lives
// above 0x480000; its pixels come from SPRITES.RSC (checked byte-exact below).
// The frame shown at loop head k was drawn during pass k-1: drawStateFromLoopHead undoes
// the counters the draw routines update after drawing (src/render/loophead.js).
const LO = 0x2ce000;
const HI = 0x480000;

let base;
let sprites;
async function setup() {
  if (!base) {
    base = buildMemory(await gameFile('hd:ZED.EXE')).mem;
    sprites = new SpriteFile(await gameFile('hd:SPRITES.RSC'));
  }
  return { base, sprites };
}

function clone(m) {
  const c = new Memory(m.u8a.length);
  c.u8a.set(m.u8a);
  return c;
}

async function stateAt(run, k) {
  const { base: b, sprites: sp } = await setup();
  const t = loadTick(run, k);
  const mem = clone(b);
  mem.set(LO, t.mem.subarray(LO, HI));
  return { t, mem, sp };
}

// mismatching viewport pixels after mapping indices through the captured DAC
function mismatches(fb, t) {
  const lut = vga6ToRgba(t.dac);
  let n = 0;
  for (let y = 0; y < VIEW_H; y++) {
    for (let x = 0; x < VIEW_W; x++) {
      const c = lut[fb.pixels[y * fb.width + x]];
      const o = (y * 640 + x) * 3;
      if ((c & 0xff) !== t.rgb[o] || ((c >> 8) & 0xff) !== t.rgb[o + 1] || ((c >> 16) & 0xff) !== t.rgb[o + 2]) n++;
    }
  }
  return n;
}

function render(mem, sp, tweak) {
  const pf = new Playfield(mem, sp, { strict: true });
  if (tweak) tweak(pf);
  const fb = new Framebuffer();
  pf.render(fb);
  return { fb, pf };
}

function renderLoopHead(mem, sp, tweak) {
  const ds = drawStateFromLoopHead(mem, sp);
  return { ...render(ds.mem, sp, tweak), ambiguous: ds.ambiguous };
}

test('sprite cache (pointers 0x19cd68) equals the SPRITES.RSC decode, 4-aligned', async () => {
  const { sprites: sp } = await setup();
  for (const k of [60, 400]) {
    const t = loadTick('l1s_runC', k);
    const dv = new DataView(t.mem.buffer, t.mem.byteOffset, t.mem.byteLength);
    let loaded = 0;
    for (let i = 0; i < sp.count; i++) {
      const p = dv.getUint32(S(0x19cd68) + 4 * i, true);
      if (p === 0xffffffff) continue;
      loaded++;
      assert.equal(p & 3, 0, `sprite ${i} pointer alignment`);
      const s = sp.get(i);
      const raw = sp.raw(i);
      assert.deepEqual(t.mem.subarray(p, p + 2 + s.height), raw.subarray(0, 2 + s.height), `sprite ${i} header`);
      const pix = (p + 2 + s.height + 3) & ~3;
      assert.deepEqual(t.mem.subarray(pix, pix + s.pixels.length), s.pixels, `sprite ${i} pixels`);
    }
    assert.equal(loaded, 3502, `loaded sprites at pass ${k}`);
  }
});

// Expected mismatch counts per capture (no exclusions; the mouse pointer is rendered).
// Passes 0..2 of every run are displayed with an all-black DAC (fade-in not started):
// they are trivially equal and carry no evidence, so they are not listed.
const CASES = [
  ['l1s_runC', 60, 0], ['l1s_runC', 61, 0], ['l1s_runC', 200, 0], ['l1s_runC', 201, 0],
  ['l1s_runC', 400, 0], ['l1s_runC', 401, 0],
  // fade-in still running: only part of the palette is distinguishable (weaker evidence)
  ['l1s_runA', 3, 0], ['l1s_runA', 4, 0], ['l1s_runA', 5, 0],
  ['l1s_runB', 3, 0], ['l1s_runB', 4, 0], ['l1s_runB', 5, 0],
];

for (const [run, k, expected] of CASES) {
  test(`playfield ${run} pass ${k}: viewport pixels vs DOSBox frame`, async () => {
    const { t, mem, sp } = await stateAt(run, k);
    const { fb, pf, ambiguous } = renderLoopHead(mem, sp);
    assert.deepEqual(ambiguous, [], 'loop-head state fully derivable');
    assert.deepEqual(pf.g.recoveries, []);
    assert.deepEqual(pf.onDemand, [], 'all drawn sprites were in the captured cache');
    assert.equal(mismatches(fb, t), expected);
  });
}

test('dependence on the inherited draw state: only the markers use the seeded remap', async () => {
  for (const [run, k] of [['l1s_runC', 60], ['l1s_runC', 401], ['l1s_runB', 5]]) {
    const { mem, sp } = await stateAt(run, k);
    const { pf } = renderLoopHead(mem, sp);
    // 40 visible static markers x 4 team-colour pixels, drawn before any colour selection
    assert.deepEqual(pf.inherited, { remapPixels: 160, silhouettes: 0 }, `${run} ${k}`);
  }
  // a remap that set_team_colours (slot [0xfe948]) cannot have left is reported
  const { mem, sp } = await stateAt('l1s_runC', 60);
  for (let i = 0; i < 16; i++) mem.w8(S(0xd0018) + i, 0x20 + i);
  const ds = drawStateFromLoopHead(mem, sp);
  assert.equal(ds.ambiguous.length, 1);
  assert.match(ds.ambiguous[0], /^0x438d0/);
});

test('untranslated drawers are gated: all closed in the captures, an open one stops strict rendering', async () => {
  for (const [run, k] of CASES) {
    const { mem, sp } = await stateAt(run, k);
    const pf = new Playfield(drawStateFromLoopHead(mem, sp).mem, sp);
    pf.initState();
    const open = Object.entries(pf.gates()).filter(([, f]) => f()).map(([n]) => n);
    assert.deepEqual(open, [], `${run} ${k}`);
  }
  const { t, mem, sp } = await stateAt('l1s_runC', 400);
  // an open building panel (draw_building_box 0x25974, drawn by the pass onto the page) cannot
  // be rendered from a loop head alone
  const panel = clone(mem);
  panel.w32(S(0x11eab4), S(0x17c0d8) + 7 * 0x50);
  assert.throws(() => renderLoopHead(panel, sp), /unsupported original code path at buildingBox/);
  // a drag box open: draw_drag_box 0x68a38 now draws (src/render/selection.js; frames equal the
  // oracle in tests/unit/selection.test.js)
  const dragged = clone(mem);
  dragged.w8(S(0xff37c), 1);
  [100, 100, 200, 150].forEach((v, i) => dragged.w32(S(0xf41d4) + 4 * i, v));
  assert.ok(mismatches(renderLoopHead(dragged, sp).fb, t) > 50, 'drag box drawn');
  // one unit selected: the selection drawers (src/render/selection.js) now draw it
  const selected = clone(mem);
  selected.w16(S(0xf3ce1), 1);
  const { fb, ambiguous } = renderLoopHead(selected, sp);
  assert.deepEqual(ambiguous, []);
  assert.ok(mismatches(fb, t) > 20, 'selection drawn');
  // ... and the order path of a selected unit with a waypoint chain (0x4d1f7) is gated
  const unit = S(0x162e54);
  const wp = S(0x1a43fc) - 0x400; // two waypoint records (+0 x, +2 y, +4 next) in the point list buffer
  selected.w32(wp + 4, wp + 8);
  selected.w32(wp + 12, 0xffffffff);
  selected.w32(unit + 0x14, wp);
  selected.w8(unit + 0x31, selected.u8(unit + 0x31) & ~0x20);
  selected.w8(S(0x135281), 1);
  assert.throws(() => renderLoopHead(selected, sp), /unsupported original code path at 0x4d1f7/);
});

test('rendering does not write to the game memory', async () => {
  const { mem, sp } = await stateAt('l1s_runC', 401);
  const before = Uint8Array.from(mem.u8a.subarray(LO, HI));
  renderLoopHead(mem, sp);
  render(mem, sp);
  assert.ok(Buffer.from(before).equals(Buffer.from(mem.u8a.subarray(LO, HI))));
});

test('negative control: without the loop-head adapter pass 61 differs (building part +0x13)', async () => {
  const { t, mem, sp } = await stateAt('l1s_runC', 61);
  const { fb } = render(mem, sp);
  assert.equal(mismatches(fb, t), 66);
});

test('negative controls: the comparison detects a missing subsystem and a 1 px shift', async () => {
  const { t, mem, sp } = await stateAt('l1s_runC', 400);
  for (const name of ['spritelist', 'forts', 'markers', 'objects', 'buildings', 'cursor']) {
    const { fb } = renderLoopHead(mem, sp, (pf) => pf.skip.add(name));
    const n = mismatches(fb, t);
    assert.ok(n > 20, `without ${name}: only ${n} mismatches`);
  }
  // the soldiers' chain records go through the rotozoom (angle 0xff - [+9]); drawn
  // unrotated they differ
  {
    const { fb } = renderLoopHead(mem, sp, (pf) => { pf.rotozoom = function (f, ax, bx, cx) { this.blit(f, ax, bx, cx); }; });
    assert.equal(mismatches(fb, t), 530);
  }
  // one sprite list entry (an ordinary sprite) moved 1 px right
  const shifted = clone(mem);
  let e = S(0xf4978);
  while (shifted.u16(e + 6) === 0xffff) e += 8;
  shifted.w16(e, shifted.u16(e) + 1);
  const { fb } = renderLoopHead(shifted, sp);
  assert.ok(mismatches(fb, t) > 0, 'a 1 px shifted sprite was not detected');
});
