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

// a move order onto a blocked cell of the fort wall ((464, 1100) for the soldiers): FUN_00073008 -> 0x73113, the order cursor written
// through a partial EBP (the unit pointer's high word + the 16-bit offset), no order; then onto an object that is not a hulk (the type-10
// record 9 at (480, 880): FUN_000291d1 finds it, the type is not 0x1f, so the order goes on through 0x730cf as to the plain ground)
// (the pointer shows "no" over a blocked cell and a click then does nothing, so the pointer jumps and presses in the same pass: the click handler
// still sees the pointer shape of the previous pass)
const jumpClick = (sc, p, mx, my) => sc.dyn(p, (s) => {
  const sub = new Scenario();
  sub.b = sc.b;
  sub.move(p, mx - s.g.w(0xf3f60), my - s.g.w(0xf3f64)).down(p).up(p + 1);
  return sub.ev;
});
export const blockedcell = jumpClick(jumpClick(new Scenario().clickUnit(60, 0), 100, 464, 1100), 160, 484, 884);
// the blocked-target stop of FUN_00073008 (0x73113) as it is reached: the type-10 object 9 (pointer class 2: the cursor 2, the click makes the order
// with [0x11567c] = 1 and the marker search finds none, and the ground class under it is plain for the pointer table 0x1071d1) moved onto the
// map's top-left corner (class 0x13, blocked in the soldiers' terrain table), the squad leader next to it (a synthetic state)
export const blockedobj = new Scenario().withPatch((g) => {
  const o = 0x1b188c + 0x1fe000 + 9 * 0x28;
  g.m.w16(o, 0);
  g.m.w16(o + 2, 0);
  const u = 0x162e54 + 0x1fe000;
  g.m.w16(u + 0x2c, 48);
  g.m.w16(u + 0x2e, 48);
  g.m.w8(u + 0x38, 0);
  g.setw(0xf3f60, 0);
  g.setw(0xf3f64, 0);
  g.setw(0xf3ce3, 0xffff);
}).clickUnit(60, 0).clickMap(100, 8, 8).clickMap(160, 40, 120);
// the same objects with a squad selected whose order is the object's own position (the boarding case of the hulks is in the long scenarios)
export const objmove = new Scenario().clickUnit(60, 0).clickMap(100, 484, 884);
