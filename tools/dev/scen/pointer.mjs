// Pointer decision tree scenarios (level 1): a squad with grenades (+0x95 patched) selected, the cursor swept over the view
import { Scenario } from '../../../tests/unit/scen.js';
const grenades = (g) => {
  [0, 1, 2].forEach((u) => g.m.w8(0x162e54 + 0x1fe000 + u * 0xb8 + 0x95, 3));
};
const GRID = [];
for (let y = 20; y < 330; y += 40) for (let x = 20; x < 520; x += 50) GRID.push([x, y]);
export const grenadeptr = new Scenario().withPatch(grenades).clickUnit(60, 0).sweep(80, GRID, 2);
export const plainptr = new Scenario().clickUnit(60, 0).sweep(80, GRID, 2);
export const gunptr = new Scenario().clickUnit(60, 9, { dx: 4, dy: 4 }).sweep(80, GRID, 2);
