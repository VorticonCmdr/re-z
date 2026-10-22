// EXPLORATORY: radar click position -> the view target 0xf3ce3/0xf3ce5 (level 1), to place scripted radar clicks
import { levelSetupFromCapture } from '../../tests/unit/levels.js';
import '../../src/game/level.js';
import { Session } from '../../src/host/session.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
for (const [x, y] of [[570, 320], [610, 320], [570, 370], [610, 370]]) {
  const { c } = await levelSetupFromCapture(1);
  const s = new Session(c.mem, { strict: false, fs: await nodeSyncFS() });
  for (let p = 0; p < 6; p++) {
    if (p === 2) s.mouseEvent(1, 0, x, y);
    if (p === 3) s.mouseEvent(2, 1, x, y);
    if (p === 4) s.mouseEvent(4, 0, x, y);
    s.addTicks(4);
    s.pass();
  }
  console.log(x, y, '->', s.g.w(0xf3ce3), s.g.w(0xf3ce5));
}
