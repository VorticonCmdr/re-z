// Helpers of the level 1 whole-game tests (level1play.test.js, level1long.test.js): the scenario runner, the oracle fixtures
// (local/captures/oracle/level1, sha256 in meta.json) and the comparison with the per-class counts (level1play.counts.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { endgameSession, runLevelEnd } from './endgame.js';

export const NAMES = Object.keys(INGAME_CLASSES);
const DIR = path.join(DATA_ROOT, 'local/captures/oracle/level1');
const SCRIPTS = path.join(DATA_ROOT, 'docs/evidence/scenarios/level1');

export function fixture(name) {
  const file = path.join(DIR, name);
  const metaFile = path.join(DIR, 'meta.json');
  if (!fs.existsSync(file) || !fs.existsSync(metaFile)) throw new Error(`SETUP FAILURE: missing oracle fixture ${file} (docs/evidence/levels.md, "Level 1 whole games")`);
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.files[name]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

const parse = (text) => text.trim().split(';').filter(Boolean).map((e) => { const [w, kind, val] = e.split(':'); return { k: +w.slice(1), kind, val }; });
export const script = (name) => (fs.existsSync(path.join(SCRIPTS, `${name}.script`)) ? parse(fs.readFileSync(path.join(SCRIPTS, `${name}.script`), 'utf8')) : []);

// Runs the scenario until the game ends the level (or `max` passes); `heads`: head index -> fn(mem) called before that pass;
// `perturb(g)` after the set-up. Returns { s, passes, ended }.
export async function play(events, max, heads = {}, perturb) {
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
export function check(mem, name, counts) {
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

// `base: [name, n]`: the scenario continues the game `name` after its first n passes (the oracle fixtures were made by restarting the
// oracle from its own loop head n of that game with the script shifted by n; the port runs on without a restart, so the equal
// state at head n is part of the comparison); its heads and its script count from there
export function scenario(name, { passes, end, heads, level, perturb, title, base }) {
  test(`level 1 ${title}: ${passes} passes${end ? ' to the level end' : ''} equal the oracle outside the classified bytes`, async () => {
    const off = base ? base[1] : 0;
    const snaps = {};
    for (const h of heads) snaps[h + off] = (mem) => check(mem, `${name}.head_${h}.bin`, COUNTS[`${name}.head_${h}`]);
    let events = script(name);
    if (base) events = [...script(base[0]).filter((e) => e.k <= off), ...events.map((e) => ({ ...e, k: e.k + off }))];
    const { s, ended, passes: n } = await play(events, off + (end ? passes + 1 : passes), snaps, perturb);
    assert.equal(ended, !!end, 'the level end');
    assert.equal(n, off + passes, 'passes');
    if (end) {
      const r = await runLevelEnd(s, 3, end === 'win' ? {} : { reportKey: 0x13 });
      assert.equal(r.level, level, 'the level the end leads to');
    }
    check(s.g.m.u8a, `${name}.emu.bin`, COUNTS[`${name}.end`]);
  });
}

