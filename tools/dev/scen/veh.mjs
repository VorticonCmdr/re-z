// Vehicle input on level 1: the player's fort produces a vehicle (kind 0x22) in an idle run at pass ~4206
import { Scenario } from '../../../tests/unit/scen.js';
export const vsel = new Scenario().startAt(4290).clickUnit(4300, 5, { dx: 4, dy: 4 });
const GRID = [];
for (let y = 20; y < 330; y += 50) for (let x = 30; x < 520; x += 70) GRID.push([x, y]);
export const vptr = new Scenario().startAt(4290).clickUnit(4300, 5, { dx: 4, dy: 8 }).sweep(4320, GRID, 2);
export const vmove = new Scenario().startAt(4290).clickUnit(4300, 5, { dx: 4, dy: 8 }).click(4320, 330, 120);
export const vidle = new Scenario().startAt(4290);
