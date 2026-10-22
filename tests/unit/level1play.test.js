// Whole games of level 1 against the in-game Unicorn oracle [oracle] (docs/evidence/levels.md "Level 1 whole games").
// From level 1's first main-loop head (tests/unit/levels.js) the port runs strictly in a Session (4 ticks per pass) with a
// scripted player: the events of docs/evidence/scenarios/level1/NAME.script in the oracle's syntax (L<k>:mouse:AX,BX,CX,DX;
// k = 1 is the start loop head: INT 33h events, produced by tools/dev/strat.mjs strategies: pointer moves, selections and
// orders by clicking, as a human would). The oracle (tools/oracle/emu_m2.py --ingame --swapticks 4 --ail-returns NAME.ail.json
// --script ... --headsnaps ...) ran the original code from the same state; fixtures local/captures/oracle/level1
// (NAME.head_N.bin = the loop head after N passes, NAME.emu.bin = the end state: after the level end and the next level's
// (or the retry's) first loop head), sha256 in meta.json. Every byte of live 0x21f000..0x860000 is compared; the differing
// bytes are counted per environment class (tests/unit/levels.js INGAME_CLASSES) and asserted exactly; none may differ outside.
//   idle   no input: the computer player takes the own fort (defeat, pass 5631), the mission report (R), level 1 again
//   rush   one squad ordered to the enemy fort (defeat at pass 6498)
//   allin  every squad to the enemy fort, flags, a neutral tank boarded, grenades (defeat at pass 6434)
//   micro  tanks and soldiers with attack orders on the nearest enemy (6365 passes, the game goes on)
//   gren   flags for grenades, two tanks boarded, attack clicks at what comes near the fort: 12000 passes, both sides alive (15 / 15 units)
//   jeep   the production panel (Cancel, two arrows, Ok: a Jeep) and the defence: 14000 passes, the computer player has 99 units
//   allin2 allin with the order to (520, 210): enemy tanks push soldiers aside and knock them down at our fort (found: BH after FUN_0007a04e)
//   defend flags, tanks and a defence at the fort: the defeat at pass 4427 (vehicles killed by blasts)
//   lose2  the phased strategy with a late push: the defeat at pass 6294 with 6 units alive
//   win1   flags, two tanks, a staging point, the fort gun attacked, the fort gate taken: the WIN at pass 4313, the results
//          screen (Enter) and level 2's first loop head
//   win2/3 the same strategy with other timings (PG=2600; TY=230 PG=2400): wins at passes 4996 / 5199
//   hover  pointer shapes over twelve kinds of target with a grenade squad selected
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyIngame } from './levels.js';
import { scenario, play, script, fixture, NAMES } from './level1.js';

scenario('idle', { title: 'idle (the computer player wins)', passes: 5632, end: 'defeat', level: 1, heads: [2000, 5600, 5631] });
scenario('rush', { title: 'one squad to the enemy fort (defeat)', passes: 6499, end: 'defeat', level: 1, heads: [2000, 5000, 6498] });
scenario('allin', { title: 'all squads, flags, a boarded tank (defeat)', passes: 6435, end: 'defeat', level: 1, heads: [1000, 3000, 6000, 6433] });
scenario('defend', { title: 'defence with flags and tanks that ends in the defeat (blasts kill vehicles)', passes: 4428, end: 'defeat', level: 1, heads: [1500, 3000, 4400, 4427] });
scenario('win1', { title: 'the win (two tanks, the fort gun, the fort gate)', passes: 4314, end: 'win', level: 2, heads: [1000, 2000, 3000, 4000, 4313] });

scenario('win2', { title: 'a second win (the gun attacked later, the gate at pass 4996)', passes: 4997, end: 'win', level: 2, heads: [1500, 3500, 4996] });
scenario('win3', { title: 'a third win (staging further east, the gate at pass 5199)', passes: 5200, end: 'win', level: 2, heads: [1500, 3500, 5199] });

// grenade squad selected (the +0x95 of units 0..5 poked as in the oracle's start dump) and the pointer over twelve kinds of target
scenario('hover', {
  title: 'pointer shapes with a grenade squad selected',
  passes: 700,
  heads: [149, 206, 263, 320, 377, 434, 491, 548, 605, 662, 699],
  perturb: (g) => { for (let i = 0; i < 6; i++) g.setb(0x162ee9 + 0xb8 * i, 5); },
});

// Negative controls: the comparison sees a perturbed start (the RNG word), a script that lost its last order, and the win's
// fort capture gate (the unit that stands on the fort cell moved away)
test('level 1 negative controls: the RNG word, a missing order and a moved unit are detected', async () => {
  const early = (heads, perturb, name = 'win1', events = script('win1')) => play(events, heads[0] + 1, { [heads[0]]: (mem) => { early.rest = classifyIngame(mem, fixture(`${name}.head_${heads[0]}.bin`), NAMES).rest.length; } }, perturb);
  await early([1000], (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1));
  assert.ok(early.rest > 0, 'the RNG word');
  const ev = script('win1');
  const last = ev.filter((e) => e.k <= 1500).slice(0, -3); // the last click (move, press, release) before pass 1500 dropped
  await early([2000], null, 'win1', last);
  assert.ok(early.rest > 0, 'a missing order');
  await early([1000], (g) => g.setw(0x162e54 + 0x2c, g.w(0x162e54 + 0x2c) + 1));
  assert.ok(early.rest > 0, 'a unit one pixel off');
  await early([1000], null);
  assert.equal(early.rest, 0, 'the unperturbed run equals the oracle');
});
