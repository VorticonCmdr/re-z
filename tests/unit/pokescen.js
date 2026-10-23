// Poke scenarios [oracle]: a path the real games do not reach (or only much later) is forced by changing bytes of a loop-head dump (the
// start), and the port and the Unicorn oracle run the same changed dump for N passes (docs/evidence/levels.md "Poke scenarios").
// Both start from BASE + POKES; the oracle's end state is the fixture local/captures/oracle/poke/NAME.emu.bin (sha256 in meta.json), the
// bases are the port's own loop-head dumps (tools/dev/level_run.mjs LEVEL PASS 1 PASS OUT, equal to the oracle's: tests/unit/level1play.test.js).
// Regenerate: node tools/dev/mkpoke.mjs [NAME ...] (needs the oracle's python with unicorn: ORACLE_PY, and the image: tools/oracle/build_image.mjs).
// Pokes: [static address, hex bytes in memory order] (the addresses of docs/re/NOTES.md; tools/dev/poke_dump.mjs). A scenario that never
// runs its branch proves nothing: `cover` lists the coverage marks (src/game/cover.js) it must reach.
const UNIT = (i) => 0x162e54 + 0xb8 * i;
const le16 = (v) => [v & 0xff, v >> 8].map((b) => b.toString(16).padStart(2, '0')).join('');
// the attack-ground order of a gun (order 2, FUN_0007b2a3 / FUN_0007b361 run by the order step): the target in the order words +0x50 / +0x52
const gunAim = (unit, x, y) => [[UNIT(unit) + 0x50, le16(x)], [UNIT(unit) + 0x52, le16(y)], [UNIT(unit) + 0x5a, '02']];
// the state that order 2 leaves a vehicle in (the vehicle order itself is gated): stat record +0xe / +0x10 = the target, +0x14 = 5,
// unit +0x31 bit 4, +0x5f = 3
const vehAim = (unit, stat, x, y) => [[UNIT(unit) + 0x31, '14'], [stat + 0xe, le16(x)], [stat + 0x10, le16(y)], [stat + 0x14, '05'], [UNIT(unit) + 0x5f, '03']];
// the same state with a unit or group target word (0xef1f + the unit's record offset, 0xfb2e + the group's)
const targetWord = (unit, stat, word, off) => [[UNIT(unit) + 0x31, '14'], [stat + 0xe, le16(word)], [stat + 0x10, le16(off)], [stat + 0x14, '05'], [UNIT(unit) + 0x5f, '03']];
export const BASES = {
  l1_0: { level: 1, pass: 0 },
  l1_4290: { level: 1, pass: 4290 },
  // the oracle's own loop head after `pass` passes of the level (the port's strict run stops at an untranslated path there)
  l13_4600: { level: 13, pass: 4600, oracle: true },
};
// level 1, unit 9 = the player's fort gun at (447, 1049): range (15 + 1) * 8 pixels; the only passable cells around it: x >= 452, y >= 1062
export const SCENARIOS = [
  { name: 'gun-pos-direct', start: 'l1_0', passes: 80, pokes: gunAim(9, 470, 1080), cover: ['search:direct', 'turretPos:ce4'], what: 'a gun with a passable ground target in range (FUN_00074a95 0x74ab9, FUN_0007509f)' },
  { name: 'gun-pos-blocked', start: 'l1_0', passes: 80, pokes: gunAim(9, 400, 1000), cover: ['search:none', 'turretPos:c45'], what: 'impassable target: no aim point, the gun gives the order up (0x74c45, 0x74db0)' },
  { name: 'gun-pos-range', start: 'l1_0', passes: 80, pokes: gunAim(9, 700, 1060), cover: ['turretPos:range'], what: 'target beyond the range (0x74aef)' },
  { name: 'gun-pos-objbox', start: 'l1_0', passes: 80, pokes: [...gunAim(9, 480, 1060), [UNIT(9) + 0xad, '01']], cover: ['turretPos:ccc'], what: '+0xad set, no object box at the target (0x74ccc)' },
  { name: 'gun-pos-boxrec', start: 'l1_0', passes: 80, pokes: [...gunAim(9, 480, 1060), [0xff3d4, 'd6011a041e001e00'], [0xff3e3, '02']], cover: ['turretPos:cb4'], what: 'a marked box record holds the target (0x74cb4: the group order is complete)' },
  { name: 'gun-pos-edge1', start: 'l1_0', passes: 80, pokes: gunAim(9, 440, 1070), cover: ['search:random', 'search:loop'], what: 'a target on an impassable cell next to passable ones: the random neighbour and the 3 x 3 scan' },
  { name: 'gun-pos-edge2', start: 'l1_0', passes: 80, pokes: gunAim(9, 424, 1110), cover: ['search:random', 'search:loop'], what: 'the same, other cell' },
  { name: 'gun-own-unit', start: 'l1_0', passes: 80, pokes: targetWord(9, 0x177f74, 0xef1f, 4 * 0xb8), cover: ['turretOwnUnit'], what: 'a gun whose target unit is of its own team (0x74fc2: the attack is over)' },
  { name: 'gun-own-group', start: 'l1_0', passes: 80, pokes: targetWord(9, 0x177f74, 0xfb2e, 1 * 0x48), cover: ['turretOwnGroup'], what: 'a gun whose target group is of its own team (0x74d7f)' },
  { name: 'veh-pos', start: 'l1_4290', passes: 150, pokes: vehAim(5, 0x177fcc, 440, 1060), cover: ['search:random', 'search:loop', 'turretPos:ce4'], what: 'the jeep (unit 5, level 1 pass 4290) shoots at a ground position (0x5815b)' },
  { name: 'veh-pos-moving', start: 'l1_4290', passes: 150, pokes: [...vehAim(5, 0x177fcc, 440, 1060), [0x177fcc + 0x17, '01']], cover: ['turretPos:ce4'], what: 'the same with the stat record\'s moving bit (0x74cf6: the move is stopped)' },
  { name: 'l13-fire47', start: 'l13_4600', passes: 1430, pokes: [], cover: ['state47'], what: 'level 13 from pass 4600 to the level end: the kind 0x10 soldiers fire in state 0x47 (FUN_0007455d; the weapon range of a soldier without a stat record reads linear 4)' },
];
