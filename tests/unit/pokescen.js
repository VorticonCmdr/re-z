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
const le16 = (v) => [v & 0xff, v >> 8].map((b) => b.toString(16).padStart(2, '0')).join('');
// the attack-ground order of a gun (order 2, FUN_0007b2a3 / FUN_0007b361 run by the order step): the target in the order words +0x50 / +0x52
const gunAim = (unit, x, y) => [[UNIT(unit) + 0x50, le16(x)], [UNIT(unit) + 0x52, le16(y)], [UNIT(unit) + 0x5a, '02']];
// the state that order 2 leaves a vehicle in (the vehicle order itself is gated): stat record +0xe / +0x10 = the target, +0x14 = 5,
// unit +0x31 bit 4, +0x5f = 3
const vehAim = (unit, stat, x, y) => [[UNIT(unit) + 0x31, '14'], [stat + 0xe, le16(x)], [stat + 0x10, le16(y)], [stat + 0x14, '05'], [UNIT(unit) + 0x5f, '03']];
// the same state with a unit or group target word (0xef1f + the unit's record offset, 0xfb2e + the group's)
const targetWord = (unit, stat, word, off) => [[UNIT(unit) + 0x31, '14'], [stat + 0xe, le16(word)], [stat + 0x10, le16(off)], [stat + 0x14, '05'], [UNIT(unit) + 0x5f, '03']];
// a type 0x26 unit selected (the jeep, unit 5 of level 1 pass 4290: a synthetic state; its drawing would crash the original, so the scenarios call the pointer
// decision FUN_000192e2 / the left click FUN_00067d9a once, without passes): the view at (vx, vy) = (300, 930), the pointer at a screen point
const sel26 = (px, py, vx = 300, vy = 930) => [[UNIT(5) + 0x30, '26'], [0xf3ce1, '0600'], [0xf3f60, le16(vx) + '0000'], [0xf3f64, le16(vy) + '0000'], [0xf3cdb, le16(px)], [0xf3cdd, le16(py)], [0xfe97b, '00']];
// the object record 28 made a "near" type (0xd607c) and put at the map point
const obj28 = (x, y) => [[0x1b1cec, le16(x) + le16(y)], [0x1b1cf0, '7c402d00']];
// level 1 pass 4290: building 3 (the power station, type 8, box (688..752, 912..960)) owned by the player's team (its record pointer +0x1e = building 7's) and damaged / not
const bld3own = [[0x17c0d8 + 3 * 0x50 + 0x1e, '5abf3700']];
const bld3hurt = [...bld3own, [0x17c0d8 + 3 * 0x50 + 0x1c, 'e803']];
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
  // level 9's bridges (box records 0xff3d4: 0 and 3, 4 vertical, 1 and 2 horizontal; hit points 600): a blast of strength 100 on a bridge cell (the cell at (X, Y) is hit by a blast at (X - 0xc, Y - 0x20))
  { name: 'bridge-half', start: 'l9_4340', passes: 60, pokes: [[0xff3d4 + 1 * 0x1a + 8, '9001']], call: { entry: '85003', regs: 'eax=f4,ebx=310,edx=64,ebp=s1c0000', fn: 'blast', args: { ax: 244, bx: 784, dl: 0x64, ebp: 0x1c0000 } }, cover: ['bridge:half'], what: 'a horizontal bridge (record 1) with 400 of 600 hit points takes 100: down to half, the debris along it (FUN_0002aa42 0x2ab51, FUN_0002ab8e / FUN_0002abfd with only the middle ones)' },
  { name: 'bridge-destroyed', start: 'l9_4340', passes: 200, pokes: [[0xff3d4 + 1 * 0x1a + 8, '6400']], call: { entry: '85003', regs: 'eax=f4,ebx=310,edx=64,ebp=s1c0000', fn: 'blast', args: { ax: 244, bx: 784, dl: 0x64, ebp: 0x1c0000 } }, cover: ['bridge:destroyed'], what: 'the same bridge with 100 hit points takes 100: destroyed (the speech, the debris, units and objects on it, the cells under it turn to water, the route region is cut, FUN_000638dc, FUN_0004943b, FUN_0002ad2a, FUN_0002b0d5)' },
  { name: 'bridge-destroyed-v', start: 'l9_4340', passes: 200, pokes: [[0xff3d4 + 0 * 0x1a + 8, '6400']], call: { entry: '85003', regs: 'eax=2f6,ebx=1b6,edx=64,ebp=s1c0000', fn: 'blast', args: { ax: 758, bx: 438, dl: 0x64, ebp: 0x1c0000 } }, cover: ['bridge:destroyed'], what: 'a vertical bridge (record 0) destroyed' },
  { name: 'random-remark-a', start: 'l1_0', passes: 40, pokes: [[0xf3cdf, '3412']], call: { entry: '42fbc', regs: '', fn: 'remarkEvent', args: {} }, cover: ['remarkEvent'], what: 'the random event FUN_00042fbc called (not by its 1 / 60 roll, which needs [0x1c5424] = 0): a territory cell, the request words 0x1d6271..' },
  { name: 'random-remark-b', start: 'l1_0', passes: 40, pokes: [[0xf3cdf, '7856']], call: { entry: '42fbc', regs: '', fn: 'remarkEvent', args: {} }, cover: [], what: 'the same with another random word' },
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
  { name: 'l4-late', start: 'l4_2690', passes: 3050, pokes: [], cover: [], what: 'level 4 from pass 2690 to its level end (5749)' },
];
