// A scenario that never runs its branch proves nothing: the player-input scenarios of tools/dev/scen/gates.mjs that are compared with the
// oracle in inputscen.test.js must also reach the translated branches they were made for (src/game/cover.js marks). The oracle side of
// the same paths is asserted when the fixture is made (tools/dev/input_fixture.mjs EXPECT = the original addresses it must execute).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPort } from './inputscen.js';
import { coverage, coverageReset } from '../../src/game/cover.js';

const G = 'tools/dev/scen/gates.mjs';
const CASES = [
  // the pointer over the selected kind 0x20 unit (0x194c4): bridge cells (the crew cannot step out), free ground (cursor 5), an object under it
  { ref: `${G}#kind20`, level: 9, passes: 600, keys: ['crew:flagged', 'hud:crewPointer:select'] },
  { ref: `${G}#kind20free`, level: 9, passes: 600, keys: ['crew:canLeave', 'hud:crewPointer:5'] },
  { ref: `${G}#kind20obj`, level: 9, passes: 600, keys: ['crew:canLeave', 'hud:crewPointer:no'] },
  // order 0xd of a vehicle: the crew steps out (FUN_00063da5 / FUN_00063df6, state 0x40)
  { ref: `${G}#crewout`, level: 9, passes: 300, keys: ['crew:canLeave', 'hud:crewPointer:5', 'crew:leaveObject'] },
  // order 0xd of a gun: the template search of a group without a saved one, and with one (FUN_00076cca)
  { ref: `${G}#gunhover`, level: 1, passes: 260, keys: ['crew:template', 'crew:gunLeaves'] },
  { ref: `${G}#gunhover2`, level: 1, passes: 260, keys: ['crew:gunLeaves'] },
  // the click on the door of an own repair bay with a damaged vehicle: the repair order (0x682e5, order word 0xacb)
  { ref: `${G}#repair15`, level: 15, passes: 400, keys: ['click:repair'] },
  // the damaged jeep ordered onto the door of another team's repair bay: the attack order, then 0x577de finds the door at the jeep's position (FUN_00028baf with the entry AX / BX)
  { ref: `${G}#attack15`, level: 15, passes: 400, keys: ['vehAimRecord', 'turretPos:door'] },
  // the move order onto an object that is not a hulk (0x7307c falls through to 0x730cf) and the blocked-target stop 0x73113
  { ref: 'tools/dev/scen/block.mjs#objmove', level: 1, passes: 260, keys: ['move:object'] },
  { ref: 'tools/dev/scen/block.mjs#blockedobj', level: 1, passes: 260, keys: ['move:object', 'move:blocked'] },
];

for (const c of CASES) {
  test(`gate scenario ${c.ref.split('#')[1]} reaches ${c.keys.join(', ')}`, async () => {
    coverageReset();
    await runPort(c.ref, c.passes, { level: c.level });
    for (const key of c.keys) assert.ok((coverage.get(key) || 0) > 0, `never reached ${key} (reached: ${JSON.stringify([...coverage])})`);
  });
}

// negative: the gun without the template path never marks it, and the flagged bridge cells never offer the cursor 5
test('gate scenario marks are specific', async () => {
  coverageReset();
  await runPort(`${G}#gunhover2`, 260, { level: 1 });
  assert.ok(!coverage.get('crew:template'), 'the saved template must skip the search');
  coverageReset();
  await runPort(`${G}#kind20`, 600, { level: 9 });
  assert.ok(!coverage.get('hud:crewPointer:5'), 'bridge cells must not offer the cursor 5');
});
