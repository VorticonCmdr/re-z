import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPass, memoryFrom } from './passes.js';
import { segmentOf, segmentExclusions, runStepSegment } from './segment.js';
import { diffMemory } from './calls.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import { appendUnitSprites, doSpriteList, sortSpriteList } from '../../src/game/subsys/unitsprites.js';

// The unit sprite-list producer (tail of FUN_0005f92f, 0x7b8cc) reads the unit state AFTER
// the unit's update. Check, on idle pass 200 (local/captures/passes/p200), independently of
// the unit-update port: take the captured state after the whole do_robots segment, put the
// sprite list back as it was before do_robots (pointers 0xf4010/0xf401c and both regions),
// run the producer for every unit do_robots runs it for (active, +0x67 bit 6 clear), in
// unit order, and compare ALL memory with the captured state after do_robots (segment
// exclusions only). This also checks that the producer's unit-field updates are fixed
// points of the captured state (idle units: +0x93 settled, +0x62 bit 2 clear).
const LIST = [S(0xf4978), S(0xf68ba) + 0x10];

async function producerCase(skipUnit = -1, twiceUnit = -1) {
  const pass = loadPass('p200');
  const k = segmentOf(pass, 0x15634); // do_robots
  const before = pass.stateAt(k);
  const after = pass.stateAt(k + 1);
  const mem = await memoryFrom(after, pass.lo);
  const lo = pass.lo;
  mem.set(LIST[0], before.subarray(LIST[0] - lo, LIST[1] - lo));
  for (const a of [0xf4010, 0xf401c]) mem.set(S(a), before.subarray(S(a) - lo, S(a) - lo + 4));
  const g = new Game(mem, { strict: true });
  const units = [];
  for (let i = 0; i < 0xf0; i++) {
    const ebp = S(0x162e54) + i * 0xb8;
    if (!(mem.u8(ebp + 0x31) & 4) || (mem.u8(ebp + 0x67) & 0x40)) continue;
    units.push(i);
    if (i === skipUnit) continue;
    appendUnitSprites(g, ebp);
    if (i === twiceUnit) appendUnitSprites(g, ebp);
  }
  return { g, mem, after, lo, units, before };
}

// Scratch words 0xf3e93/0xf3e95/0xf3e97 are written by the producer (FUN_00028e6e stores
// the probe position, 0x7be78 the clip edge) but ALSO by the unit update of later units
// (line-of-sight code, 0x6ca60: AX/BX/CX), so their final values are not the producer's.
// Only the low byte of 0xf3e95 (cleared by every producer call, 0x7b8e4, and not changed
// by the last unit's update) is checked; the 5 other bytes are excluded, exact count asserted.
const SCRATCH = [0xf3e93, 0xf3e94, 0xf3e96, 0xf3e97, 0xf3e98].map((a) => [S(a), S(a) + 1]);

test('unit sprite-list producer: p200 list bytes, pointers and all other memory byte-exact', async () => {
  const { mem, after, lo, units, before } = await producerCase();
  const d = diffMemory(mem, after, [...segmentExclusions(), ...SCRATCH], lo);
  const show = d.runs.slice(0, 12).map(([a, n]) => `${(a - 0x1fe000).toString(16)}+${n}`).join(' ');
  assert.equal(d.count, 0, `differing bytes ${d.count}: ${show}`);
  assert.equal(diffMemory(mem, after, segmentExclusions(), lo).count, 5, 'scratch-word exclusion still needed');
  assert.equal(units.length, 20);
  // what the capture exercises: 10 entries, one of them a chain reference with 1 record
  const n = (b, a) => (b[S(a) - lo] | (b[S(a) - lo + 1] << 8) | (b[S(a) - lo + 2] << 16)) >>> 0;
  assert.equal((n(after, 0xf4010) - n(before, 0xf4010)) / 8, 10);
  assert.equal((n(after, 0xf401c) - n(before, 0xf401c)) / 16, 1);
});

test('negative controls: a skipped or repeated unit is detected', async () => {
  for (const [skip, twice] of [[9, -1], [-1, 3]]) {
    const { mem, after, lo } = await producerCase(skip, twice);
    const d = diffMemory(mem, after, [...segmentExclusions(), ...SCRATCH], lo);
    assert.ok(d.count > 0, `skip ${skip} twice ${twice} not detected`);
  }
});

test('do_sprite_list segment negative controls: without the sort or the drawing state', async () => {
  const run = async (impl) => {
    const { g, expected, lo } = await runStepSegment('p200', 0x15d82, impl);
    return diffMemory(g.m, expected, segmentExclusions(), lo).count;
  };
  assert.equal(await run(doSpriteList), 0);
  assert.ok((await run((g) => { g.setw(0xd052c, 0); })) > 0, 'sorting not checked');
  assert.ok((await run((g) => { g.setw(0xd052c, 0); sortSpriteList(g); })) > 0, 'drawing state not checked');
});

// The drawing globals commitDrawState() writes that the p200 segment cannot see (code
// object; rotozoom, absent from p200) are compared with the loop-head dumps of l1s_runC,
// which hold the whole guest memory: the last sprite drawn in a pass is the mouse pointer
// (swap_wait), the last rotozoom a soldier's chain record.
test('drawing globals vs loop-head dumps: FUN_0003cf5a locals, rotozoom globals and buffers', async () => {
  const { loadTick } = await import('./ticks.js');
  const { gameFile } = await import('./fixtures.js');
  const { buildMemory } = await import('../../src/game/image.js');
  const { SpriteFile } = await import('../../src/formats/rsc.js');
  const { Playfield } = await import('../../src/render/playfield.js');
  const { Framebuffer } = await import('../../src/render/framebuffer.js');
  const { drawStateFromLoopHead } = await import('../../src/render/loophead.js');
  const zed = await gameFile('hd:ZED.EXE');
  const sp = new SpriteFile(await gameFile('hd:SPRITES.RSC'));
  for (const k of [60, 61, 200, 201, 400, 401]) {
    const t = loadTick('l1s_runC', k);
    const { mem } = buildMemory(zed);
    mem.set(0x2ce000, t.mem.subarray(0x2ce000, 0x480000));
    const pf = new Playfield(drawStateFromLoopHead(mem, sp).mem, sp);
    pf.render(new Framebuffer());
    const dv = new DataView(t.mem.buffer, t.mem.byteOffset, t.mem.byteLength);
    const d = (a) => dv.getUint32(S(a), true);
    const L = pf.st.locals;
    assert.deepEqual([L.x, L.y, L.w, L.h, L.skip].map((v) => v >>> 0), [0x3cf46, 0x3cf4a, 0x3cf4e, 0x3cf52, 0x3cf56].map(d), `locals ${k}`);
    const rz = pf.st.rz;
    assert.deepEqual([rz.u, rz.v, rz.cosz, rz.sinz, rz.row].map((v) => v >>> 0), [0x132470, 0x132474, 0x132478, 0x13247c, 0x132480].map(d), `rotozoom ${k}`);
    assert.ok(Buffer.from(pf.scratch).equals(Buffer.from(t.mem.subarray(S(0x1e6898), S(0x1e6898) + 0x4400))), `scratch ${k}`);
    for (let i = 0; i < 1024; i++) assert.equal(pf.spans[i] >>> 0, d(0x1eaca8 + i * 4), `span ${i} ${k}`);
  }
});
