// Small checks of the translated helpers of the player's input paths that no oracle scenario separates [static]: the Shift key state
// read through the wrapping DS-relative base [0xf4158] (the fuzz regression of tests/unit/inputfuzz.test.js depends on it), the object
// probe FUN_000754da / FUN_00029011 (kind 0x26 pointer and click) and the plain box record lookup FUN_0002ac6c.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelSetupFromCapture } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';
import { shiftKeysHeld, keyEvent } from '../../src/game/input.js';
import { objectNear } from '../../src/game/subsys/probe.js';
import { boxRecordPlainAt, boxRecordPlain } from '../../src/game/subsys/ordercheck.js';
import { S } from '../../src/game/memory.js';

async function level1() {
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  return new Session(c.mem, { strict: true, fs: await nodeSyncFS() }).g;
}

test('shiftKeysHeld: the key state bytes are read modulo 2^32 (the base [0xf4158] is 0xffe7....)', async () => {
  const g = await level1();
  assert.ok(g.d(0xf4158) > 0xf0000000, 'the DS-relative base is a wrapped offset');
  assert.equal(shiftKeysHeld(g), false);
  keyEvent(g, 0x2a); // left shift make
  assert.equal(shiftKeysHeld(g), true);
  keyEvent(g, 0xaa); // break
  assert.equal(shiftKeysHeld(g), false);
  keyEvent(g, 0x36); // right shift make
  assert.equal(shiftKeysHeld(g), true);
  keyEvent(g, 0xb6);
  assert.equal(shiftKeysHeld(g), false);
});

test('objectNear (FUN_000754da): one of the five sample points of the probe square inside a listed object type\'s 16 x 16 box', async () => {
  const g = await level1();
  const m = g.m;
  const rec = S(0x1b188c);
  // an otherwise empty table with one record of the first listed type at (200, 300)
  for (let n = 0; n < 0xc8; n++) m.w16(rec + n * 0x28, 0xffff);
  m.w16(rec + 5 * 0x28, 200);
  m.w16(rec + 5 * 0x28 + 2, 300);
  m.w32(rec + 5 * 0x28 + 4, S(0xd607c));
  g.setb(0x1078be, 4);
  assert.equal(objectNear(g, 205, 305), rec + 5 * 0x28, 'the probe corner is inside');
  assert.equal(g.d(0xf4134), rec + 5 * 0x28);
  assert.equal(objectNear(g, 196, 296), rec + 5 * 0x28, 'the far corner (size 4) touches the box: (200, 300)');
  assert.equal(objectNear(g, 190, 296), null, 'every sample point is left of the box');
  assert.equal(objectNear(g, 218, 300), null, 'right of the box (216) by more than the probe');
  g.setb(0x1078be, 0);
  assert.equal(objectNear(g, 190, 290), rec + 5 * 0x28, 'without a size the probe square is 16: its far corner (206, 306) is inside');
  m.w32(rec + 5 * 0x28 + 4, S(0xd5974)); // another type
  assert.equal(objectNear(g, 205, 305), null, 'other object types are not examined');
});

test('boxRecordPlainAt: the record with +0xf bit 1 clear that holds the point, else null', async () => {
  const g = await level1();
  const m = g.m;
  const box = S(0xff3d4);
  for (let n = 0; n < 12; n++) m.w16(box + n * 0x1a, 0xffff);
  m.w16(box + 3 * 0x1a, 100); m.w16(box + 3 * 0x1a + 2, 200); m.w16(box + 3 * 0x1a + 4, 64); m.w16(box + 3 * 0x1a + 6, 32);
  m.w8(box + 3 * 0x1a + 0xf, 0);
  assert.equal(boxRecordPlainAt(g, 120, 210), box + 3 * 0x1a);
  assert.equal(boxRecordPlain(g, 120, 210), true);
  assert.equal(boxRecordPlainAt(g, 99, 210), null);
  m.w8(box + 3 * 0x1a + 0xf, 2); // bit 1 set: FUN_0002acb0's records, not FUN_0002ac6c's
  assert.equal(boxRecordPlainAt(g, 120, 210), null);
});
