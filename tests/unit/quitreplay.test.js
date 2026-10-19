// Leaving a level, replayed against DOSBox (tools/dosbox/capture_quit.py, docs/re/NOTES.md
// "Leaving a level"): idle level 1 from the run's own loop head 119, strictly, with every stop
// of the original replayed (tests/unit/quitreplay.js: the planned passes' tick schedule, then a
// cursor over the stops through the dialog, the teardown, the front end and the level set-up):
//   quit120   Ctrl+Q at loop head 120, Enter in the confirmation, New Game, the new level's loop
//             heads 0..2;
//   esc120    the same with Esc: back in the game, loop heads 121..123;
//   pause120  P, P again after five pause frames: loop heads 121..123.
// Every dump is compared byte for byte over 0x21f000..0x860000 minus the replay exclusions
// (stack in use, audio output, DMA clock) and the classes of quitClasses (pixel inputs, VGA
// registers, the stack, the unmodelled stdio heap); the bytes each class hides are asserted
// exactly.
import '../../src/game/level.js'; // module order: see src/game/bootlevel.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadQuit, replayCapture, KEYIRQ } from './quitreplay.js';
import { S } from '../../src/game/memory.js';

const quit = loadQuit('quit120');
const esc = loadQuit('esc120');
const pause = loadQuit('pause120');
const runs = new Map();
const run = (cap) => {
  if (!runs.has(cap.name)) runs.set(cap.name, replayCapture(cap));
  return runs.get(cap.name);
};
const rules = (t) => ({
  lockedPits: t.lockedPits.map((x) => [x.stop, parseInt(x.site, 16), x.n]),
  seqStarts: t.seqStarts.map((x) => [x.stop, x.pits]),
  resets: t.resets.map((x) => [x.stop, x.site, x.ticks]),
  timerStops: t.timerStops.map((x) => [x.stop, x.ticks]),
  inner: t.inner.map((x) => [x.stop, x.site, x.ticks]),
});
const keys = (cap) => cap.stops.filter((s) => s.site === KEYIRQ).map((s) => s.extra.al);
const exact = (r) => Object.fromEntries(r.compares.map((c) => [c.tag, c.count]));
const hidden = (r) => Object.fromEntries(r.compares.map((c) => [c.tag, c.hidden]));
const zero = (tags) => Object.fromEntries(tags.map((t) => [t, 0]));
const dialogSwaps = (cap, sites) => cap.stops.filter((s) => sites.includes(s.site) && !s.extra.repeat).length;

test('keys: DOSBox key names reach the INT 9 handler as the set-1 codes the port expects', () => {
  // KBD_leftctrl, KBD_q, KBD_enter, KBD_esc, KBD_p (make, then break = make | 0x80)
  assert.deepEqual(keys(quit), [0x1d, 0x10, 0x90, 0x9d, 0x1c, 0x9c]);
  assert.deepEqual(keys(esc), [0x1d, 0x10, 0x90, 0x9d, 0x01, 0x81]);
  assert.deepEqual(keys(pause), [0x19, 0x99, 0x19, 0x99]);
  // the keys of pass 120 came in at its loop head, before any step (where the port applies
  // them); the dialog's keys before the swap they were injected at
  for (const cap of [quit, esc, pause]) {
    const first = cap.stops.filter((s) => s.site === KEYIRQ);
    const head = first.filter((s) => s.extra.pass === 120);
    assert.ok(head.length >= 1);
    for (const s of head) assert.equal(s.extra.last, '0x14741');
  }
});

test('quit120: Ctrl+Q, Enter, New Game replayed strictly; every dump equal outside the classes', async () => {
  const r = await run(quit);
  assert.equal(r.stop, undefined, r.stop);
  assert.deepEqual(r.result, { exit: 0x13ae4, code: 0x27, from: 'quit' });
  // the confirmation's frames: the port's dialog frames are the original's swaps
  assert.equal(r.frames, dialogSwaps(quit, [0x8b341, 0x8b448]));
  assert.equal(r.frames, 10);
  assert.deepEqual(r.timing.errors, []);
  assert.deepEqual([...r.timing.missing], []);
  const tags = ['lh120', '8b317', '8b47e', '892cf', '17916', '13ae4', '5130d', '5159c', '55e16', '56018', 'new0', 'new1', 'new2'];
  assert.deepEqual(r.compares.map((c) => c.tag).sort(), [...tags].sort());
  assert.deepEqual(exact(r), zero(tags));
  assert.deepEqual(hidden(r), HIDDEN_QUIT);
  assert.equal(r.level, 1);
  // the VGA DAC at the new level's loop head 0 (both upload paths): black, the level's fade-in
  // starts later
  assert.equal(r.compares.find((c) => c.tag === 'new0').dac, 0);
  // where the replay's data-driven rules placed interrupts and ticks (tests/unit/quitreplay.js)
  assert.deepEqual(rules(r.timing), {
    // PIT interrupts inside an API lock: before the menu tune's restart and the level music
    lockedPits: [[778, 0xa2c08, 1], [1951, 0xa2c08, 1]],
    // the level music's AIL_start_sequence: one PIT interrupt before its status store
    seqStarts: [[1564, 1]],
    // ticks before the counter resets 0x513c6 (front end) and 0x13e0b (level start)
    resets: [[632, 0x513c6, 2], [1566, 0x13e0b, 0]],
    timerStops: [[633, 0], [1097, 0]],
    // 0x2cee9: the speech state starts of the new level (FUN_0002cebe, speech.js)
    inner: [[109, 0x36b1f, 0], [245, 0x36b1f, 0], [2113, 0xa1355, 0], [2135, 0x36b1f, 0], [2136, 0x2cee9, 0], [2249, 0x2cee9, 0], [2273, 0x36b1f, 0]],
  });
  // an unexplained intermediate difference of the level music's sequence record (+0x38, one
  // lower in the port) at stop 1585 in level_start; no later stop and no dump shows it [?]
  assert.deepEqual(r.timing.seqDiff, { stop: 1585, site: '82475', offset: 0x38, port: 0x7b, orig: 0x7c });
});

test('esc120: Ctrl+Q, Esc: the game goes on; every dump equal outside the classes', async () => {
  const r = await run(esc);
  assert.equal(r.stop, undefined, r.stop);
  assert.equal(r.result, 'continue');
  assert.equal(r.frames, dialogSwaps(esc, [0x8b341, 0x8b448]));
  assert.deepEqual(r.timing.errors, []);
  assert.deepEqual([...r.timing.missing], []);
  const tags = ['lh120', '8b317', '8b480', 'lh121', 'lh122', 'lh123'];
  assert.deepEqual(exact(r), zero(tags));
  assert.deepEqual(hidden(r), HIDDEN_ESC);
  assert.deepEqual(rules(r.timing), { lockedPits: [], seqStarts: [], resets: [], timerStops: [],
    inner: [[109, 0x36b1f, 0], [245, 0x36b1f, 0], [469, 0x36b1f, 0], [603, 0x36b1f, 0]] });
  assert.equal(r.timing.seqDiff, null);
});

test('pause120: P pauses, P continues; every dump equal outside the classes', async () => {
  const r = await run(pause);
  assert.equal(r.stop, undefined, r.stop);
  assert.equal(r.result, 'continue');
  assert.equal(r.frames, dialogSwaps(pause, [0x181b0]));
  assert.deepEqual(r.timing.errors, []);
  assert.deepEqual([...r.timing.missing], []);
  const tags = ['lh120', '180ed', '18223', 'lh121', 'lh122', 'lh123'];
  assert.deepEqual(exact(r), zero(tags));
  assert.deepEqual(hidden(r), HIDDEN_PAUSE);
  assert.deepEqual(rules(r.timing), { lockedPits: [], seqStarts: [], resets: [], timerStops: [],
    inner: [[109, 0x36b1f, 0], [244, 0x36b1f, 0], [439, 0x36b1f, 0], [573, 0x36b1f, 0]] });
  assert.equal(r.timing.seqDiff, null);
});

// The ticks of the page copy before the pause stops the level clock (0x1811f): taken after it
// (at the first pause frame, as the host session takes the dialog's ticks at its swaps) the clock
// misses them [obs: pause120, two ticks between the last retrace wait of FUN_00017ee0 and
// 0x1814f].
test('negative control: the pause\'s ticks before the level clock stops (0x1811f) are seen in the clock', async () => {
  const r = await replayCapture(pause, { skipPoints: [0x1811f] });
  const d = r.compares.find((c) => c.tag === '18223');
  assert.equal(d.count, 1);
  assert.deepEqual(d.first.map(([a]) => a), [S(0x1d5b03)]);
});

// The front end's sequence restart: a PIT interrupt inside an AIL API lock between two stops
// leaves the MIDI service due (pending 1 at stop 779 of quit120); delivered unlocked, the
// service runs before the sequence starts and the menu tune is one period behind at 0x5159c.
test('negative control: PIT interrupts never placed inside the API lock put the menu tune one period behind', async () => {
  const r = await replayCapture(quit, { lockedPending: false });
  const d = r.compares.find((c) => c.tag === '5159c');
  assert.ok(d.count > 0);
  assert.ok(d.first.every(([a]) => a >= 0x404040 && a < 0x404040 + 0x718), 'only the sequence record differs');
});

test('negative control: Esc instead of Enter (the recorded key changed) takes the cancel path the capture does not have', async () => {
  const stops = quit.stops.map((s) => (s.site === KEYIRQ && s.extra.al === 0x1c ? { ...s, extra: { ...s.extra, al: 0x01 } } : s));
  const r = await replayCapture({ ...quit, stops });
  assert.match(r.stop, /0x8b480|0x8b47e/);
  assert.ok(r.compares.every((c) => c.tag !== '8b47e'));
});

// bytes each class hides per dump (quitClasses): the pointer save-under differs from loop head
// 120 on (pixels under the pointer); the page-copy piece from the dialog on (5 of its bytes are
// rewritten by the game in pass 121)
const cls = (pointer, page, vga = 0, stack = 0, stdio = 0, dma = 0) => ({ pointer, page, vga, stack, stdio, dma });
const HIDDEN_ESC = { lh120: cls(256, 0), '8b317': cls(256, 1024), '8b480': cls(256, 1024), lh121: cls(256, 1024), lh122: cls(256, 1019), lh123: cls(256, 1019) };
const HIDDEN_PAUSE = { lh120: cls(256, 0), '180ed': cls(256, 0), 18223: cls(256, 1024), lh121: cls(256, 1024), lh122: cls(256, 1019), lh123: cls(256, 1019) };
// quit120: vga from the teardown on (4 of the register bytes the VGA pointer redraw stores);
// stdio from the front end's sound restart on (its fopen/fread buffers; at the new level the
// level's file reads overwrite the tail of the MIDI driver image the port places at 0x404040);
// the stack in the level set-up (56018: deeper frames); dma from the menu click's samples to the
// new level's first mix
const HIDDEN_QUIT = {
  lh120: cls(256, 0), '8b317': cls(256, 1024), '8b47e': cls(256, 1024), '892cf': cls(256, 1024),
  17916: cls(256, 1024, 4), '13ae4': cls(256, 1024, 4), '5130d': cls(256, 1024, 4),
  '5159c': cls(256, 1024, 4, 0, 5831), '55e16': cls(256, 1024, 4, 0, 3844, 8), 56018: cls(256, 1024, 4, 1353, 6466, 8),
  new0: cls(256, 64, 4, 0, 2006, 8), new1: cls(256, 64, 4, 0, 2006), new2: cls(256, 64, 4, 0, 2006),
};
