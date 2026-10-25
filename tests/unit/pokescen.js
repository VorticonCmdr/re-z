// Poke scenarios [oracle]: a path the real games do not reach (or only much later) is forced by changing bytes of a loop-head dump (the
// start), and the port and the Unicorn oracle run the same changed dump for N passes (docs/evidence/levels.md "Poke scenarios").
// Both start from BASE + POKES; the oracle's end state is the fixture local/captures/oracle/poke/NAME.emu.bin (sha256 in meta.json), the
// bases are the port's own loop-head dumps (tools/dev/level_run.mjs LEVEL PASS 1 PASS OUT, equal to the oracle's: tests/unit/level1play.test.js).
// Regenerate: node tools/dev/mkpoke.mjs [NAME ...] (needs the oracle's python with unicorn: ORACLE_PY, and the image: tools/oracle/build_image.mjs).
// Pokes: [static address, hex bytes in memory order] (the addresses of docs/re/NOTES.md; tools/dev/poke_dump.mjs). A scenario that never
// runs its branch proves nothing: `cover` lists the coverage marks (src/game/cover.js) it must reach.
const UNIT = (i) => 0x162e54 + 0xb8 * i;
// move a unit to (x, y) (map position, its 128-pixel sector byte +0x38)
const moveUnit = (unit, x, y) => [[UNIT(unit) + 0x2c, le16(x)], [UNIT(unit) + 0x2e, le16(y)], [UNIT(unit) + 0x38, ((x >> 7) + ((y >> 7) << 4)).toString(16).padStart(2, '0')]];
const le32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff].map((b) => b.toString(16).padStart(2, '0')).join('');
const live = (st) => st + 0x1fe000;
// command 5 (the ground attack word 0xd80, the point (470, 1080)) for unit u: the command registers of FUN_00046a75
const issue5 = (u) => [[0xff210, '05'], [0xf4048, le32(live(UNIT(u)))], [0xf3e0f, '800d'], [0xf3e11, le16(470)], [0xf3e13, le16(1080)]];
const le16 = (v) => [v & 0xff, v >> 8].map((b) => b.toString(16).padStart(2, '0')).join('');
// a particle record (pool 0x149714, 0x2c bytes; tools/dev/scan_particles.mjs) of level 1 pass 4290's slot 1 (a pixel particle, expiry 0x6c05a) with its world
// offset (+6 / +8), life (+0x12) and expiry routine (+0x14, static address) replaced
const PARTICLE = '05000f00cdffc1005f0400000104048f667f1f005ab027000000070000000000000000000000000000000000';
const PARTICLE_SPRITE = '07000200d0ff78005c030000020202f50000bd005ab0270004020500a30c0000000000000000000000000000'; // level 7 pass 3280's slot 0 (+0xc = 2): a sprite particle (+0x18 bit 2, sprite 0xca3)
const particle = (slot, { x, y, life, cb, tpl = PARTICLE, set = {} }) => {
  const b = (tpl.match(/../g)).map((h) => parseInt(h, 16));
  for (const [o, v] of Object.entries(set)) b[Number(o)] = v;
  b[6] = x & 0xff; b[7] = x >> 8; b[8] = y & 0xff; b[9] = y >> 8;
  b[0x12] = life & 0xff; b[0x13] = life >> 8;
  const live = cb + 0x20f000;
  for (let i = 0; i < 4; i++) b[0x14 + i] = (live >>> (8 * i)) & 0xff;
  return [0x149714 + slot * 0x2c, b.map((v) => v.toString(16).padStart(2, '0')).join('')];
};
// the attack-ground order of a gun (order 2, FUN_0007b2a3 / FUN_0007b361 run by the order step): the target in the order words +0x50 / +0x52
const gunAim = (unit, x, y) => [[UNIT(unit) + 0x50, le16(x)], [UNIT(unit) + 0x52, le16(y)], [UNIT(unit) + 0x5a, '02']];
// the state that order 2 leaves a vehicle in (the vehicle order itself is gated): stat record +0xe / +0x10 = the target, +0x14 = 5,
// unit +0x31 bit 4, +0x5f = 3
const vehAim = (unit, stat, x, y) => [[UNIT(unit) + 0x31, '14'], [stat + 0xe, le16(x)], [stat + 0x10, le16(y)], [stat + 0x14, '05'], [UNIT(unit) + 0x5f, '03']];
// the same state with a unit or group target word (0xef1f + the unit's record offset, 0xfb2e + the group's)
const targetWord = (unit, stat, word, off) => [[UNIT(unit) + 0x31, '14'], [stat + 0xe, le16(word)], [stat + 0x10, le16(off)], [stat + 0x14, '05'], [UNIT(unit) + 0x5f, '03']];
// the jeep (unit 5) in the aim state without an attack order (+0x62 bit 3): its stat record's target word / offset (0x577de)
const jeepRec = (word, off) => [[UNIT(5) + 0x62, '18'], [0x177fcc + 0xe, le16(word)], [0x177fcc + 0x10, le16(off)]];
// the jeep (unit 5) as a unit of kind k with the move marker +0xa3 = 0xabb; building 3 made a repair bay (type 0, alive)
const endMark = (k) => [[UNIT(5) + 0x30, k.toString(16)], [UNIT(5) + 0xa3, 'bb0a']];
const bld3type0 = [[0x17c0d8 + 3 * 0x50 + 4, '00']];
// the enemy soldier unit 1 as the attacker in state 3 at (372, 1109), facing north, 12 pixels from the player's soldier unit 4 at (372, 1097) with 2 hit points
const listDeath = [[UNIT(1) + 0x35, '03'], [UNIT(1) + 0x3c, '00'], [UNIT(1) + 0x32, '02'], [UNIT(1) + 0x39, '00'], ...moveUnit(1, 372, 1109), [UNIT(4) + 0x3a, '02']];
// selection list 0 (0x18e804): the bytes [leader group, groups ...]
const selList = (b) => [[0x18e804, b.map((x) => x.toString(16).padStart(2, '0')).join('')]];
// a unit made kind 0x26 in state 0x3c
const k26 = (u) => [[UNIT(u) + 0x30, '26'], [UNIT(u) + 0x35, '3c']];
// a type 0x26 unit selected (the jeep, unit 5 of level 1 pass 4290: a synthetic state; its drawing would crash the original, so the scenarios call the pointer
// decision FUN_000192e2 / the left click FUN_00067d9a once, without passes): the view at (vx, vy) = (300, 930), the pointer at a screen point
const sel26 = (px, py, vx = 300, vy = 930) => [[UNIT(5) + 0x30, '26'], [0xf3ce1, '0600'], [0xf3f60, le16(vx) + '0000'], [0xf3f64, le16(vy) + '0000'], [0xf3cdb, le16(px)], [0xf3cdd, le16(py)], [0xfe97b, '00']];
// the object record 28 made a "near" type (0xd607c) and put at the map point
const obj28 = (x, y) => [[0x1b1cec, le16(x) + le16(y)], [0x1b1cf0, '7c402d00']];
// level 1 pass 4290: building 3 (the power station, type 8, box (688..752, 912..960)) owned by the player's team (its record pointer +0x1e = building 7's) and damaged / not
const bld3own = [[0x17c0d8 + 3 * 0x50 + 0x1e, '5abf3700']];
const bld3hurt = [...bld3own, [0x17c0d8 + 3 * 0x50 + 0x1c, 'e803']];
// the explosion FUN_00082e0c of a beam (a record with +0x21 bit 6: the zero area 0x1c0000 stands in for the projectile record; [0x13c942] = 0xff and [0x13c96c] = 1 as FUN_000589df sets them):
// 0x83227 / FUN_00083508 / FUN_000754c6 / FUN_0007e1e0 / FUN_00082cb4 [oracle at the call, poke beam-*]
// The POPAD at 0x83227 pops one frame too many: the registers FUN_00083508 gets are the stack words above the explosion's return address (EDI = [0], ESI = [1], EBP = [2], EBX = [4],
// EDX = [5], ECX = [6], EAX = [7]): in the call scenarios the words [2], [4] and [7] are poked (the stack sits at 0x4015a4 + 4 k = static 0x2035a4 + 4 k) to the beam point (x, y) and EBP' = 0x1c0000
const beamCall = (x, y, dl, extra = [], ex = x, ey = y) => ({ start: 'l1_4290', passes: 30, pokes: [[0x1c0000 + 0x21, '40'], [0x13c942, 'ff'], [0x13c96c, '01'], [0x2035a4 + 8, le32(0x1c0000)], [0x2035a4 + 16, le32(y)], [0x2035a4 + 28, le32(x)], ...extra],
  call: { entry: '82e0c', regs: `eax=${ex.toString(16)},ebx=${ey.toString(16)},edx=${dl.toString(16)},ebp=s1c0000`, fn: 'explosion', args: { ax: ex, bx: ey, dl, ebp: 0x1c0000, popped: { ax: x, bx: y, ebp: 0x1c0000 } } } });
// building 3 (the power station, 1500 hit points at (688, 912), fire records at 0x170e54, 0x12 bytes each): damaged to 1000, two fire records (limits 500 and 100: the first stops burning)
const bld3fire = [[0x17c0d8 + 3 * 0x50 + 0x1c, 'e803'], [0x170e54, '1000'], [0x170e54 + 0xa, 'f401'], [0x170e54 + 0xe, '02'], [0x170e54 + 0x12, '1000'], [0x170e54 + 0x12 + 0xa, '6400'], [0x170e54 + 0x12 + 0xe, '02']];
const BEAM_SCENARIOS = [
  { name: 'beam-building', ...beamCall(700, 930, 20, bld3fire), cover: ['beamBuilding'], what: 'a beam explosion on the damaged power station: +0x1c = 1000 + 20, the fire record with limit 500 stops burning (bit 1), the one with 100 keeps it, the explosion record with flag 2 and a spray particle' },
  { name: 'beam-building-full', ...beamCall(700, 930, 20, [[0x17c0d8 + 3 * 0x50 + 0x1c, 'dc05']]), cover: ['beamBuilding'], what: 'the same on an undamaged building (+0x1c = +0x1a): nothing is repaired' },
  { name: 'beam-building-cap', ...beamCall(700, 930, 200, [[0x17c0d8 + 3 * 0x50 + 0x1c, 'f405']]), cover: ['beamBuilding'], what: 'the repair is capped at +0x1a' },
  { name: 'beam-object', ...beamCall(0x2d0, 0x440, 0, obj28(0x2d0, 0x440), 0x280, 0x500), cover: ['beamObject'], what: 'no building at the point (the explosion itself, at (0x280, 0x500), spares the object), an object of the near types: its record is freed and a smoke puff (FUN_0007e1e0) starts' },
  { name: 'beam-none', ...beamCall(0x2a0, 0x3a0, 20), cover: ['beamRecord'], what: 'nothing at the point: only the explosion record of FUN_00083508 and the spray particle' },
  { name: 'beam-none-call', ...beamCall(0x2a0, 0x3a0, 20), passes: 0, cover: ['beamRecord'], what: 'the same, the state right after the call (no passes)' },
  // the first impact of a real beam (a type 0x26 unit's two beams, level 1 pass 4290): the oracle stops right after FUN_00083508 returned (0x8322d, first time): the POPAD's stack words give
  // FUN_00083508 AX = BX = the beam record's low word and EBP = the BX argument as a pointer into the vector table (the port's memory there: env.lowMemory)
  { name: 'beam-flight-impact', start: 'l1_4290', passes: 40, stopAt: '8322d#1', beamStop: true, pokes: [...k26(10), [UNIT(10) + 0x28, '84200000'], [UNIT(10) + 0x87, '02'], [UNIT(10) + 0x8e, '02']], cover: ['beamRecord'], what: 'a real beam impact up to the return of FUN_00083508 (the first 0x8322d)' },
  { name: 'beam-splash', ...beamCall(0x2a0, 0x3a0, 20, [[0x16f3c4, '9c029c030000000001' + '00']]), cover: [], what: 'a splash record (flag 1) at the point ends FUN_00083508 at once' },
];
export const BASES = {
  l1_0: { level: 1, pass: 0 },
  l1_4290: { level: 1, pass: 4290 },
  // the oracle's own loop head after `pass` passes of the level (the port's strict run stops at an untranslated path there)
  l13_4600: { level: 13, pass: 4600, oracle: true },
  l12_4999: { level: 12, pass: 4999, oracle: true },
  l14_5090: { level: 14, pass: 5090, oracle: true },
  l15_3598: { level: 15, pass: 3598, oracle: true },
  l11_3414: { level: 11, pass: 3414, oracle: true },
  l9_4340: { level: 9, pass: 4340, oracle: true },
  // the oracle's loop heads of the earlier fixtures (play/NN_pN.emu.bin, eco/lN_pM.emu.bin: pass 2983 = play 03_p2983, 5159 = eco l6_p2439 ...)
  l2_4258: { level: 2, pass: 4258, oracle: true },
  l3_2983: { level: 3, pass: 2983, oracle: true },
  l4_2690: { level: 4, pass: 2690, oracle: true },
  l5_2515: { level: 5, pass: 2515, oracle: true },
  l7_3280: { level: 7, pass: 3280, oracle: true },
  // the port's own loop head (real sample handles: an oracle dump has the stub's zeroed handle structure, which the port's pan call cannot read)
  l7p_3280: { level: 7, pass: 3280 },
  l6_5159: { level: 6, pass: 5159, oracle: true },
  l8_3947: { level: 8, pass: 3947, oracle: true },
  l10_4400: { level: 10, pass: 4400, oracle: true },
  l16_2841: { level: 16, pass: 2841, oracle: true },
  l18_4683: { level: 18, pass: 4683, oracle: true },
  l19_2377: { level: 19, pass: 2377, oracle: true },
  l20_2202: { level: 20, pass: 2202, oracle: true },
  l17_3922: { level: 17, pass: 3922, oracle: true },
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
  { name: 'veh-aim-record', start: 'l1_4290', passes: 150, pokes: [[UNIT(5) + 0x62, '18'], [0x177fcc + 0xe, le16(440)], [0x177fcc + 0x10, le16(1060)]], cover: ['vehAimRecord'], what: 'the jeep (unit 5) with +0x62 bit 3 and a ground point in its record but no attack order (+0x31 bit 4, +0x67 bit 7 clear): the turret looks the target up (0x577de, FUN_00074a95) and turns on' },
  // 0x577de with a unit / group word in the record (the jeep, unit 5, +0x62 bit 3, no attack order): FUN_00074a95's unit and group branches, then the turret turn 0x577fb.
  // Enemy group 136 (0x2640: units 2, 6, 8 at (124..152, 994..1006)), the own group 1 (0x48: leader unit 4), the free group 5, the dead unit 12 (team 1)
  { name: 'veh-aim-unit', start: 'l1_4290', passes: 150, pokes: [...jeepRec(0xef1f, 2 * 0xb8), ...moveUnit(2, 410, 990)], cover: ['vehAimRecord'], what: 'the jeep with a unit word in its record (enemy unit 2 moved next to it): FUN_00074a95 0x74f6d, then 0x577fb' },
  { name: 'veh-aim-unit-far', start: 'l1_4290', passes: 150, pokes: jeepRec(0xef1f, 2 * 0xb8), cover: ['vehAimRecord', 'turretApproach'], what: 'the same with the enemy unit where it is (beyond the jeep\'s range: the approach)' },
  { name: 'veh-aim-group', start: 'l1_4290', passes: 150, pokes: [...jeepRec(0xfb2e, 0x2640), ...moveUnit(2, 410, 990)], cover: ['vehAimRecord'], what: 'a group word (enemy group 136, leader unit 2 next to the jeep): 0x74d21' },
  { name: 'veh-aim-group-far', start: 'l1_4290', passes: 150, pokes: jeepRec(0xfb2e, 0x2640), cover: ['vehAimRecord', 'turretApproach'], what: 'the same with the group where it is' },
  { name: 'veh-aim-own-unit', start: 'l1_4290', passes: 150, pokes: jeepRec(0xef1f, 4 * 0xb8), cover: ['vehAimRecord', 'turretOwnUnit'], what: 'a unit of the jeep\'s own team (0x74fc2: the attack is over)' },
  { name: 'veh-aim-own-group', start: 'l1_4290', passes: 150, pokes: jeepRec(0xfb2e, 0x48), cover: ['vehAimRecord', 'turretOwnGroup'], what: 'a group of the jeep\'s own team (0x74d7f)' },
  { name: 'veh-aim-gone-group', start: 'l1_4290', passes: 150, pokes: jeepRec(0xfb2e, 5 * 0x48), cover: ['vehAimRecord', 'turretGroupGone'], what: 'an empty group (+0x13 = 0xff, 0x74d85)' },
  { name: 'veh-aim-dead-unit', start: 'l1_4290', passes: 150, pokes: jeepRec(0xef1f, 12 * 0xb8), cover: ['vehAimRecord', 'turretUnitDead'], what: 'a unit that is not alive (+0x31 bit 2 clear, 0x74dd0)' },
  // state 0x3c (FUN_000258a8, +0x30 = 0x26): enemy vehicle unit 10 (level 1 pass 4290, state 0x3a at (503, 352), out of the view: the original cannot draw a
  // type 0x26 unit, 0x7ce4d) made a kind 0x26 unit in state 0x3c (a synthetic state: no level has such a unit)
  { name: 'state3c-idle', start: 'l1_4290', passes: 40, pokes: [...k26(10), [UNIT(10) + 0x28, '84200000']], cover: ['state3c'], what: 'a type 0x26 unit in state 0x3c, no burst, a ground target (+0x28 = 0x2084)' },
  { name: 'state3c-burst', start: 'l1_4290', passes: 3, pokes: [...k26(10), [UNIT(10) + 0x28, '84200000'], [UNIT(10) + 0x87, '02'], [UNIT(10) + 0x8e, '02']], cover: ['state3c:burst'], what: 'the burst: turret facing + 1, two beams in flight (3 passes: the impact, 0x589f9 / 0x83227, is gated), +0x8e counted down, then bit 1 cleared' },
  { name: 'state3c-order-end', start: 'l1_4290', passes: 3, pokes: [...k26(10), [UNIT(10) + 0x28, '28a13700'], [UNIT(10) + 0x87, '02'], [UNIT(10) + 0x8e, '00']], cover: ['state3c:burst', 'state3c:orderEnd'], what: 'a target that is an undamaged building record (+0x1a = +0x1c): the group\'s order ends (FUN_00057379), +0x31 bit 4 cleared' },
  { name: 'state3c-damaged', start: 'l1_4290', passes: 3, pokes: [...k26(10), [UNIT(10) + 0x28, '28a13700'], [0x17c0d8 + 0x50 + 0x1c, 'e803'], [UNIT(10) + 0x87, '02'], [UNIT(10) + 0x8e, '01']], cover: ['state3c:burst'], what: 'the same with a damaged building record: the order goes on' },
  // FUN_0004d424 (the order's end marker) called on a type 0x24 unit (the jeep, unit 5; +0xa3 = 0xabb, the move marker) with the path end (EAX, EBX) inside / outside the
  // footprint of an alive type-0 building (building 3 made type 0: 5 x (4 - 2) cells of 16 pixels at (688, 912)); the 0x24 branch 0x4d435 .. 0x4d49e gives 0xacb
  { name: 'endmark24-in', start: 'l1_4290', passes: 0, pokes: [...endMark(0x24), ...bld3type0], call: { entry: '4d424', regs: 'eax=2c0,ebx=3a0,ebp=s1631ec', fn: 'endMarker', args: { ebp: 0x1631ec, ax: 0x2c0, bx: 0x3a0 } }, cover: ['hud:endMarker24'], what: 'kind 0x24, the path end inside an alive type-0 building: the repair marker 0xacb replaces +0xa3' },
  { name: 'endmark24-out', start: 'l1_4290', passes: 0, pokes: [...endMark(0x24), ...bld3type0], call: { entry: '4d424', regs: 'eax=2c0,ebx=400,ebp=s1631ec', fn: 'endMarker', args: { ebp: 0x1631ec, ax: 0x2c0, bx: 0x400 } }, cover: [], what: 'kind 0x24, the path end outside the footprint: the unit\'s own marker word' },
  { name: 'endmark24-wrecked', start: 'l1_4290', passes: 0, pokes: [...endMark(0x24), ...bld3type0, [0x17c0d8 + 3 * 0x50 + 0x1c, '0000']], call: { entry: '4d424', regs: 'eax=2c0,ebx=3a0,ebp=s1631ec', fn: 'endMarker', args: { ebp: 0x1631ec, ax: 0x2c0, bx: 0x3a0 } }, cover: [], what: 'the building wrecked (+0x1c = 0, FUN_00028e6e skips it): the own marker word' },
  { name: 'endmark24-type8', start: 'l1_4290', passes: 0, pokes: endMark(0x24), call: { entry: '4d424', regs: 'eax=2c0,ebx=3a0,ebp=s1631ec', fn: 'endMarker', args: { ebp: 0x1631ec, ax: 0x2c0, bx: 0x3a0 } }, cover: [], what: 'the building is not of type 0 (the power station): FUN_00028cce gives CLC, the own marker word' },
  { name: 'endmark22-in', start: 'l1_4290', passes: 0, pokes: [...endMark(0x22), ...bld3type0], call: { entry: '4d424', regs: 'eax=2c0,ebx=3a0,ebp=s1631ec', fn: 'endMarker', args: { ebp: 0x1631ec, ax: 0x2c0, bx: 0x3a0 } }, cover: [], what: 'a kind 0x22 unit with the same end point: only kind 0x24 takes the repair marker' },
  // order 5 of a boarded unit (class +0x79 = 2: the fort gun u9, leader of group 3): FUN_0007586c calls FUN_00075882 = NOP / RET (0x7587c), FUN_00046a75 jumps to 0x46b88 and on to
  // 0x46b8d. The group's attack order on enemy group 136 (0x2640) while the gun's own order 5 aims at a dead unit (12): the gun takes the group's order (0x7b467)
  { name: 'boarded-group-order', start: 'l1_4290', passes: 0, pokes: [[UNIT(9) + 0x5a, '05'], [UNIT(9) + 0x50, '1fef'], [UNIT(9) + 0x52, le16(12 * 0xb8)], [0x1857a4 + 3 * 0x48 + 0x3a, '05'], [0x1857a4 + 3 * 0x48 + 0x2c, '2efb'], [0x1857a4 + 3 * 0x48 + 0x2e, le16(0x2640)], [0xf3f84, le32(live(0x1857a4 + 3 * 0x48))]], call: { entry: '7b3b5', regs: 'ebp=s' + UNIT(9).toString(16), fn: 'orderDone', args: { ebp: UNIT(9) } }, cover: ['boarded:groupOrder'], what: 'FUN_0007b3b5 for the gun: its own order 5 is over (dead target) while the group\'s order 5 stays: the leader takes the group order (0x7b467; FUN_0007586c is a no-op for class 2)' },
  // command 5 issued for a boarded unit (FUN_00046a75, player path / the computer player's path territory.js): the gun u9 (team 0) and the enemy gun u19 (team 1: the command is queued),
  // the point 0xd80 (470, 1080). With [0x134e88] = 1 the boarded unit skips the immediate branch (0x46bd3): the command executes the normal way ([0x1d5abb] = 1)
  { name: 'boarded-issue', start: 'l1_4290', passes: 0, pokes: issue5(9), call: { entry: '46a75', regs: '', fn: 'issueCommand', args: {} }, cover: ['boarded:issue', 'boarded:command'], what: 'command 5 for the player\'s gun: FUN_00075882 is a NOP, 0x46b8d; the order word 5 is stored (the order step would show the fatal error screen next pass, 0x7ae23)' },
  { name: 'boarded-issue-134', start: 'l1_4290', passes: 0, pokes: [...issue5(9), [0x134e88, '01']], call: { entry: '46a75', regs: '', fn: 'issueCommand', args: {} }, cover: ['boarded:issue', 'boarded:command'], what: 'the same with [0x134e88] = 1: a boarded unit does not take the immediate branch 0x46bd3' },
  { name: 'boarded-issue-team1', start: 'l1_4290', passes: 0, pokes: issue5(19), call: { entry: '46a75', regs: '', fn: 'issueCommand', args: {} }, cover: ['boarded:issue'], what: 'the enemy gun: 0x46bcd, the command is queued for the computer player (FUN_000965f4)' },
  { name: 'boarded-issue-cpu', start: 'l1_4290', passes: 0, pokes: issue5(19), call: { entry: '46a75', regs: '', fn: 'fn46a75', args: {} }, cover: ['boarded:cpuIssue'], what: 'the same through the computer player\'s copy of FUN_00046a75 (territory.js)' },
  { name: 'boarded-issue-cpu-134', start: 'l1_4290', passes: 0, pokes: [...issue5(19), [0x134e88, '01']], call: { entry: '46a75', regs: '', fn: 'fn46a75', args: {} }, cover: ['boarded:cpuIssue'], what: 'the computer player\'s copy with [0x134e88] = 1' },
  // a squad dying inside a selection list (FUN_00075f1c, 0x75e2c groupEmpty): the enemy soldier unit 1 (state 3, a blow at frame 3) kills the player's soldier unit 4 (alone in group 1,
  // 2 hit points) 12 pixels in front of it; the selection list 0 (0x18e804, 0xf4 bytes: the leader group, then the groups) holds group 1 and 2 (unit 7), 2 and 4 (the jeep unit 5) ...
  { name: 'list-death-next', start: 'l1_4290', passes: 3, pokes: [...listDeath, ...selList([1, 1, 2]), [0xf3ce1, '0500']], cover: ['listDeath'], what: 'group 1 dies while it is in the list {1, 2} and its unit 4 is the selection: the list dissolves, group 2 (one left, DH) has its leader selected (0x75f55), FUN_00069200, the list' },
  { name: 'list-death-nearest', start: 'l1_4290', passes: 3, pokes: [...listDeath, ...selList([1, 1, 2, 4]), [0xf3ce1, '0500']], cover: ['listDeath', 'listDeathNearest'], what: 'the same with the list {1, 2, 4}: the nearest leader by squared distance (the jeep, unit 5; 0x75f6a loop) is selected' },
  { name: 'list-death-unselected', start: 'l1_4290', passes: 3, pokes: [...listDeath, ...selList([1, 1, 2, 4])], cover: ['listDeath'], what: 'the same while another unit is the selection (none): the group leaves the list and the function ends (0x75f48)' },
  { name: 'join-walk-end', start: 'l13_4600', passes: 200, pokes: [[UNIT(8) + 0x5b, '01'], [UNIT(8) + 0x36, 'feff']], cover: ['joinWalkEnd'], what: 'level 13 soldier 8 (a member walking) heads for a gathering (+0x5b = 1, +0x36 = -2): its walk ends (0x7955b, FUN_000629ac: state 0x2a, +0x7d = FUN_0006f2ec with the step\'s CX)' },
  { name: 'danger-notice-expiry', start: 'l13_4600', passes: 20, pokes: [[0xd7968, '08'], [0x10cc4c, '00'], [0x115ea6, '01000000'], ...moveUnit(23, 0x47c, 0x5fc)], cover: ['dangerNoticeExpiry'], what: 'mood 8 (a team-1 unit, moved next to its fort) with its countdown at 1 and the attack notice not yet given: the notice and the expiry in one pass (0x45b3a, 0x45c97: AL = the notice\'s [0xd6a5c] + 0xa)' },
  { name: 'melee-hit', start: 'l1_4290', passes: 60, pokes: [[UNIT(4) + 0x35, '03'], [UNIT(4) + 0x3c, '00'], [UNIT(4) + 0x32, '02'], ...moveUnit(1, 0x174, 0x455), [UNIT(1) + 0x3a, '12']], cover: ['melee'], what: 'soldier 4 (team 0) in state 3 with an enemy soldier (unit 1, 0x12 hit points, moved 12 pixels in front of it): the blow (FUN_00060835 0x60835: the victim turns, loses hit points, crossing a 16 boundary its +0 / +7), then the hit goes on or ends' },
  { name: 'melee-kill', start: 'l1_4290', passes: 60, pokes: [[UNIT(4) + 0x35, '03'], [UNIT(4) + 0x3c, '00'], [UNIT(4) + 0x32, '02'], ...moveUnit(1, 0x174, 0x455), [UNIT(1) + 0x3a, '01']], cover: ['meleeKill'], what: 'the same with the enemy at 1 hit point: it dies (FUN_00060a52 with the attacker as EBP), the attacker stands (FUN_000775fd)' },
  // idle / animation unit states that no compared game reaches: group members (level 1 pass 4290: units 6, 8, 14, 18, 37, soldiers in state 1 of
  // idle groups) are put into the state with the fields its handler reads (frame +0x32, counters +0x3c / +0x7d, repeat count +0x7b, +0x7f, +0x36)
  { name: 'idle-states-a', start: 'l1_4290', passes: 160, pokes: [
    [UNIT(6) + 0x35, '1e'], [UNIT(6) + 0x32, '00'], [UNIT(6) + 0x7d, '03'], [UNIT(6) + 0x7b, '02'],
    [UNIT(8) + 0x35, '24'], [UNIT(8) + 0x32, '00'], [UNIT(8) + 0x7b, '02'],
    [UNIT(14) + 0x35, '27'], [UNIT(14) + 0x32, '00'], [UNIT(14) + 0x7d, '06'],
    [UNIT(18) + 0x35, '28'], [UNIT(18) + 0x32, '00'],
    [UNIT(37) + 0x35, '2c'], [UNIT(37) + 0x32, '00'], [UNIT(37) + 0x7f, 'ff'], [UNIT(37) + 0x7d, '00']], cover: [],
    what: 'group members in the idle animation states 0x1e (frames to 5 with the repeat count), 0x24 (frames to facing * 2.5 + 5, the group regroups), 0x27 (falling), 0x28 (frames to 6, then state 0x26), 0x2c with +0x7f = 0xff (FUN_000616fc, FUN_00062080, FUN_00062142, FUN_00062177, FUN_00062281)' },
  { name: 'idle-states-b', start: 'l1_4290', passes: 160, pokes: [
    [UNIT(6) + 0x35, '30'], [UNIT(6) + 0x32, '00'],
    [UNIT(8) + 0x35, '10'], [UNIT(8) + 0x32, '00'], [UNIT(8) + 0x3c, '01'],
    [UNIT(14) + 0x35, '06'], [UNIT(14) + 0x32, '02'], [UNIT(14) + 0x3c, '01'], [UNIT(14) + 0x36, '00'],
    [UNIT(18) + 0x35, '2c'], [UNIT(18) + 0x32, '01'], [UNIT(18) + 0x7f, '00'], [UNIT(18) + 0x7d, '03'],
    [UNIT(37) + 0x35, '12'], [UNIT(37) + 0x32, '00'], [UNIT(37) + 0x3c, '01']], cover: [],
    what: 'group members in the states 0x30 (two frames), 0x10 / 0x11 (four frames of four passes, two passes per frame for five rounds), 6 (the object [+0x36] taken at frame 3), 0x2c with the frame 1 wait, 0x12 (FUN_00062b0a, FUN_00063120, FUN_00063146, FUN_000630d8, FUN_00062281, FUN_000573ac)' },
  { name: 'idle-state-16', start: 'l1_4290', passes: 40, pokes: [[UNIT(5) + 0x35, '16'], [UNIT(5) + 0x6f, '89'], [UNIT(5) + 0x6e, '04']], cover: [], what: 'the jeep (unit 5) in state 0x16 parked (+0x6f bit 0) next to unit 4: it leaves the spot or stays (FUN_000608f0, FUN_000570f1)' },
  { name: 'idle-state-16-stay', start: 'l1_4290', passes: 40, pokes: [[UNIT(5) + 0x35, '16'], [UNIT(5) + 0x6f, '89'], [UNIT(5) + 0x6e, '04'], ...moveUnit(4, 0x170, 0x3d0)], cover: [], what: 'the same with a member of unit 4\'s group within 0x30 pixels of the jeep: it stays parked (FUN_00057150 CF)' },
  { name: 'idle-state-16-robot-stay', start: 'l1_4290', passes: 40, pokes: [[UNIT(5) + 0x35, '16'], [UNIT(5) + 0x6f, '89'], [UNIT(5) + 0x6e, '0a'], [UNIT(5) + 0x70, '09'], ...moveUnit(10, 0x170, 0x3d0)], cover: [], what: 'the jeep parked next to the vehicle unit 10 (+0x6e = 10, timer +0x70 = 9) which is within 0x30 pixels: it stays and the timer counts down (FUN_000570f1)' },
  { name: 'idle-state-16-robot-leave', start: 'l1_4290', passes: 40, pokes: [[UNIT(5) + 0x35, '16'], [UNIT(5) + 0x6f, '89'], [UNIT(5) + 0x6e, '0a'], [UNIT(5) + 0x70, '09']], cover: [], what: 'the same with the vehicle far away: the jeep leaves the spot (FUN_00057224)' },
  // the expiry of a particle by its life (0x6c20c -> 0x6c615) gets the previous iteration's AX / BX (src/game/subsys/particles.js pAx / pBx): slot 4 is a
  // pixel particle drawn near the screen's top left, slot 5 a fort debris piece (expiry 0x6b734) and slot 6 a barrel piece (0x6b87f) whose life ran out
  { name: 'particle-life-near', start: 'l1_4290', passes: 1, pokes: [[0xf3f60, '0000'], [0xf3f64, '0000'], particle(4, { x: 0x40, y: 0x20, life: 0x30, cb: 0x6c05a }), particle(5, { x: 0x100, y: 0x120, life: 0, cb: 0x6b734 }), particle(6, { x: 0x140, y: 0x120, life: 0, cb: 0x6b87f })], cover: ['particleLifeExpiry'], what: 'the view scrolled to the map corner: the particle before is drawn (AX = its CBW / drag / fade byte, BX = its screen y), so the life expiry of the fort debris piece finds the view near (the explosion sample, [0x107dc8]) and the barrel piece after it too (the callback keeps AX / BX)' },
  { name: 'particle-life-far', start: 'l1_4290', passes: 1, pokes: [particle(4, { x: 0x40, y: 0x20, life: 0x30, cb: 0x6c05a }), particle(5, { x: 0x100, y: 0x120, life: 0, cb: 0x6b734 }), particle(6, { x: 0x140, y: 0x120, life: 0, cb: 0x6b87f })], cover: ['particleLifeExpiry'], what: 'the same with the view where the game left it (208, 924): AX of the particle before is far outside the view, no sample' },
  // unit kind 0x24 (the worker, level 14 pass 5090: unit 10 of team 0, unit 26 of team 1) standing in a box record's stop cell (class 0x32 at (580, 1510), record 9 of
  // 0xff3d4) at the end of its trip (+0x83 = 0xff, +0x96 = 1): the record is taken (+0xf bit 3), so it leaves it (0x77f57 -> 0x77f85: FUN_00057379, the command 1 beside the box)
  { name: 'kind24-leave', start: 'l14_5090', passes: 60, pokes: [...moveUnit(10, 580, 1510), [UNIT(10) + 0x87, 'c0'], [UNIT(10) + 0x28, 'bed42f00'], [UNIT(10) + 0x83, 'ff'], [UNIT(10) + 0x96, '01'], [0xff4be + 0xf, '0f']], cover: ['kind24Leave'], what: 'a team-0 worker at the stop cell of a taken box record leaves it (FUN_00077f57: path 0x77f85, command 1 beside the record, EAX = [0xf3e13] for the terrain class lookup)' },
  { name: 'kind24-leave-object', start: 'l14_5090', passes: 60, pokes: [...moveUnit(10, 580, 1510), [UNIT(10) + 0x28, '6cfa3a00'], [UNIT(10) + 0x83, 'ff'], [UNIT(10) + 0x96, '01'], [0xfa910 + 36 + 1504 * 8, '3a']], cover: ['kind24Leave'], what: 'the same for an object record (a free record with +6 bit 3 and +0x1c = 0) at the stop class 0x3a (poked into the map cell): path 0x77ffc, the point 0x28 below the unit' },
  { name: 'kind24-stop-selected', start: 'l14_5090', passes: 60, pokes: [...moveUnit(10, 580, 1510), [UNIT(10) + 0x87, 'c0'], [UNIT(10) + 0x28, 'bed42f00'], [UNIT(10) + 0x83, 'ff'], [UNIT(10) + 0x96, '01'], [0xf3ce1, '0b00']], cover: ['kind24Stop', 'kind24Unlock'], what: 'the same worker selected ([0xf3ce1] = 11) reaching the stop cell of a free box record: no leaving, FUN_00077f20 releases the selection (0x77f47: FUN_00067945)' },
  { name: 'kind24-leave-cpu', start: 'l14_5090', passes: 60, pokes: [...moveUnit(26, 580, 1510), [UNIT(26) + 0x83, 'ff'], [UNIT(26) + 0x96, '01'], [0xff4be + 0xf, '0f']], cover: ['kind24Leave'], what: 'the same for the computer player\'s worker (unit 26, team 1, +0x6f bit 4): its CPU record\'s +0x11 = 0xff and the command 1 goes to the CPU queue (0x46bcd, FUN_000965f4: FUN_00096779, FUN_0009661f), EAX = 0x7f - [0x1f94b0]' },
  { name: 'particle-life-sprite', start: 'l7_3280', passes: 1, pokes: [[0xf3f60, '0000'], [0xf3f64, '0000'], particle(160, { x: 0x40, y: 0x20, life: 0x30, cb: 0x6c05a, tpl: PARTICLE_SPRITE }), particle(161, { x: 0x100, y: 0x120, life: 0, cb: 0x6b734, tpl: PARTICLE_SPRITE }), particle(162, { x: 0x140, y: 0x120, life: 0, cb: 0x6b87f, tpl: PARTICLE_SPRITE })], cover: ['particleLifeExpiry'], what: 'the same with a sprite particle (+0x18 bit 2, sprite 0xca3, the colour slot call and the sprite call) before the fort debris piece: BX after the draw calls decides the y test of FUN_00082d00' },
  { name: 'particle-life-out', start: 'l1_4290', passes: 1, pokes: [[0xf3f60, '0000'], [0xf3f64, '0000'], particle(4, { x: 0x2000, y: 0x20, life: 0x30, cb: 0x6c05a }), particle(5, { x: 0x100, y: 0x120, life: 0, cb: 0x6b734 }), particle(6, { x: 0x140, y: 0x120, life: 0, cb: 0x6b87f })], cover: ['particleLifeExpiry'], what: 'the near scenario with the particle before far to the right: it leaves through the out-of-range exit 0x6c649 with AX = its x sum, so the life expiry callbacks find the view far (no sample)' },
  { name: 'particle-life-sprite-slot1', start: 'l7_3280', passes: 1, pokes: [[0xf3f60, '0000'], [0xf3f64, '0000'], particle(160, { x: 0x40, y: 0x20, life: 0x30, cb: 0x6c05a, tpl: PARTICLE_SPRITE, set: { 0x1b: 1 } }), particle(161, { x: 0x100, y: 0x120, life: 0, cb: 0x6b734, tpl: PARTICLE_SPRITE })], cover: ['particleLifeExpiry'], what: 'the sprite scenario with colour slot 1 for the particle before' },
  { name: 'particle-life-sprite-blood', start: 'l7_3280', passes: 1, pokes: [[0xf3f60, '0000'], [0xf3f64, '0000'], particle(160, { x: 0x40, y: 0x20, life: 0x30, cb: 0x6c05a, tpl: PARTICLE_SPRITE, set: { 0x1c: 0x6f, 0x1d: 0x07 } }), particle(161, { x: 0x100, y: 0x120, life: 0, cb: 0x6b734, tpl: PARTICLE_SPRITE })], cover: ['particleLifeExpiry'], what: 'the sprite scenario with sprite 0x76f (blood) for the particle before' },
  // order 3 (FUN_0007b1e1, set by no ported click): the leader of squad 0 walks to the position of unit 5 / is told to go to its own position
  { name: 'order3-walk', start: 'l1_0', passes: 160, pokes: [[UNIT(0) + 0x5a, '03'], [UNIT(0) + 0x98, '20'], [UNIT(0) + 0x50, le16(5)], [UNIT(0) + 0x52, '0000'], [UNIT(0) + 0x54, '0000']], cover: ['order3:walk'], what: 'order 3 with another unit as the target: the leader starts walking to it (0x7b1e1, FUN_0007a04e), pending order, state 2' },
  { name: 'order3-there', start: 'l1_0', passes: 40, pokes: [[UNIT(0) + 0x5a, '03'], [UNIT(0) + 0x98, '20'], [UNIT(0) + 0x50, le16(0)], [UNIT(0) + 0x52, '0000'], [UNIT(0) + 0x54, '0000']], cover: ['order3:there'], what: 'order 3 with the unit itself as the target: nothing to walk (FUN_0007a04e CF), the order is complete (FUN_0007b3b5)' },
  // the order handlers that only POP EBX / RET (6, 7, 0xa, 0xe): the order stays, nothing else changes
  { name: 'order7-noop', start: 'l1_0', passes: 30, pokes: [[UNIT(0) + 0x5a, '07']], cover: [], what: 'order 7 (FUN_0007b3b2: POP EBX, RET): the step before it (clearing +0x98 / +0x62 bits, FUN_00063cbd, FUN_0007a659) runs, nothing after' },
  { name: 'orderE-noop', start: 'l1_0', passes: 30, pokes: [[UNIT(0) + 0x5a, '0e']], cover: [], what: 'order 0xe (FUN_0007ab5c: POP EBX, RET)' },
  // 0x794af: a member that sits in a vehicle slot (+0x31 bit 3) ends its walk with no path left (+0x14 = 0): FUN_000773d5 gives CF with
  // AX = BX = 0 (0x7750d), and FUN_0007a04e walks there; no register is leaked from FUN_0007a395
  { name: 'passenger-spot', start: 'l1_0', passes: 60, pokes: [[UNIT(1) + 0x35, '02'], [UNIT(1) + 0x31, '0c'], [UNIT(1) + 0x62, '80'], [UNIT(1) + 0x48, '0000'], [UNIT(1) + 0x14, '00000000']], cover: ['walk:passengerSpot'], what: 'a passenger ends its walk with an empty path (0x794af: FUN_000773d5 returns CF with AX = BX = 0, FUN_0007a04e walks to (0, 0))' },
  // type 0x26 (never drawn in the original: its composite sprite routine 0x7ce4d is a bare RET; the unit is out of view / the call is made at once):
  // the shell FUN_00058255 for the jeep (unit 5, level 1 pass 4290) made a type 0x26 with the target 0x2084 ("an object near the point") and
  // the ground target (440, 1060): the object search FUN_0007533e then the beam record FUN_0005968b (+0x21 = 0x42)
  { name: 'fire26-object', start: 'l1_4290', passes: 0,  pokes: [...vehAim(5, 0x177fcc, 440, 1060), [UNIT(5) + 0x30, '26'], [UNIT(5) + 0x28, '84200000'], [0x1b1cec, 'b4012004'], [0x1b1cf0, '7c402d00']], call: { entry: '58255', regs: 'ebp=s1631ec,edi=s177fcc', fn: 'fireShell', args: { ebp: 0x1631ec } }, cover: ['aimPoint26:target', 'turretPos26:ce4'], what: 'type 0x26 fires at a ground target (440, 1060) with an object near it: FUN_0007533e finds it at once, the beam record FUN_0005968b (+0x21 = 0x42)' },
  { name: 'fire26-offset', start: 'l1_4290', passes: 0,  pokes: [...vehAim(5, 0x177fcc, 440, 1060), [UNIT(5) + 0x30, '26'], [UNIT(5) + 0x28, '84200000'], [0x1b1cec, 'd4012004'], [0x1b1cf0, '7c402d00']], call: { entry: '58255', regs: 'ebp=s1631ec,edi=s177fcc', fn: 'fireShell', args: { ebp: 0x1631ec } }, cover: ['aimPoint26:search', 'turretPos26:ce4'], what: 'the object 32 pixels beside the target: the random offset, then the ordered offsets (FUN_00060098 range test)' },
  { name: 'fire26-none', start: 'l1_4290', passes: 0,  pokes: [...vehAim(5, 0x177fcc, 440, 1060), [UNIT(5) + 0x30, '26'], [UNIT(5) + 0x28, '84200000']], call: { entry: '58255', regs: 'ebp=s1631ec,edi=s177fcc', fn: 'fireShell', args: { ebp: 0x1631ec } }, cover: ['aimPoint26:none', 'turretPos26:cc0'], what: 'no object near the target: the order is over (0x74cc0, [0x13ad0e] = 2, FUN_0007533e CLC)' },
  { name: 'fire26-building', start: 'l1_4290', passes: 0,  pokes: [...vehAim(5, 0x177fcc, 440, 1060), [UNIT(5) + 0x30, '26'], [UNIT(5) + 0x28, 'c8a13700'], [0x17c0d8 + 3 * 0x50, 'a8010c04'], [0x17c0d8 + 3 * 0x50 + 0x1c, 'c800']], call: { entry: '58255', regs: 'ebp=s1631ec,edi=s177fcc', fn: 'fireShell', args: { ebp: 0x1631ec } }, cover: ['turretPos26:ce4'], what: 'type 0x26 with a damaged building as its target (+0x28 = the record): the shot goes to it (0x74b76)' },
  // the pointer decision and the click of a selected type 0x26 unit (hud.js 0x19659, orders.js click26): own building (fort, unit 5's team) damaged / not, an object near, plain ground
  { name: 'ptr26-damaged', start: 'l1_4290', passes: 0, pokes: [...sel26(112, 136, 600, 800), ...bld3hurt], call: { entry: '192e2', regs: '', fn: 'pointer', args: {} }, cover: ['ptr26:damaged'], what: 'type 0x26 selected, the pointer over an own damaged building (the power station made the player\'s): the cursor 4 (sprite 0x2c, 0x19e3c)' },
  { name: 'ptr26-undamaged', start: 'l1_4290', passes: 0, pokes: [...sel26(112, 136, 600, 800), ...bld3own], call: { entry: '192e2', regs: '', fn: 'pointer', args: {} }, cover: ['ptr26:undamaged'], what: 'the same building undamaged: the "no" pointer' },
  { name: 'ptr26-object', start: 'l1_4290', passes: 0, pokes: [...sel26(104, 74), ...obj28(400, 1000)], call: { entry: '192e2', regs: '', fn: 'pointer', args: {} }, cover: ['ptr26:object'], what: 'an object of the near types under the pointer: the cursor 4 (FUN_000754da with the probe size 4)' },
  { name: 'ptr26-ground', start: 'l1_4290', passes: 0, pokes: sel26(40, 50), call: { entry: '192e2', regs: '', fn: 'pointer', args: {} }, cover: ['ptr26:ground'], what: 'plain ground: the move pointer (0x19d9f)' },
  { name: 'click26-building', start: 'l1_4290', passes: 0, pokes: [...sel26(112, 136, 600, 800), ...bld3hurt, [0xf3d5d, '0400'], [0xf3db7, '2c00']], call: { entry: '67d9a', regs: 'ebp=s1631ec', fn: 'click', args: {} }, cover: ['click26:building'], what: 'the click with the cursor 4 on an own damaged building: the building becomes the target (+0x28), the attack on its door point (FUN_000726b1, [0xfe967] = 1)' },
  { name: 'click26-object', start: 'l1_4290', passes: 0, pokes: [...sel26(104, 74), ...obj28(400, 1000), [0xf3d5d, '0400'], [0xf3db7, '2c00']], call: { entry: '67d9a', regs: 'ebp=s1631ec', fn: 'click', args: {} }, cover: ['click26:object'], what: 'the click on an object near the point: the target 0x2084, the attack on the point' },
  { name: 'click26-ground', start: 'l1_4290', passes: 0, pokes: [...sel26(40, 50), [0xf3d5d, '0000'], [0xf3db7, '0300']], call: { entry: '67d9a', regs: 'ebp=s1631ec', fn: 'click', args: {} }, cover: ['click26:ground'], what: 'the click on plain ground: the move order (0x6827b)' },
  { name: 'l13-fire47', start: 'l13_4600', passes: 1430, pokes: [], cover: ['state47'], what: 'level 13 from pass 4600 to the level end: the kind 0x10 soldiers fire in state 0x47 (FUN_0007455d; the weapon range of a soldier without a stat record reads linear 4)' },
  { name: 'l12-flame41', start: 'l12_4999', passes: 976, pokes: [], cover: ['state41', 'damageBlastFlag'], what: 'level 12 from pass 4999 to the level end: the kind 0xf soldiers burn in state 0x41 (FUN_00074645) and the blast flag damage of FUN_00085344 (0x8536d)' },
  { name: 'l14-unit24dies', start: 'l14_5090', passes: 1400, pokes: [], cover: ['unit24dies', 'state47'], what: 'level 14 from pass 5090: a type 0x24 unit dies (FUN_00060a52, 0x60a9d: the object it works on is released)' },
  { name: 'l15-unit24dies', start: 'l15_3598', passes: 3000, pokes: [], cover: ['unit24dies'], what: 'level 15 from pass 3598 for 3000 passes: type 0x24 units die (0x60a9d)' },
  { name: 'l11-takeover', start: 'l11_3414', passes: 953, pokes: [], cover: ['takeover:go', 'enterReserved:go', 'stateInside:board', 'state38'], what: 'level 11 from pass 3414 to the level end: a squad takes over the type-0x1435 object (FUN_00079145 0x791a0, FUN_000792ed), its members walk in (0x794d0, FUN_000796df, states 0x3d / 0x3e: FUN_00063b70), the vehicle of type 0x20 in state 0x38 (FUN_0001f590)' },
  { name: 'l17-takeover', start: 'l17_3922', passes: 3000, pokes: [], cover: ['takeover:go', 'enterReserved:go', 'stateInside:board', 'state38', 'state47'], what: 'level 17 from pass 3922 for 3000 passes: three takeovers, vehicles of type 0x20, state 0x47' },
  { name: 'tank-crew', start: 'l17_3922', passes: 600, pokes: [], at: [[400, moveUnit(7, 751, 1647)]], cover: ['state38', 'crewFire'], what: 'level 17 from pass 3922: the type-0x20 vehicle 28 (a taken-over object, state 0x38) with its crew in the ports (FUN_0001f5c1) shoots at a soldier of the other team moved next to it at pass 400' },
  // the original function called with registers on the base (tools/dev/mkpoke.mjs: --entry FUNC --regs .. --retaddr 60000), then `passes` passes; `args` are the port's arguments of the same call
  { name: 'blast-vehicle', start: 'l1_4290', passes: 80, pokes: [[0x177fcc + 8, '0100']], call: { entry: '85003', regs: 'eax=15e,ebx=3d4,edx=30,ebp=s1c0000', fn: 'blast', args: { ax: 350, bx: 980, dl: 0x30, ebp: 0x1c0000 } }, cover: ['vehicleBlast'], what: 'a blast of strength 0x30 next to the jeep (unit 5, 1 hit point left, poked): FUN_00085003, the vehicle destroyed by a blast (0x850e9, FUN_00085115), its wreck and burning pieces' },
  { name: 'blast-soldier', start: 'l1_4290', passes: 80, pokes: [[UNIT(0) + 0x3a, '01']], call: { entry: '85003', regs: 'eax=15e,ebx=3c0,edx=30,ebp=s1c0000', fn: 'blast', args: { ax: 350, bx: 960, dl: 0x30, ebp: 0x1c0000 } }, cover: ['soldierKilledByBlast'], what: 'a blast of strength 0x30 next to soldier 0 (1 hit point left, poked): the soldier killed by an explosion (FUN_0008479d, body parts)' },
  { name: 'building-damage-t8', start: 'l1_0', passes: 400, at: [[1, [[0x17c0d8 + 3 * 0x50 + 0x45, 'b80b0000']]]], pokes: [[0x17c0d8 + 3 * 0x50 + 0x1c, 'c800']], call: { entry: '3f7cb', regs: 'eax=2bc,ebx=395,edx=ff,ebp=s1c0000', fn: 'buildingDamage', args: { ax: 700, bx: 917, dl: 0xff, ebp: 0x1c0000 } }, cover: ['buildingDestroyed:8', 'rebuildStart'], what: 'level 1 power station (building 3, type 8) with 200 of 1500 hit points (poked) takes 255: destroyed (FUN_0003f7cb, FUN_0003ea87); its rebuild counter +0x45 = 3000 (poked at pass 1) runs out: the rebuild (0x3f1bd, FUN_0003f715)' },
  { name: 'building-damage-t4', start: 'l1_0', passes: 400, pokes: [[0x17c0d8 + 0 * 0x50 + 0x1c, 'c800']], call: { entry: '3f7cb', regs: 'eax=7b,ebx=395,edx=ff,ebp=s1c0000', fn: 'buildingDamage', args: { ax: 123, bx: 917, dl: 0xff, ebp: 0x1c0000 } }, cover: ['buildingDestroyed:4'], what: 'level 1 factory (building 0, type 4) with 200 of 2000 hit points takes 255' },
  { name: 'building-damage-t5', start: 'l1_0', passes: 200, pokes: [[0x17c0d8 + 0 * 0x50 + 4, '05'], [0x17c0d8 + 0 * 0x50 + 0x1c, 'c800']], call: { entry: '3f7cb', regs: 'eax=7b,ebx=395,edx=ff,ebp=s1c0000', fn: 'buildingDamage', args: { ax: 123, bx: 917, dl: 0xff, ebp: 0x1c0000 } }, cover: ['buildingDestroyed:5'], what: 'level 1 building 0 with its type poked to 5 and 200 hit points takes 255: destroyed (FUN_0003f7cb, FUN_0003ea87: the RET of the table 0x402d1 (0x3fd4e))' },
  { name: 'building-damage-t6', start: 'l1_0', passes: 200, pokes: [[0x17c0d8 + 0 * 0x50 + 4, '06'], [0x17c0d8 + 0 * 0x50 + 0x1c, 'c800']], call: { entry: '3f7cb', regs: 'eax=7b,ebx=395,edx=ff,ebp=s1c0000', fn: 'buildingDamage', args: { ax: 123, bx: 917, dl: 0xff, ebp: 0x1c0000 } }, cover: ['buildingDestroyed:6'], what: 'level 1 building 0 with its type poked to 6 and 200 hit points takes 255: destroyed (FUN_0003f7cb, FUN_0003ea87: the RET of the table 0x402d1 (0x3fd4e))' },
  { name: 'building-damage-t7', start: 'l1_0', passes: 200, pokes: [[0x17c0d8 + 0 * 0x50 + 4, '07'], [0x17c0d8 + 0 * 0x50 + 0x1c, 'c800']], call: { entry: '3f7cb', regs: 'eax=7b,ebx=395,edx=ff,ebp=s1c0000', fn: 'buildingDamage', args: { ax: 123, bx: 917, dl: 0xff, ebp: 0x1c0000 } }, cover: ['buildingDestroyed:7'], what: 'level 1 building 0 with its type poked to 7 and 200 hit points takes 255: destroyed (FUN_0003f7cb, FUN_0003ea87: the type-7 routine FUN_000400a6)' },
  // level 9's bridges (box records 0xff3d4: 0 and 3, 4 vertical, 1 and 2 horizontal; hit points 600): a blast of strength 100 on a bridge cell (the cell at (X, Y) is hit by a blast at (X - 0xc, Y - 0x20))
  { name: 'bridge-half', start: 'l9_4340', passes: 60, pokes: [[0xff3d4 + 1 * 0x1a + 8, '9001']], call: { entry: '85003', regs: 'eax=f4,ebx=310,edx=64,ebp=s1c0000', fn: 'blast', args: { ax: 244, bx: 784, dl: 0x64, ebp: 0x1c0000 } }, cover: ['bridge:half'], what: 'a horizontal bridge (record 1) with 400 of 600 hit points takes 100: down to half, the debris along it (FUN_0002aa42 0x2ab51, FUN_0002ab8e / FUN_0002abfd with only the middle ones)' },
  { name: 'bridge-destroyed', start: 'l9_4340', passes: 200, pokes: [[0xff3d4 + 1 * 0x1a + 8, '6400']], call: { entry: '85003', regs: 'eax=f4,ebx=310,edx=64,ebp=s1c0000', fn: 'blast', args: { ax: 244, bx: 784, dl: 0x64, ebp: 0x1c0000 } }, cover: ['bridge:destroyed'], what: 'the same bridge with 100 hit points takes 100: destroyed (the speech, the debris, units and objects on it, the cells under it turn to water, the route region is cut, FUN_000638dc, FUN_0004943b, FUN_0002ad2a, FUN_0002b0d5)' },
  { name: 'bridge-destroyed-v', start: 'l9_4340', passes: 200, pokes: [[0xff3d4 + 0 * 0x1a + 8, '6400']], call: { entry: '85003', regs: 'eax=2f6,ebx=1b6,edx=64,ebp=s1c0000', fn: 'blast', args: { ax: 758, bx: 438, dl: 0x64, ebp: 0x1c0000 } }, cover: ['bridge:destroyed'], what: 'a vertical bridge (record 0) destroyed' },
  { name: 'random-remark-a', start: 'l1_0', passes: 40, pokes: [[0xf3cdf, '3412']], call: { entry: '42fbc', regs: '', fn: 'remarkEvent', args: {} }, cover: ['remarkEvent'], what: 'the random event FUN_00042fbc called (not by its 1 / 60 roll, which needs [0x1c5424] = 0): a territory cell, the request words 0x1d6271..' },
  { name: 'random-remark-b', start: 'l1_0', passes: 40, pokes: [[0xf3cdf, '7856']], call: { entry: '42fbc', regs: '', fn: 'remarkEvent', args: {} }, cover: [], what: 'the same with another random word' },
  { name: 'tank-burst', start: 'l17_3922', passes: 520, pokes: [], at: [[400, [[UNIT(28) + 0x67, '24'], [UNIT(28) + 0x50, le16(0x2ef)], [UNIT(28) + 0x52, le16(0x678)]]]], cover: ['state38', 'tankBurst'], what: 'level 17 from pass 3922: the type-0x20 vehicle 28 (taken over, state 0x38, crew in the ports) gets +0x67 bit 5 and an order point +0x50 / +0x52 on the ground at pass 400: its crew fires the burst at the ground (0x5763c, 0x57713, FUN_0001f6b8: the facing count, every member once at a random point of 16 x 16 around the target)' },
  { name: 'tank-dies', start: 'l17_3922', passes: 600, pokes: [], at: [[400, [...moveUnit(7, 751, 1647), ...vehAim(28, 0x178470, 751, 1647)]]], cover: ['state38', 'crewCorpses'], what: 'the same vehicle ordered at a blocked ground point beside it dies at pass 417 (the gun port fight): its crew becomes corpses (FUN_00060a52 -> FUN_00060c14, FUN_000611fc)' },
  // late parts of levels up to their level end (the oracle fixtures of the economy / play tests end earlier: levels.md "Play", "Economy")
  { name: 'l6-late', start: 'l6_5159', passes: 1010, pokes: [], cover: [], what: 'level 6 from pass 5159 to its level end (6176)' },
  { name: 'l8-late', start: 'l8_3947', passes: 1650, pokes: [], cover: [], what: 'level 8 from pass 3947 to its level end (5601)' },
  { name: 'l3-late', start: 'l3_2983', passes: 3530, pokes: [], cover: [], what: 'level 3 from pass 2983 to its level end (6521)' },
  { name: 'l19-late', start: 'l19_2377', passes: 3920, pokes: [], cover: [], what: 'level 19 from pass 2377 to its level end (6307)' },
  { name: 'l10-late', start: 'l10_4400', passes: 2690, pokes: [], cover: [], what: 'level 10 from pass 4400 to its level end (7100): state 0x43' },
  { name: 'l20-late', start: 'l20_2202', passes: 3060, pokes: [], cover: [], what: 'level 20 from pass 2202 to its level end (5269): the route planner failure 0x4bac1, the landing of fort debris near the view' },
  { name: 'l9-late', start: 'l9_4340', passes: 2006, pokes: [], cover: [], what: 'level 9 from pass 4340 (its former stop: the explosion on a bridge) to its level end (6347)' },
  { name: 'l2-late', start: 'l2_4258', passes: 570, pokes: [], cover: [], what: 'level 2 from pass 4258 to its level end (4833)' },
  { name: 'l5-late', start: 'l5_2515', passes: 1680, pokes: [], cover: [], what: 'level 5 from pass 2515 to its level end (4201)' },
  { name: 'l16-late', start: 'l16_2841', passes: 2940, pokes: [], cover: [], what: 'level 16 from pass 2841 to 5781: the idle look-around state 0x1f turns to an enemy (FUN_00062935 takes AL left by the water test: the terrain byte, pass 2394)' },
  { name: 'l18-late', start: 'l18_4683', passes: 2500, pokes: [], cover: [], what: 'level 18 from pass 4683 for 2500 passes: missile trail angle 0xff - [EBP + 0x18] with EBP past the bullet table (pass 4693)' },
  { name: 'l18-trails', start: 'l18_4683', passes: 11, pokes: [], cover: [], what: 'level 18 from pass 4683 for 11 passes: the missile trails of the first rotated sprites (angle 0xff - [0x18134c], pass 4693), spans table of the rotozoom compared at the loop head after it' },
  { name: 'l7-late-ail', start: 'l7p_3280', passes: 2080, ail: true, pokes: [], cover: [], what: 'level 7 from pass 3280 (the port\'s loop head) to its level end (5364), the oracle replaying the port\'s sample handle answers (--ail-returns): channel table, pan and speech bytes equal' },
  { name: 'l4-late', start: 'l4_2690', passes: 3050, pokes: [], cover: [], what: 'level 4 from pass 2690 to its level end (5749)' },
  ...BEAM_SCENARIOS,
];

// Scenarios in which the ORIGINAL crashes (a CPU exception, or its own fatal error JMP to FUN_00064a94): the oracle runs with --exc (tools/oracle/emu_m2.py: the exception is delivered
// to the handlers the game installs at 0x651fa) up to the fatal error screen's key wait 0x64ad8; the fixture NAME.crash.json holds the registers at the fault, the error code byte,
// the register dump the handler stores (0x671a0..) and the 80 x 50 text screen. Run by tests/unit/crash.test.js (not by poke.test.js: there is no loop head to compare).
// the words the crash handlers use that the port's boot does not write [obs: the DOSBox dump local/captures/l1s_runA/tick0.mem]: the stack pointer / SS the handlers switch to (0x65930 =
// the main entry ESP 0x4015cc, 0x65934 = 0x168), DS (0x6564c) and the last-EIP word 0x6592c (CODE(0x64866): the exception handler set last, the value FUN_00065254 stores at the start)
export const CRASH_ENV = [[0x65930, 'cc154000'], [0x65934, '6801'], [0x6564c, '6801'], [0x6592c, '66382700']];
export const CRASH_SCENARIOS = [
  { name: 'crash-gun5-b', start: 'l1_4290', passes: 5, crash: true, pokes: [...CRASH_ENV, [UNIT(19) + 0x5a, '05'], [UNIT(19) + 0x50, '1fef'], [UNIT(19) + 0x52, le16(4 * 0xb8)]], what: 'the same for the enemy gun (unit 19) with a unit target' },
  { name: 'crash-order8', start: 'l1_4290', passes: 5, crash: true, pokes: [...CRASH_ENV, [UNIT(4) + 0x5a, '08']], what: 'unit order 8 (0x7ab58: a bare RET, no POP EBX): the return goes to the pushed state byte' },
  { name: 'crash-order9', start: 'l1_4290', passes: 5, crash: true, pokes: [...CRASH_ENV, [UNIT(4) + 0x5a, '09']], what: 'unit order 9 (0x7ab59)' },
  { name: 'crash-orderb', start: 'l1_4290', passes: 5, crash: true, pokes: [...CRASH_ENV, [UNIT(4) + 0x5a, '0b']], what: 'unit order 0xb (0x7a6cb)' },
  { name: 'crash-draw26', start: 'l1_4290', passes: 3, crash: true, pokes: [...CRASH_ENV, [UNIT(5) + 0x30, '26']], what: 'a type 0x26 unit with +0x79 = 1 in view is drawn: the composite routine 0x7ce4d is a bare RET (returns to the saved loop counter ECX)' },
  { name: 'crash-gund', start: 'l1_4290', passes: 5, crash: true, pokes: [...CRASH_ENV, [UNIT(9) + 0x5a, '0d']], what: 'order 0xd of a gun standing on class-0x10 ground (the fort floor): FUN_0007ad8a creates no object record, [0x139390] stays 0 and XOR EAX,EAX / DIV AL (0x7b714) divides by zero (#DE)' },
  { name: 'crash-bld3', start: 'l1_0', passes: 0, crash: true, wildAt: 0xffffffff, pokes: [...CRASH_ENV, [0x17c0d8 + 0 * 0x50 + 4, '03'], [0x17c0d8 + 0 * 0x50 + 0x1c, 'c800']], call: { entry: '3f7cb', regs: 'eax=7b,ebx=395,edx=ff,ebp=s1c0000', fn: 'buildingDamage', args: { ax: 123, bx: 917, dl: 0xff, ebp: 0x1c0000 } }, what: 'a building of type 3 is destroyed: FUN_0003ea87 calls the table 0x402d1 entry 3 = 0xffffffff (CALL to a wild address)' },
  // #DE at DIV sites [oracle: the original function called with the registers, tools/dev/mkpoke.mjs stage 1]
  { name: 'crash-div-rand', start: 'l1_4290', passes: 0, crash: true, pokes: [...CRASH_ENV], call: { entry: '6f2f1', regs: 'eax=1234,ebx=0,ecx=ffff', fn: 'rangeMap', args: { eax: 0x1234, bx: 0, cx: 0xffff } }, what: 'FUN_0006f2f1 with the full 16-bit range: cx - bx + 1 wraps to 0 and DIV CX (0x6f313) divides by zero' },
  { name: 'crash-div-clock', start: 'l1_4290', passes: 0, crash: true, pokes: [...CRASH_ENV, [0x17c0d8 + 0x22, 'f0ffffff']], call: { entry: '42188', regs: 'ebp=s17c0d8', fn: 'secondsLeft', args: { ebp: 0x17c0d8 } }, what: 'FUN_00042188 with a negative production counter (+0x22 = -16): CDQ makes DIV EBX (0x4219d) overflow' },
  { name: 'crash-div-bar', start: 'l1_4290', passes: 0, crash: true, pokes: [...CRASH_ENV], call: { entry: '2f9a1', regs: 'ebx=5,ecx=3,edx=0', fn: 'selectionBar', args: { ebx: 5, ecx: 3, edx: 0 } }, what: 'FUN_0002f9a1 (the selection bar) with the maximum 0: DIV ESI by zero (0x2fcae in SVGA)' },
  { name: 'crash-gun5', start: 'l1_4290', passes: 5, crash: true, pokes: [...CRASH_ENV, [UNIT(9) + 0x5a, '05'], [UNIT(9) + 0x50, '1fef'], [UNIT(9) + 0x52, le16(12 * 0xb8)]], what: 'a gun with order 5 (FUN_0007ae1d, +0x79 = 2: JMP 0x646f2, "Gunner trying to wander off !")' },
];
