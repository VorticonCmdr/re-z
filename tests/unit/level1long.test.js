// The long whole games of level 1 (the others: level1play.test.js) against the in-game Unicorn oracle [oracle] (docs/evidence/levels.md "Level 1 whole games").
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
import { scenario } from './level1.js';

scenario('micro', { title: 'tanks and soldiers with attack orders', passes: 6365, heads: [1500, 3000, 4500, 6000] });
scenario('gren', { title: 'a defensive game (flags, two tanks, attack clicks at what comes near)', passes: 12000, heads: [3000, 6000, 9000] });
scenario('jeep', { title: 'a Jeep built in the fort factory, then the defence (the computer player grows to 99 units)', passes: 14000, heads: [3000, 6000, 9000, 10000, 12000] });
// pointer shapes with a selected tank and the selected gun (the jeep game after 3000 passes: tank 3 idle at its hulk's place, the gun 9)
scenario('hover2', {
  title: 'pointer shapes with a tank and the gun selected (after the jeep game\'s first 3000 passes)',
  base: ['jeep', 3000],
  passes: 1500,
  heads: [140, 196, 252, 308, 364, 420, 476, 532, 879, 935, 991, 1047, 1103, 1159, 1215, 1271],
});
scenario('allin2', { title: 'every squad to the fort again (vehicles push soldiers aside, knock them down, run them over)', passes: 5373, heads: [1500, 3000, 5000, 5372] });
scenario('lose2', { title: 'a failed push (6 of ours alive, the fort lost)', passes: 6295, end: 'defeat', level: 1, heads: [1500, 3500, 6000, 6294] });
