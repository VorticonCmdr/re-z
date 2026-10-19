// Selection kinds beyond a click on a unit: the drag box (press on open ground, drag, release:
// src/game/subsys/dragbox.js, orders.js dragSelect / selectSquads, control.js check_drag_box)
// and the A key (all squads in the view, FUN_00068b00). From run r260 loop head 100.
// Evidence [oracle]: tools/oracle/emu_m2.py --ingame --svga with the same loop-head events
// (scenarios drag1, akey; tools/dev/ingame_oracle.mjs): displayed frames (sha256) incl. the
// dotted rectangle and the squads' brackets while dragging, and the selection state after.
// The port's memory equals the oracle's outside timer counters, the stack, the pointer
// save-under and the Miles state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../../src/game/memory.js';
import { dumpPath, sessionAtDump, runScript, sha } from './ingame.js';

// press at (170, 180), drag to (195, 200) and (220, 225), release at loop head 7
const DRAG = 'L2:mouse:1,0,680,720;L3:mouse:2,1,680,720;L4:mouse:1,1,780,800;L5:mouse:1,1,880,900;L7:mouse:4,0,880,900';
const DRAG_FRAMES = { // [oracle] drag1
  5: '9850a767b73ac99a4a833ccc0eabd12a285e9ca6765da6160f7c2fa6a7995a13', // box (170,180)-(195,200)
  6: 'd217aa0d74b079905cfbc25ae75bab676c9ace150945a03680f91d6c10edf1f6', // box to (220,225), squad 1 bracketed
  7: 'eae125d578a210e6e901a9c8f60555f581fc21909ba0dc71a7e6797c30d7c537',
  8: '4442bab3611c928ba40d43c3800e1de3ac0084ceed6469e68d051d7a470612b1', // released: squad 1 selected
  14: '7f849db21cf75f56adaac20eab314bebb746fef71b5df36b9d8ba107fb48d982',
};
const AKEY = 'L2:make:0x1e;L3:brk:0x9e';
const AKEY_FRAMES = { // [oracle] akey
  4: '987569f5214e311d3ad2a84cf94ce2efa160781eb6e1a203ffb44e3d18f3699d',
  6: '00ca1e26537829dd17ecefb59e5d14ff5fb893211349ac3fc898050f12ca3960',
  12: '7d8607268fc815ef6c135b04da2e1828f1c27202a801b56908c9590213765683',
};
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');

async function run(script, until, want) {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const frames = {};
  runScript(s, script, until, { at: (k, ss) => { if (want[k]) frames[k] = sha(ss.fb.pixels.subarray(0, 640 * 400)); } });
  return { s, frames };
}

test('drag box: the dotted rectangle, the brackets of the squad inside and its selection equal the oracle', async () => {
  const { s, frames } = await run(DRAG, 14, DRAG_FRAMES);
  for (const k of Object.keys(DRAG_FRAMES)) assert.equal(frames[k], DRAG_FRAMES[k], `frame at loop head ${k}`);
  const g = s.g;
  assert.equal(g.w(0xf3ce1), 4, 'unit 3 (squad 1 leader) selected');
  assert.equal(g.b(0xff37c), 0, 'box closed');
  assert.equal(hex(g.m.get(S(0x18e804), 8)), '01 01 ff ff ff ff ff ff', 'selection list of squad 1');
  assert.deepEqual([g.d(0xf41d4), g.d(0xf41d8), g.d(0xf41dc), g.d(0xf41e0)], [0xaa, 0xb4, 0xdc, 0xe1]);
  assert.equal(g.b(0x13c6fe), 0, 'dash phase after 4 boxes drawn');
});

test('drag box negative control: released at once (no drag), no squad is selected and no box remains', async () => {
  const { s, frames } = await run('L2:mouse:1,0,680,720;L3:mouse:2,1,680,720;L4:mouse:4,0,680,720', 8, DRAG_FRAMES);
  assert.equal(s.g.w(0xf3ce1), 0);
  assert.notEqual(frames[8], DRAG_FRAMES[8]);
});

test('A key: every squad in the view joins one selection list and the last is selected, as in the oracle', async () => {
  const { s, frames } = await run(AKEY, 12, AKEY_FRAMES);
  for (const k of Object.keys(AKEY_FRAMES)) assert.equal(frames[k], AKEY_FRAMES[k], `frame at loop head ${k}`);
  const g = s.g;
  assert.equal(g.w(0xf3ce1), 7);
  assert.equal(g.b(0x1d5aba), 0, 'request taken');
  assert.equal(hex(g.m.get(S(0x18e804), 8)), '02 00 01 02 ff ff ff ff', 'squads 0, 1, 2 in one list led by 2');
});

// Space with a selection deselects (FUN_00069a31): speech request 2 with the EBX that
// set_distortion_level 0x43e0d left ([0xf416c] with BL = 0xe), stored by FUN_00043e70 in 0xf41bc
const SPACE = `${DRAG};L12:make:0x39;L13:brk:0xb9`;
const SPACE_FRAMES = { // [oracle] space1
  13: '9d2708b31e2dbfe5068dedb72d5cd7384a795fcf0e232bdac36d034b5bb16778', // drawn before the tail: still selected
  14: 'ed51a86e839cda4f909f19365158b93e4d76f99fb45985309f49a6bca02488ea',
  18: '7f9b99754b846735bc60aa39b54dab021843e94bf7d76b035fe9e0869026009d',
};

test('Space with a selection deselects; the frame of that pass still shows it (rendered at swap_wait), as in the oracle', async () => {
  const { s, frames } = await run(SPACE, 18, SPACE_FRAMES);
  for (const k of Object.keys(SPACE_FRAMES)) assert.equal(frames[k], SPACE_FRAMES[k], `frame at loop head ${k}`);
  const g = s.g;
  assert.equal(g.w(0xf3ce1), 0);
  assert.equal(g.b(0xff370), 0xff);
  assert.equal(g.d(0xf41bc), 0x38370e, '[oracle] EBX of the tail');
  assert.equal(g.d(0x129d94), 2, 'speech state 2');
});

// A, then a move order at (450, 300): the selection list's other squads get the order too
// (FUN_0006d55e / FUN_0006d5fc: the leader's order marker kind) and spread around the target
// (0x6d3af: table 0x139a3e, the shared target moving by each squad's offset)
const AMOVE = `${AKEY};L8:mouse:1,0,1800,1200;L9:mouse:2,1,1800,1200;L10:mouse:4,0,1800,1200`;
const AMOVE_FRAMES = { // [oracle] amove
  12: '9ccd18d4b122912de9e40c0ad6a345c88f2b031c986b7c55641c6dcf8137f184',
  20: '525c6f6fdaf5c2c767f65696ffb178a1654e4a4466733f2e02700646f3660c79',
  30: 'a4e09449461f0e3196eb216da48f1cbbc316c36510eb06517062171a7bdeff02',
};

test('move order for three squads in one selection list: spread targets and walking equal the oracle', async () => {
  const { s, frames } = await run(AMOVE, 30, AMOVE_FRAMES);
  for (const k of Object.keys(AMOVE_FRAMES)) assert.equal(frames[k], AMOVE_FRAMES[k], `frame at loop head ${k}`);
  const g = s.g;
  // [oracle] group targets +0x2c: squad 0 (0x2e2, 0x4dc), squad 1 (0x2d2, 0x4dc); spread entries 0 and 1 taken
  assert.deepEqual([g.w(0x1857a4 + 0x2c), g.w(0x1857a4 + 0x2e)], [0x2e2, 0x4dc]);
  assert.deepEqual([g.w(0x1857ec + 0x2c), g.w(0x1857ec + 0x2e)], [0x2d2, 0x4dc]);
  assert.equal(hex(g.m.get(S(0x13994e), 4)), '01 01 00 00');
});

// A, then Delete (scan 0x53): command 0xfb disbands the selection list (FUN_0006dabc)
const ADEL = `${AKEY};L8:make:0x53;L9:brk:0xd3`;
const ADEL_FRAMES = { // [oracle] adel
  10: 'd54c92ce57a89712218e366c7b4fb371c40ec47af1dcaef9fd68a17b377df2f8',
  14: '39c1f99bc7a03fb05f5f4a2c6e7c2c390c2090193a89c2e31b6774d7800a2aa3',
};

test('Delete disbands the selection list of the selected squad, as in the oracle', async () => {
  const { s, frames } = await run(ADEL, 14, ADEL_FRAMES);
  for (const k of Object.keys(ADEL_FRAMES)) assert.equal(frames[k], ADEL_FRAMES[k], `frame at loop head ${k}`);
  assert.equal(hex(s.g.m.get(S(0x18e804), 6)), 'ff ff ff ff ff ff', 'list freed');
  assert.equal(s.g.w(0xf3ce1), 7, 'the unit stays selected');
});

// Order path (show_current_order 0x4d1f7): the box-selected squad 1 is ordered to (100, 330),
// Space (no selection) selects the last pointed unit again while it walks: the dotted path
// from its position to the target (polyline 0x804c2, colour 0x5a) and the end marker (0x4d424 ->
// print_conf_cursor). Selection-list orders for the list's leader (FUN_0006d967, 0x6d55e, the
// leader keeps its target in 0x6d29b).
const PATH = `${DRAG};L9:mouse:1,0,400,1320;L10:mouse:2,1,400,1320;L11:mouse:4,0,400,1320;L16:make:0x39;L17:brk:0xb9`;
const PATH_FRAMES = { // [oracle] path1
  12: '27854d1ecf8e947c40c476b6042da3f7a8beb0222ffd7e9692cc1cbacd57e8c6', // walking, marker
  18: '4b869f736bf8d1d9942929eba8179d8ef0f88f03f87048d92392a3f85302f7cb', // selected again: path drawn
  20: 'bd547f676bfbef05ae29020c2103604c79a96250bb1a13fe9322683f28e18925',
  26: '84f27d6b1ee606b62c72dd410b138ec963389b54c73076fd02ef4db2529a1cc1',
};

test('order path of a walking squad selected again (and the move order of a selection list leader) equal the oracle', async () => {
  const { s, frames } = await run(PATH, 26, PATH_FRAMES);
  for (const k of Object.keys(PATH_FRAMES)) assert.equal(frames[k], PATH_FRAMES[k], `frame at loop head ${k}`);
  assert.equal(s.g.w(0xf3ce1), 4);
  assert.notEqual(s.g.d(0x13527c), 0xffffffff, 'end marker armed');
  // negative control: without the pass's records (a loop head alone) the renderer cannot draw
  // the path
  s.g.drawn = undefined;
  s.rendered = false;
  assert.throws(() => s.render(), /0x4d1f7/);
});

// A gun (the fort's Gatling, unit 9, manned: +0x79 = 2) selected by a click: the selection
// panel of its kind (0x2e88d: layout 0x12ecd0, images of the panel file) and the "no" pointer
// for a gun that does not turn (0x19a4b -> 0x19c38 -> 0x19c0c). [oracle: gun1]
const GUN = 'L2:mouse:1,0,988,524;L3:mouse:2,1,988,524;L4:mouse:4,0,988,524';
const GUN_FRAMES = {
  6: '5fe52b79c732c3a22216974470ebabb52afb906bc900b03a801ef440aa3a3ecc',
  14: 'b778fbc11ec416bf1d0509e1fde5826b6878b2cfdf2f83b7e4128ae7770126cd',
};

test('a gun selected: its selection panel kind and the pointer equal the oracle', async () => {
  const { s, frames } = await run(GUN, 14, GUN_FRAMES);
  for (const k of Object.keys(GUN_FRAMES)) assert.equal(frames[k], GUN_FRAMES[k], `frame at loop head ${k}`);
  assert.equal(s.g.w(0xf3ce1), 10, 'unit 9');
  assert.notEqual(s.g.b(0xf3d6b), 0);
  assert.notEqual(s.g.b(0xf3d6b), 4, 'a selection kind other than none / one unit');
  assert.equal(s.g.w(0xf3db7), 0xae4, 'the "no" pointer');
});

// A (all squads in the view: one selection list), then Shift + click on squad 1's unit 4
// (159, 191) at loop head 6: the squad leaves the list (FUN_0006db17 0x6db43 -> FUN_0006db89) and the list
// leader's leader unit is selected. [oracle] sh1: frames at loop heads 8 and 12 equal, memory at
// 12 equal outside the timing classes.
const SHIFT = 'L2:make:0x1e;L3:brk:0x9e;L5:make:0x2a;L6:mouse:1,0,636,764;L6:mouse:2,1,636,764;L7:mouse:4,0,636,764;L9:brk:0xaa';
test('Shift + click takes a squad out of the selection list (oracle sh1); without Shift the list stays', async () => {
  const want = { 8: '015abc0e3166ea7a75e298394bda9871cf67d70b3c0fc72bc196f3c915c27d02', 12: '7047e95e402efb286d0f9fa641f6459f5a78f90ac57a26bd5d36129784fecfea' };
  const a = await run(SHIFT, 12, want);
  for (const k of [8, 12]) assert.equal(a.frames[k], want[k], `loop head ${k}`);
  const list = (s) => sha(s.g.m.get(0x18e804 + 0x1fe000, 0xf4 * 4));
  const b = await run(SHIFT.replace('L5:make:0x2a;', '').replace(';L9:brk:0xaa', ''), 12, want);
  assert.deepEqual([...a.s.g.m.get(0x18e804 + 0x1fe000, 4)], [2, 0, 0xff, 2], '[oracle] squad 1 out of the list');
  assert.notEqual(list(b.s), list(a.s), 'negative control: a plain click leaves the list as it is');
  assert.notEqual(b.frames[12], want[12]);
});
