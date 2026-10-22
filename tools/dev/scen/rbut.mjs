// Right-button drag scroll (FUN_0006956c: 0x69740 start, 0x695e8 continue, 0x6982d end) and the right click
// that deselects, level 1. Driver units: SVGA pixel * 4; the game warps the pointer to the centre
// (0xa0, 0x64) = driver (640, 400) at the start of a drag, so the moves that follow are given relative to it.
import { Scenario } from '../../../tests/unit/scen.js';

const C = [640, 400];
// press the right button at (300, 200), drag by (+20, +10) twice, then by (-60, +30), release
export const rdrag = new Scenario()
  .raw(100, 1, 0, 1200, 800).raw(101, 8, 2, 1200, 800)
  .raw(104, 1, 2, C[0] + 80, C[1] + 40).raw(106, 1, 2, C[0] + 80, C[1] + 40)
  .raw(109, 1, 2, C[0] - 240, C[1] + 120).raw(112, 1, 2, C[0], C[1])
  .raw(115, 0x10, 0, C[0], C[1]);
// a short right click (released within 15 passes, view unchanged): deselects the squad (FUN_00069a31)
export const rclick = new Scenario().clickUnit(60, 0).raw(100, 1, 0, 1200, 800).raw(101, 8, 2, 1200, 800).raw(120, 0x10, 0, 1200, 800);
