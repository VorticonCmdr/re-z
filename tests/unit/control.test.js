// Input -> selection -> order subsystems (src/game/subsys/control.js, orders.js) against the
// idle pass p200 and scenario select_move (docs/evidence/scenarios/select_move.json):
// seg_200 = pass with a left press over unit 0 (selects its squad), seg_205 = pass with a left
// press on open ground (move order). Each case runs one main-loop step on the captured state
// before its CALL and compares the whole capture range with the state before the next CALL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepDiff, strictEnv, withEnv, segmentOf, TIMER_ISR_STATIC } from './segment.js';
import { loadPass } from './passes.js';
import '../../src/game/subsys/index.js';
import { IMPL } from '../../src/game/pass.js';
import { S } from '../../src/game/memory.js';
import { referenceAudio, installDigDriver, REFERENCE_DIG } from '../../src/game/ail.js';

const SM = '../scenarios/select_move/seg_';
const P200 = 'p200';
const P400 = 'p400'; // idle pass 400 (local/captures/passes/p400): a sample plays (mixer active)
const S200 = SM + '200';
const S205 = SM + '205';

// Miles mixer activity while a speech sample plays (seg_205 from the order acknowledgement on):
// the DMA/timer service of the driver writes its mixing buffer (live 0x402000..0x404000, in
// the Watcom block next to the excluded 0x404000..0x404800) and sample state 0x144c38..0x144c50 /
// 0x144f78..0x144f80 inside segments of routines that make no Miles call (e.g. the 71-instruction
// cancel_goto_or_attack), and the playing HSAMPLE in the sound block (0x84c000.., e.g. its
// play position). Counted exactly per case. Since segment.js SOUND_ISR_RANGES excludes the
// mixing buffer, 0x144c40.., 0x144f79 and 0x84c051, what remains here is 0 for the mixer cases.
const MIXER = [[0x402000, 0x404000], [S(0x144c38), S(0x144c50)], [S(0x144f78), S(0x144f80)], [0x84c000, 0x855000]];

// [pass, site, fn, options]; options: tolerate = gates skipped (recorded, as non-strict mode
// does), timerEnd = the 70 Hz ISR fired before the subsystem read its counters (the capture
// shows the counter change inside this segment), classes = exact byte counts per range set,
// audio = the reference Miles environment (src/game/ail.js: HDIGDRIVER facts installed into
// memory, XMIDI answers and the driver call sink) instead of the refusing default.
const CASES = [];
const all = (site, fn, extra = {}) => {
  for (const p of [P200, P400, S200, S205]) CASES.push([p, site, fn, extra[p] || {}]);
};
all(0x149b0, 0x68899); // check_drag_box (no box open)
all(0x149b5, 0x1830a); // pending request 0x1d5b1b (none)
all(0x149ba, 0x1833a); // pending request 0x1d5b25 (none)
all(0x149bf, 0x68b00); // pending request 0x1d5aba (none)
all(0x14a2a, 0x266ee); // check_drag_building_box (no building box)
// draw_cursor_type (first site) with unit 0 selected and the pointer over open ground: the
// move pointer and the path preview (route planner on the preview records 0x139394, the
// radar point list 0xf41ec)
CASES.push([S205, 0x1512a, 0x192e2, {}]);
CASES.push([P200, 0x15193, 0x69ae3, {}]); // check_hotspots: hover over the playfield
CASES.push([P400, 0x15193, 0x69ae3, {}]);
// check_hotspots, left press over unit 0: selection of its squad, command 0xf8 (select
// acknowledgement: unit 0 state 0x2a, members 1 and 2 stop), speech request (the sample does
// not start: the speech channel is busy). speechStart stores the tick counter 0xf3f13, which
// the ISR advanced inside this segment (0x38 -> 0x39) before the read.
CASES.push([S200, 0x15193, 0x69ae3, { timerEnd: true }]);
// check_hotspots, left press on open ground: move order (FUN_00073008, command 1 for leader 0),
// order marker, spoken acknowledgement, deselection. The acknowledgement starts speech sample
// "rob19" (FUN_0002ce3d -> FUN_0002375e): slot 0 shares the data of the loaded slot 146, and the
// Miles sample library (re)initialises HSAMPLE 0x84c038 on channel 0 (scale tables included).
CASES.push([S205, 0x15193, 0x69ae3, { timerEnd: true, audio: true }]);
// Idle level-1 pass 0 (local/captures/passes/p000): random_atmosphere starts an ambient sample
// (FUN_00022780 -> the Miles sample library, channel 0 -> HSAMPLE 0x84c038) without any input.
// The trigger is the code-object byte 0x466a7, which the loop head of pass 0 armed ([0xf3f78] =
// [0x11d76a] = 0 at the pass start, src/game/pass.js); code bytes are outside the capture range.
const ARM_ATMOSPHERE = (g) => g.m.w8(S(0x466a7), 1);
CASES.push(['p000', 0x16942, 0x46672, { audio: true, pre: ARM_ATMOSPHERE }]);
all(0x151fa, 0x18ebd, { [P400]: { classes: [['Miles mixer', MIXER, 0]] } }); // check_middle_button
all(0x1602f, 0x67992); // test_lock_validity (selected unit valid in seg_205)
CASES.push([P200, 0x16098, 0x18e5a, {}]); // cancel_goto_or_attack
CASES.push([P400, 0x16098, 0x18e5a, {}]);
CASES.push([S200, 0x16098, 0x18e5a, {}]);
CASES.push([S205, 0x16098, 0x18e5a, { classes: [['Miles mixer', MIXER, 0]] }]);
CASES.push([P200, 0x162e7, 0x1a23d, {}]); // call_command_select: nothing selected
CASES.push([P400, 0x162e7, 0x1a23d, {}]);
CASES.push([S200, 0x162e7, 0x1a23d, {}]); // unit 0 selected: range circle (bank state)
CASES.push([S205, 0x162e7, 0x1a23d, {}]); // deselected by the order
// show_current_order: seg_205 has unit 0 selected with 0x135281 set and no waypoint chain
// (+0x14 = 0): the point list terminator 0x1a43fc and 0x115670 only
CASES.push([S205, 0x14ffa, 0x4d149, {}]);
all(0x16349, 0x729c1); // target_aquired (seg_205: marker countdown 0x17 -> 0x16 and sprite)
all(0x16e89, 0x4df71); // stop_gun_placement
all(0x16f62, 0x2b6d8); // check_invisible_flags
all(0x16fc2, 0x69a06); // wait_message
all(0x16fc7, 0x1bd9a); // flagged unit scan
all(0x1702d, 0x4c6f4); // update_status_vars (seg_200/205: selected squad panel values)
all(0x1738e, 0x46ce7); // check_pending_orders (single player: RET)
all(0x173f5, 0x479bd); // check_command_queue (empty)
all(0x1745b, 0x47793); // check_for_commands (single player: RET)
all(0x176bb, 0x1836b); // multiplayer only
all(0x152be, 0x1beee); // wibble_near_timer (not due)
all(0x17578, 0x46a5c); // sync_wait (single player: RET)
all(0x174b8, 0x85928); // RET
all(0x1751b, 0x4c5a4); // RET
all(0x1724a, 0x69bf4); // RET

function inside(addrs, ranges) {
  return addrs.filter((a) => ranges.some(([l, h]) => a >= l && a < h));
}

async function runCase(pass, site, fn, opts = {}, perturb = null) {
  const impl = IMPL.get(fn);
  assert.ok(impl, 'implementation registered');
  const skipped = [];
  let endTimers = null;
  if (opts.timerEnd) {
    const p = loadPass(pass);
    const st = p.stateAt(segmentOf(p, site) + 1);
    endTimers = TIMER_ISR_STATIC.map((a) => [S(a), st[S(a) - p.lo]]);
  }
  const env = strictEnv();
  if (opts.audio) env.audio = referenceAudio();
  const d = await stepDiff(pass, site, withEnv((g) => {
    if (opts.audio) installDigDriver(g, opts.dig || REFERENCE_DIG);
    if (opts.pre) opts.pre(g);
    const strict = g.unsupported.bind(g);
    g.unsupported = (where, detail) => {
      if ((opts.tolerate || []).includes(where)) { skipped.push(where); return; }
      strict(where, detail);
    };
    if (endTimers) for (const [a, v] of endTimers) g.m.w8(a, v);
    if (perturb) perturb(g);
    return impl(g);
  }, env));
  const addrs = [];
  for (const [a, n] of d.runs) for (let i = 0; i < n; i++) if (d.g.m.u8(a + i) !== d.expected[a + i - d.lo]) addrs.push(a + i);
  assert.equal(addrs.length, d.count);
  return { addrs, skipped, count: d.count };
}

for (const [pass, site, fn, opts] of CASES) {
  test(`${pass.replace(SM, 'select_move ')} segment 0x${site.toString(16)} (fn 0x${fn.toString(16)}) is byte-exact`, async () => {
    const { addrs, skipped } = await runCase(pass, site, fn, opts);
    assert.equal(skipped.length, opts.skipped || 0, 'skipped gates');
    let rest = addrs;
    for (const [name, ranges, n] of opts.classes || []) {
      assert.equal(inside(addrs, ranges).length, n, name);
      rest = rest.filter((a) => !ranges.some(([l, h]) => a >= l && a < h));
    }
    const show = rest.slice(0, 16).map((a) => (a - 0x1fe000).toString(16)).join(' ');
    assert.equal(rest.length, 0, `unclassified differing bytes ${rest.length}: ${show}`);
  });
}

// Negative controls: a perturbed input before the subsystem must show up in the diff.
const NEGATIVE = [
  ['check_hotspots: group 0 names unit 1 as its leader (another unit selected)', S200, 0x15193, 0x69ae3,
    (g) => g.m.w8(S(0x1857a4 + 0x13), 1)],
  ['check_hotspots: left latch already set (click ignored)', S200, 0x15193, 0x69ae3,
    (g) => g.setb(0xfe97d, 1)],
  ['check_hotspots: move target shifted by 16 px', S205, 0x15193, 0x69ae3,
    (g) => g.setw(0xf3cdb, g.w(0xf3cdb) + 16), { audio: true }],
  ['check_hotspots: RNG state perturbed (acknowledgement phrase / member timers)', S200, 0x15193, 0x69ae3,
    (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 0x5a5a)],
  ['call_command_select: circle phase 0xfe988 shifted (bank of the last dot)', S200, 0x162e7, 0x1a23d,
    (g) => g.setb(0xfe988, (g.b(0xfe988) + 5) % 0x17)],
  ['show_current_order: selected unit with +0x31 bit 5 (order chain +0xc, flag 0x115670 = 1)', S205, 0x14ffa,
    0x4d149, (g) => g.m.w8(S(0x162e54 + 0x31), g.m.u8(S(0x162e54 + 0x31)) | 0x20)],
  ['draw_cursor_type: pointer 16 px further left (preview target, route probes)', S205, 0x1512a, 0x192e2,
    (g) => g.setw(0xf3cdb, g.w(0xf3cdb) - 16)],
  ['draw_cursor_type: the selected unit cannot enter the target class ("no" pointer)', S205, 0x1512a, 0x192e2,
    (g) => { const t = g.m.u32(S(0x162e54 + 0x18)); for (let c = 0; c < 0x80; c++) g.m.w8(t + c, 0xff); }],
  ['target_aquired: marker countdown off by one', S205, 0x16349, 0x729c1, (g) => g.setb(0xfe928, g.b(0xfe928) + 1)],
  ['update_status_vars: squad leader hit points changed', S205, 0x1702d, 0x4c6f4,
    (g) => g.m.w8(S(0x162e54 + 0x3b), g.m.u8(S(0x162e54 + 0x3b)) + 1)],
  ['test_lock_validity: selected unit moved off the map', S205, 0x1602f, 0x67992,
    (g) => g.m.w16(S(0x162e54 + 0x2c), 0x900)],
  ['call_command_select: team colour slot 2 instead of the player slot', S200, 0x162e7, 0x1a23d,
    (g) => g.setb(0xfe948, 2)],
];

for (const [name, pass, site, fn, perturb, opts = {}] of NEGATIVE) {
  test(`negative control: ${name} is detected`, async () => {
    const r = await runCase(pass, site, fn, { timerEnd: true, ...opts }, perturb);
    assert.ok(r.count > 0, 'perturbation not detected');
  });
}

// Negative controls for the special kinds of check above.
test('negative control: an extra byte inside a classified range breaks the exact class count', async () => {
  const a = 0x854ff0; // sound block byte the capture leaves unchanged in this segment
  const r = await runCase(S205, 0x16098, 0x18e5a, {}, (g) => g.m.w8(a, g.m.u8(a) ^ 0xff));
  assert.equal(inside(r.addrs, MIXER).length, 1);
});

// The speech start writes the HSAMPLE record and its 2 x 256 scale tables: the environment's
// driver facts and the channel state must be the ones the capture implies.
const SPEECH = CASES.find(([p, site]) => p === S205 && site === 0x15193)[3];
for (const [name, opts, perturb, where] of [
  ['master volume 0x29 instead of 0x28 (scale tables)', { dig: { ...REFERENCE_DIG, masterVolume: 0x29 } }, null,
    [0x84c080, 0x84c880]],
  ['mono driver format (one scale table, no default pan)', { dig: { ...REFERENCE_DIG, format: 0 } }, null,
    [0x84c080, 0x84c880]],
  ['channel 0 still playing (status 4): channel 1 and the next free HSAMPLE are used', {},
    (g) => g.m.w32(0x84c03c, 4), [0x84c8cc, 0x84d160]],
]) {
  test(`negative control: speech start with ${name} is detected`, async () => {
    const r = await runCase(S205, 0x15193, 0x69ae3, { ...SPEECH, ...opts }, perturb);
    assert.ok(r.count > 0, 'perturbation not detected');
    assert.ok(inside(r.addrs, [where]).length > 0, `no differing byte in 0x${where[0].toString(16)}..`);
  });
}

// The ambient sample start of p000 checks the same library and driver facts on a second capture.
for (const [name, opts] of [
  ['without the loop-head trigger 0x466a7 (no sample start)', { audio: true }],
  ['with master volume 0x14 (0x27 gives the same tables for this sample volume)', { audio: true, pre: ARM_ATMOSPHERE, dig: { ...REFERENCE_DIG, masterVolume: 0x14 } }],
]) {
  test(`negative control: p000 random_atmosphere ${name} is detected`, async () => {
    const r = await runCase('p000', 0x16942, 0x46672, opts);
    assert.ok(r.count > 0, 'perturbation not detected');
  });
}

test('the speech start reaches the driver (function 0x401) when its DMA is stopped', async () => {
  const calls = [];
  const audio = { ...referenceAudio(), callDriver: (fn, regs) => calls.push([fn, regs]) };
  const p = loadPass(S205);
  const { memoryFrom } = await import('./passes.js');
  const { Game } = await import('../../src/game/core.js');
  const g = new Game(await memoryFrom(p.stateAt(segmentOf(p, 0x15193)), p.lo), { strict: true });
  g.env = { ...strictEnv(), audio };
  installDigDriver(g, { ...REFERENCE_DIG, dmaActive: 0 });
  const { playSample } = await import('../../src/game/subsys/sound.js');
  g.setd(0x1e1028, g.d(0x1e1028 + 0x30 * 146)); // slot 0 = the data of slot 146 ("rob19")
  g.setd(0x1e1030, g.d(0x1e1030 + 0x30 * 146));
  assert.equal(playSample(g, 0), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 0x401);
  assert.equal(g.m.u32(g.d(0x1e4888) + 0x54), 1);
});

test('negative control: without the segment-end timer counters seg_200 check_hotspots differs exactly at 0x129dac', async () => {
  const r = await runCase(S200, 0x15193, 0x69ae3, {});
  assert.deepEqual(r.addrs.map((a) => (a - 0x1fe000).toString(16)), ['129dac']);
});
