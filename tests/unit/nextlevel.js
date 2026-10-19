// The level end (0x1a3a5, enemy fort taken) and the start of the next level from a synthetic state
// (tests/unit/nextlevel.test.js, tools/dev/nextlevel_cmp.mjs): a level set up from the level_load
// capture entry (tests/unit/levels.js), at its first loop head, with [0xfe933] = 2 (0x1a41c compares
// it with [0xfe91d] + 1 = 1; any other value takes the enemy-fort branch 0x1a4f7) and what 0x126d8 does
// before its JMP ([0x1d5b05] = 1; ESP = [0xf4034]). The results screen's wait gets Enter (make
// and break together) at its `keyPoll`-th loop iteration (the oracle: @89617#keyPoll).
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { nextLevelFrames } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { BOOT_DRIVERS } from '../../src/game/boot-input.js';
import { restoreDriverLinks } from '../../src/game/ail.js';

export async function nextLevelState(c, keyPoll = 3) {
  const g = c.g;
  const queue = [];
  const base = bootEnvironment({ fs: g.env.fs, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  // the boot's environment (DOS state, Miles driver loaders for the sound restarts) with the level
  // comparisons' video answers
  g.env = { ...base, fs: g.env.fs, video: { ...base.video, ...g.env.video }, input: { takeEvents: () => queue.splice(0) }, frame: undefined };
  // the installed Miles drivers: their links in the DPMI block (outside the capture range) and the
  // DOS handle 6 they keep open (src/game/boot-input.js bootAudio; as tests/unit/quitreplay.js)
  restoreDriverLinks(g, BOOT_DRIVERS);
  g.env.ailHandle = 6;
  g.setb(0xfe933, 2);
  g.setb(0x1d5b05, 1);
  const it = nextLevelFrames(g);
  let polls = 0;
  let result;
  for (;;) {
    const s = it.next();
    if (s.done) { result = s.value; break; }
    if (s.value === 'poll') {
      polls++;
      if (polls === keyPoll - 1) queue.push({ key: 0x1c }, { key: 0x9c });
    }
  }
  return { result, polls };
}
