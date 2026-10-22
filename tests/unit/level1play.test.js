// Whole games of level 1 against the in-game Unicorn oracle [oracle] (docs/evidence/levels.md "Level 1 whole games").
// From level 1's first main-loop head (tests/unit/levels.js) the port runs strictly in a Session (4 ticks per pass) with a
// scripted player: the events of docs/evidence/scenarios/level1/NAME.script in the oracle's syntax (L<k>:mouse:AX,BX,CX,DX;
// k = 1 is the start loop head: INT 33h events, produced by tools/dev/strat.mjs strategies: pointer moves, selections and
// orders by clicking, as a human would). The oracle (tools/oracle/emu_m2.py --ingame --swapticks 4 --ail-returns NAME.ail.json
// --script ... --headsnaps ...) ran the original code from the same state; fixtures local/captures/oracle/level1
// (NAME.head_N.bin = the loop head after N passes, NAME.emu.bin = the end state: after the level end and the next level's
// (or the retry's) first loop head), sha256 in meta.json. Every byte of live 0x21f000..0x860000 is compared; the differing
// bytes are counted per environment class (tests/unit/levels.js INGAME_CLASSES) and asserted exactly; none may differ outside.
//   idle   no input: the computer player takes the own fort (defeat, pass 5631), the mission report (R), level 1 again
//   rush   one squad ordered to the enemy fort (defeat at pass 6498)
//   allin  every squad to the enemy fort, flags, a neutral tank boarded, grenades (defeat at pass 6434)
//   micro  tanks and soldiers with attack orders on the nearest enemy (6365 passes, the game goes on)
//   win1   flags, two tanks, a staging point, the fort gun attacked, the fort gate taken: the WIN at pass 4313, the results
//          screen (Enter) and level 2's first loop head
//   hover  pointer shapes over twelve kinds of target with a grenade squad selected
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { endgameSession, runLevelEnd } from './endgame.js';

const NAMES = Object.keys(INGAME_CLASSES);
const DIR = path.join(DATA_ROOT, 'local/captures/oracle/level1');
const SCRIPTS = path.join(DATA_ROOT, 'docs/evidence/scenarios/level1');

function fixture(name) {
  const file = path.join(DIR, name);
  const metaFile = path.join(DIR, 'meta.json');
  if (!fs.existsSync(file) || !fs.existsSync(metaFile)) throw new Error(`SETUP FAILURE: missing oracle fixture ${file} (docs/evidence/levels.md, "Level 1 whole games")`);
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.files[name]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

const parse = (text) => text.trim().split(';').filter(Boolean).map((e) => { const [w, kind, val] = e.split(':'); return { k: +w.slice(1), kind, val }; });
const script = (name) => (fs.existsSync(path.join(SCRIPTS, `${name}.script`)) ? parse(fs.readFileSync(path.join(SCRIPTS, `${name}.script`), 'utf8')) : []);

// Runs the scenario until the game ends the level (or `max` passes); `heads`: head index -> fn(mem) called before that pass;
// `perturb(g)` after the set-up. Returns { s, passes, ended }.
async function play(events, max, heads = {}, perturb) {
  const { c, error } = await levelSetupFromCapture(1);
  if (error) throw error;
  const s = await endgameSession(c);
  if (perturb) perturb(s.g);
  const byK = new Map();
  for (const e of events) { if (!byK.has(e.k)) byK.set(e.k, []); byK.get(e.k).push(e); }
  for (let p = 0; p < max; p++) {
    if (heads[p]) heads[p](s.g.m.u8a);
    for (const ev of byK.get(p + 1) || []) {
      if (ev.kind === 'mouse') {
        const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
        s.mouse.push({ mouse: { ax, bx, cx, dx } });
      } else s.keyEvent(parseInt(ev.val, 0));
    }
    s.addTicks(4);
    if (s.pass() === 'levelend') return { s, passes: p + 1, ended: true };
  }
  return { s, passes: max, ended: false };
}

// [0x136354] = ESI at FUN_0004fb02 (a production completion): the building type record in the port; for a building drawn in the
// pass the original leaves what the sprite blitter FUN_0003cf5a left in ESI (a pointer behind the last sprite's pixels, not
// modelled: tests/unit/economy.test.js class scratchEsi, docs/re/NOTES.md Economy). Counted as one more class, asserted.
const ESI_LO = 0x136354 + 0x1fe000;
function check(mem, name, counts) {
  const o = fixture(name);
  let esi = 0;
  let copy = null;
  for (let a = ESI_LO; a < ESI_LO + 4; a++) {
    if (mem[a] !== o[a - 0x21f000]) { esi++; copy = copy || mem.slice(); copy[a] = o[a - 0x21f000]; }
  }
  const r = classifyIngame(copy || mem, o, NAMES);
  const got = [...NAMES.map((k) => r.counts[k]), esi];
  if (process.env.PLAY_PRINT) console.log(name, JSON.stringify(got));
  assert.deepEqual(r.rest.slice(0, 16).map((a) => a.toString(16)), [], `${name}: ${r.rest.length} unclassified differing bytes`);
  if (counts) assert.deepEqual(got, counts, name);
  return { ...r, esi };
}

// [scenario, end pass count, level end kind, loop heads compared, counts per fixture]
const COUNTS = JSON.parse(fs.readFileSync(new URL('./level1play.counts.json', import.meta.url), 'utf8'));

function scenario(name, { passes, end, heads, level, perturb, title }) {
  test(`level 1 ${title}: ${passes} passes${end ? ' to the level end' : ''} equal the oracle outside the classified bytes`, async () => {
    const snaps = {};
    for (const h of heads) snaps[h] = (mem) => check(mem, `${name}.head_${h}.bin`, COUNTS[`${name}.head_${h}`]);
    const { s, ended, passes: n } = await play(script(name), end ? passes + 1 : passes, snaps, perturb);
    assert.equal(ended, !!end, 'the level end');
    assert.equal(n, passes, 'passes');
    if (end) {
      const r = await runLevelEnd(s, 3, end === 'win' ? {} : { reportKey: 0x13 });
      assert.equal(r.level, level, 'the level the end leads to');
    }
    check(s.g.m.u8a, `${name}.emu.bin`, COUNTS[`${name}.end`]);
  });
}

scenario('idle', { title: 'idle (the computer player wins)', passes: 5632, end: 'defeat', level: 1, heads: [2000, 5600, 5631] });
scenario('rush', { title: 'one squad to the enemy fort (defeat)', passes: 6499, end: 'defeat', level: 1, heads: [2000, 5000, 6498] });
scenario('allin', { title: 'all squads, flags, a boarded tank (defeat)', passes: 6435, end: 'defeat', level: 1, heads: [1000, 3000, 6000, 6433] });
scenario('micro', { title: 'tanks and soldiers with attack orders', passes: 6365, heads: [1500, 3000, 4500, 6000] });
scenario('win1', { title: 'the win (two tanks, the fort gun, the fort gate)', passes: 4314, end: 'win', level: 2, heads: [1000, 2000, 3000, 4000, 4313] });

// grenade squad selected (the +0x95 of units 0..5 poked as in the oracle's start dump) and the pointer over twelve kinds of target
scenario('hover', {
  title: 'pointer shapes with a grenade squad selected',
  passes: 700,
  heads: [149, 206, 263, 320, 377, 434, 491, 548, 605, 662, 699],
  perturb: (g) => { for (let i = 0; i < 6; i++) g.setb(0x162ee9 + 0xb8 * i, 5); },
});

// Negative controls: the comparison sees a perturbed start (the RNG word), a script that lost its last order, and the win's
// fort capture gate (the unit that stands on the fort cell moved away)
test('level 1 negative controls: the RNG word, a missing order and a moved unit are detected', async () => {
  const early = (heads, perturb, name = 'win1', events = script('win1')) => play(events, heads[0] + 1, { [heads[0]]: (mem) => { early.rest = classifyIngame(mem, fixture(`${name}.head_${heads[0]}.bin`), NAMES).rest.length; } }, perturb);
  await early([1000], (g) => g.setw(0xf3cdf, g.w(0xf3cdf) ^ 1));
  assert.ok(early.rest > 0, 'the RNG word');
  const ev = script('win1');
  const last = ev.filter((e) => e.k <= 1500).slice(0, -3); // the last click (move, press, release) before pass 1500 dropped
  await early([2000], null, 'win1', last);
  assert.ok(early.rest > 0, 'a missing order');
  await early([1000], (g) => g.setw(0x162e54 + 0x2c, g.w(0x162e54 + 0x2c) + 1));
  assert.ok(early.rest > 0, 'a unit one pixel off');
  await early([1000], null);
  assert.equal(early.rest, 0, 'the unperturbed run equals the oracle');
});
