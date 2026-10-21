// Helpers of the win/lose tests (tests/unit/endgame.test.js, tools/dev/endgame_run.mjs): a level
// set up from the level_load capture entry (tests/unit/levels.js) run in a Session with the boot's
// environment (DOS state, Miles driver loaders: needed by the level end's sound restart and the
// next level's set-up), as tests/unit/nextlevel.js does for the level end alone.
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE } from '../../src/game/dos.js';
import { BOOT_DRIVERS } from '../../src/game/boot-input.js';
import { restoreDriverLinks } from '../../src/game/ail.js';
import { Session } from '../../src/host/session.js';
import { nodeSyncFS } from './nodefs.js';

export async function endgameSession(c, { strict = true } = {}) {
  const fs = await nodeSyncFS();
  const base = bootEnvironment({ fs, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  const env = { ...base, video: { ...base.video, ...c.g.env.video } };
  const s = new Session(c.mem, { strict, fs, env });
  // the installed Miles drivers: their links in the DPMI block (outside the capture range) and
  // the DOS handle 6 they keep open (as tests/unit/nextlevel.js)
  restoreDriverLinks(s.g, BOOT_DRIVERS);
  s.g.env.ailHandle = 6;
  return s;
}

// "addr=value[:size],..." (static addresses, hex)
export function applyPokes(g, spec) {
  for (const p of spec.split(',').filter(Boolean)) {
    const [a, v] = p.split('=');
    const [val, size] = v.split(':');
    const addr = parseInt(a, 16), x = parseInt(val, 16) >>> 0;
    if (size === '4') g.setd(addr, x);
    else if (size === '2') g.setw(addr, x);
    else g.setb(addr, x);
  }
}

// After 'levelend': the level end and the level it leads to, Enter (make and break together)
// at the `keyPoll`-th iteration of the results screen's (or the mission report's) key wait, as
// the oracle's @ADDR#keyPoll script event. Returns { level, polls }.
// The mission report (defeat) gets `reportKey` (default R: retry) before its `keyPoll`-th loop
// iteration (the oracle: @89850#keyPoll).
export async function runLevelEnd(s, keyPoll = 3, { reportKey = 0x13 } = {}) {
  const it = s.levelEndFrames();
  let polls = 0, swaps = 0;
  for (;;) {
    const r = it.next();
    if (r.done) return { level: r.value, polls, swaps };
    if (r.value === 'poll') {
      polls++;
      if (polls === keyPoll - 1) s.mouse.push({ key: 0x1c }, { key: 0x9c });
    }
    if (r.value === 'reportSwap') {
      swaps++;
      if (swaps === keyPoll - 1) s.mouse.push({ key: reportKey }, { key: reportKey | 0x80 });
    }
  }
}
