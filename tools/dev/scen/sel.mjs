// Selection and list-order scenarios on level 1 (compared with the oracle by pi/cmp.sh NAME PASSES sel).
import { Scenario } from '../../../tests/unit/scen.js';
// candidate ground targets (screen), first passable one is used
const GROUND = [[180, 230], [150, 215], [200, 250], [120, 200], [250, 230], [100, 150]];
const GROUND2 = [[300, 200], [330, 120], [280, 160], [350, 220], [200, 100]];

// two groups by shift click, then a move order for both (spread over the formation slots)
export const shift2 = new Scenario().clickUnit(60, 0).clickUnit(90, 3, { hold: ['shift'] }).click(125, 280, 160);
// all three squads by a drag box, then a move
export const box3 = new Scenario().move(60, 150, 70).down(61).move(63, 250, 150).move(65, 430, 230).up(67).click(100, 280, 160);
// shift click removes a listed group again; the list dissolves at one group
export const shiftremove = new Scenario().clickUnit(60, 0).clickUnit(90, 3, { hold: ['shift'] }).clickUnit(120, 3, { hold: ['shift'] }).click(150, 280, 160);
// a plain click on a unit of the list reorders / replaces the list
export const listclick = new Scenario().move(60, 150, 70).down(61).move(63, 250, 150).move(65, 430, 230).up(67)
  .clickUnit(100, 3).click(130, 280, 160);
// the box selection ordered twice in a row (a second spread with taken slots)
export const box3b = new Scenario().move(60, 150, 70).down(61).move(63, 250, 150).move(65, 430, 230).up(67).click(100, 280, 160).click(140, 330, 120);
