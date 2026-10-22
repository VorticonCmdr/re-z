// Orders onto the map's marker records (flags, id 4; level 1: (192,1040), (272,608), ...): the marker pointer 0x19d6e (type 2,
// sprite 0x2d) and the click 0x67f1f -> 0x6827b -> FUN_00073008 with 0x11567c = 1 (marker kind 0xac3)
import { Scenario } from '../../../tests/unit/scen.js';
// select squad 1 (unit 3) and send it to the flag (192, 1040): the view recentres on the selection first
export const flag1 = new Scenario().clickUnit(60, 3).clickMap(110, 196, 1048).sweep(150, [[10, 150], [40, 160]], 3);
// a move order onto the same flag by the plain pointer position beside it (no marker pointer)
export const flag2 = new Scenario().clickUnit(60, 3).clickMap(110, 230, 1000);
