// Production in the player's fort factory (the building panel, src/game/subsys/building.js):
// from run r260 loop head 100, click the own fort factory (the panel opens, the view centres
// on it), Cancel the running item (Grunt), the down arrow twice (Jeep), Ok (command 0xff
// starts the Jeep). Evidence [oracle]: tools/oracle/emu_m2.py --ingame --svga from the same
// dump with the same loop-head events (scenario fac3, tools/dev/ingame_oracle.mjs): the
// displayed 640x400 frames at loop heads 13..46 (sha256 below) and the building record and
// panel globals at loop head 46. The port's frames equal them in every pixel; its memory
// differs from the oracle's only in timer counters, the stack, the pointer save-under and the
// Miles mixer/channel state (the oracle stubs the sound driver).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../../src/game/memory.js';
import { MemorySprites, Playfield } from '../../src/render/playfield.js';
import { Framebuffer } from '../../src/render/framebuffer.js';
import { UnsupportedPath } from '../../src/game/core.js';
import { dumpPath, sessionAtDump, runScript, click, sha } from './ingame.js';

const FACTORY = 'L2:mouse:1,0,1056,712;L3:mouse:2,1,1056,712;L4:mouse:4,0,1056,712;'; // (264, 178)
const CANCEL = click(14, 310, 186);
const DOWN = click(20, 281, 200) + click(26, 281, 200);
const OK = click(32, 310, 201);

// [oracle] fac3: sha256 of the displayed frame (indices) at these loop heads
const ORACLE_FRAMES = {
  13: '8b9014c4827b243b7f28307863caf25e27c5da789f357388fde27a41ff36281e', // panel open: Grunt in production, Time 1:33
  18: 'e24f2816555ceff8588b4035c7a31c306a909806def167078891334d85c789b4', // after Cancel: "Select", grey portrait, arrows
  24: '285971fa355a8f92a25d0171ac4486c8f68056dd46db309c73650fe58c4569f0', // first down arrow
  30: 'c6072999c5ca9d43c457ccea77495361d3cf14754b3cabc4dac83e6001043ee3', // Jeep (vehicle preview 0x270e6), Time 9:01
  36: '8d194a7aac5243d0318bdb4b5f67fa22823c6a8c39b7add649eac928b879d5b0', // after Ok: producing the Jeep
  46: 'd048dca230cf552468cc1b2975aed186659e1bcae94dc5acc8a6ac50f59d64e0',
};
// [oracle] fac3 loop head 46: fort factory team 0 (building record 7)
const ORACLE_RECORD7 = 'b0 01 30 04 02 08 e1 0b ff ff f4 ff e8 03 00 00 00 00 00 00 00 00 64 fc 36 00 0f 27 0f 27 5a bf 37 00 c5 6b 00 00 e9 6b 00 00 00 00 00 00 ff ff ff ff ff 02 00 00 ff 00 40 00 00 b1 64 fc 36 00 02 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff';
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const REC7 = S(0x17c0d8) + 7 * 0x50;

async function run(script, until) {
  const s = await sessionAtDump(dumpPath('r260', 100));
  const frames = {};
  runScript(s, script, until, { at: (k, ss) => { if (ORACLE_FRAMES[k]) frames[k] = sha(ss.fb.pixels.subarray(0, 640 * 400)); } });
  return { s, frames };
}

test('production: open the fort factory panel, Cancel, choose the Jeep, Ok: frames and state equal the oracle', async () => {
  const { s, frames } = await run(FACTORY + CANCEL + DOWN + OK, 46);
  const g = s.g;
  for (const k of Object.keys(ORACLE_FRAMES)) assert.equal(frames[k], ORACLE_FRAMES[k], `frame at loop head ${k}`);
  assert.equal(hex(g.m.get(REC7, 0x50)), ORACLE_RECORD7, 'building record 7');
  assert.equal(g.d(0x11eab4), REC7, 'panel open on the fort factory');
  assert.equal(g.b(0x11ed7f), 0xb, 'chosen item: Jeep');
  assert.equal(g.m.u8(REC7 + 7), 0xb, 'the factory produces item 0xb');
  assert.equal(g.b(0x11ed9a), 2);
  assert.equal(g.d(0x1e50e4), 9, 'close countdown after Ok (0x16 - passes)');
  assert.deepEqual([g.d(0x1e50dc), g.d(0x1e50e0)], [0xe0, 0x84], 'box origin');
});

test('production negative controls: without Cancel the item cannot change; the panel is not drawn from a loop head alone', async () => {
  const { s, frames } = await run(FACTORY + DOWN + OK, 30);
  assert.equal(s.g.m.u8(REC7 + 7), 2, 'still the Grunt (the arrows act only while nothing is produced)');
  assert.notEqual(frames[30], ORACLE_FRAMES[30]);
  assert.equal(frames[13], ORACLE_FRAMES[13], 'the same up to the first difference');
  // the loop-head renderer cannot reproduce the panel (drawn straight onto the page by the pass)
  const pf = new Playfield(s.g.m, new MemorySprites(s.g), { strict: true });
  assert.throws(() => pf.render(new Framebuffer()), (e) => e instanceof UnsupportedPath && /buildingBox/.test(e.where));
});

// The fort factory finishes its Grunt squad: production counter +0x22 of record 7 poked to 0x20
// in the start state (in the oracle run as well: emu_m2.py --poke 17c32a=20,17c32b=0) so it
// completes in the first passes: the squad spawns at the fort exit (FUN_00041aa6, FUN_0004fb02
// with [0xff37b] = 1), walks to its places, the "Robot Manufactured" banner (0x11eab8, 0x27333)
// shows; at loop head 22 the banner is clicked: the squad is selected and the view centres on
// the factory. [oracle: prod3]
const POKE = [[0x17c32a, 0x20], [0x17c32b, 0]];
const DONE_FRAMES = {
  24: '644e5a6544ffd8aba4bcba3ed9998836ac4da9fa324761f7de04592e6e66fe1b',
  30: '7bc225bcb60d4555939d6459a20bbfc93ec5385e7df612f2eccd7165a772fd82',
  40: '4c8419524c6d6963282a4d718a551eb99fef10e70d8af2754d0db55c0a5a73ad',
};
const ORACLE_RECORD7_DONE = 'b0 01 30 04 02 08 e1 02 ff ff 00 00 e8 03 00 00 00 00 00 00 00 00 64 fc 36 00 0f 27 0f 27 5a bf 37 00 ae 5b 00 00 ae 5b 00 00 00 00 00 00 ff ff ff ff ff 02 28 00 ff 00 40 00 00 b1 64 fc 36 00 ff 00 ff ff ff ff ff ff ff ff ff ff ff ff ff ff';

test('production completes: the squad leaves the fort, the banner, a click on it selects the squad (oracle)', async () => {
  const s = await sessionAtDump(dumpPath('r260', 100), { poke: POKE });
  const frames = {};
  const units0 = s.g.b(0xfe920);
  let seen = false;
  runScript(s, click(22, 300, 15), 40, { at: (k, ss) => {
    if (DONE_FRAMES[k]) frames[k] = sha(ss.fb.pixels.subarray(0, 640 * 400));
    if (ss.g.d(0x11eab8) !== 0) seen = true;
  } });
  for (const k of Object.keys(DONE_FRAMES)) assert.equal(frames[k], DONE_FRAMES[k], `frame at loop head ${k}`);
  const g = s.g;
  assert.ok(seen, 'banner shown');
  assert.equal(g.b(0xfe920), 0xd, '[oracle] team 0 units');
  assert.ok(g.b(0xfe920) > units0);
  assert.equal(g.w(0xf3ce1), 0x15, '[oracle] the new squad leader selected');
  assert.equal(g.d(0x11eab8), 0, 'banner taken');
  assert.equal(hex(g.m.get(REC7, 0x50)), ORACLE_RECORD7_DONE, 'building record 7 (the next Grunt in production)');
});
