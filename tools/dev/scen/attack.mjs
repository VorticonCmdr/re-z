// Attack scenarios on level 1 (the squads walk to the enemy first: ~600 passes). pi/cmp.sh NAME PASSES attack
// Radar click -> view target: view_x = 16 * (x - 570) - 96, view_y = 16 * (y - 320) + 244 [obs: radar_probe].
import { Scenario } from '../../../tests/unit/scen.js';

// select unit 0's squad, scroll to the enemy with a radar click, order a move next to the enemy squad of
// unit 16 (the combat2400 recording's actions); later a radar click puts our squad and the enemy in
// view, select our squad and click the enemy squad: attack order (command 5)
export const attack1 = new Scenario().clickUnit(60, 6).click(63, 587, 314)
  .click(100, 264, 212)
  .click(840, 585, 328)
  .clickUnit(920, 6)
  .clickUnit(945, 16);

// the enemy squad of unit 16 stands 90 px north of our squad of unit 0 (patched level start, port and oracle)
const near = (g) => {
  const m = g.m;
  [[16, 690, 1040], [17, 694, 1040], [18, 698, 1040]].forEach(([u, x, y]) => {
    const e = 0x162e54 + 0x1fe000 + u * 0xb8;
    m.w16(e + 0x2c, x);
    m.w16(e + 0x2e, y);
  });
};
// attack the nearby enemy squad: select unit 0, click the enemy
export const attack2 = new Scenario().withPatch(near).clickUnit(60, 6).clickUnit(90, 16);

// two squads (units 3 and 6) in one selection list while squad 6 fights the enemy squad of unit 16; squad 6 may
// die: its group leaves the list (FUN_00075f1c)
const near2 = (g) => {
  const m = g.m;
  [[16, 650, 1100], [17, 654, 1100], [18, 658, 1100]].forEach(([u, x, y]) => {
    const e = 0x162e54 + 0x1fe000 + u * 0xb8;
    m.w16(e + 0x2c, x);
    m.w16(e + 0x2e, y);
  });
};
export const listdeath = new Scenario().withPatch(near2).clickUnit(60, 3).clickUnit(100, 6, { hold: ['shift'] });
