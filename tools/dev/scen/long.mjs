// A long scripted level-1 session (authoring form; tests/unit/session1.test.js carries the frozen events):
// select, move, radar, box select, list orders, right-drag scroll, edge scroll, hotkeys, pause, more orders.
import { Scenario } from '../../../tests/unit/scen.js';

const C = [640, 400];
export const long1 = new Scenario()
  .clickUnit(60, 0).click(90, 180, 230) // select squad 0, order a move
  .click(150, 587, 314) // radar click: the view glides
  .move(200, 150, 70).down(201).move(203, 250, 150).move(205, 430, 230).up(207) // drag box over the squads
  .click(240, 200, 180) // list order (spread)
  .raw(300, 1, 0, 1200, 800).raw(301, 8, 2, 1200, 800) // right-drag scroll
  .raw(304, 1, 2, C[0] + 80, C[1] + 40).raw(308, 1, 2, C[0] - 80, C[1] - 40).raw(312, 0x10, 0, C[0], C[1])
  .move(350, 0, 200).move(380, 320, 200) // edge scroll left and back
  .click(420, 300, 150).key(440, 'ctrl').key(441, '1').keyUp(442, '1').keyUp(443, 'ctrl') // group hotkey
  .tap(470, 'a') // all squads in the view
  .click(520, 220, 200)
  .tap(600, 'p').tap(610, 'p') // pause and continue (dialog frames)
  .click(700, 587, 330).clickUnit(760, 6).click(790, 300, 220)
  .tap(900, 'space') // deselect
  .click(1000, 570, 320).click(1100, 610, 360)
  .clickUnit(1200, 0).click(1230, 250, 160)
  .click(1500, 600, 340).click(1800, 575, 355).click(2100, 580, 310);
export const l1a = new Scenario().clickUnit(60, 0);
export const l1b = new Scenario().clickUnit(60, 0).click(90, 180, 230);
