// moveOrder paths: a blocked target (FUN_00073008 -> 0x73113: the order cursor written through a partial EBP), a fort entrance, a building
import { Scenario } from '../../../tests/unit/scen.js';
export const blocked = new Scenario().clickUnit(60, 0).click(90, 180, 230);

// a move order onto a map point where FUN_000291d1 examines no object record (all records lie right of or below it): 0xf4134 = the caller's EDI
// (view scrolled to the map's top-left by a radar click: view = 16 * (x - 570) - 96, 16 * (y - 320) + 244 with the box clamp)
const C = [640, 400];
const drag = (sc, p0, n) => { // right-drag the view to the map's top-left: n moves of (-60, -40) px from the warp centre
  sc.raw(p0, 1, 0, 1200, 800).raw(p0 + 1, 8, 2, 1200, 800);
  for (let i = 0; i < n; i++) sc.raw(p0 + 4 + 3 * i, 1, 2, C[0] - 240, C[1] - 160);
  return sc.raw(p0 + 4 + 3 * n, 0x10, 0, C[0], C[1]);
};
export const norecord = drag(new Scenario().clickUnit(60, 0), 100, 30).click(260, 50, 150);
