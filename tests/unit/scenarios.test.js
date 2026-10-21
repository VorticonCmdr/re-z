// Player input scenarios against the in-game oracle [oracle]: a campaign level's state after P passes (strict
// headless play, equal to the oracle: levelplay.test.js), bytes poked, then N passes with mouse / key events at
// loop heads (oracle script syntax, k = 1 the start loop head). The oracle ran the same bytes and events
// (tools/dev/scen2 recipe: poke_dump.mjs, ail_script.mjs with SCRIPT=, emu_m2.py --start-mem DUMP --script ...
// --ail-returns); the whole memory (live 0x21f000..0x860000) equals outside the classes of tests/unit/levels.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_ROOT } from './fixtures.js';
import { levelSetupFromCapture, classifyIngame, INGAME_CLASSES } from './levels.js';
import { nodeSyncFS } from './nodefs.js';
import { Session } from '../../src/host/session.js';

const NAMES = Object.keys(INGAME_CLASSES);

function fixture(name) {
  const dir = path.join(DATA_ROOT, 'local/captures/oracle/play');
  const file = path.join(dir, name);
  if (!fs.existsSync(file) || !fs.existsSync(path.join(dir, 'meta.json'))) throw new Error(`SETUP FAILURE: missing oracle fixture ${file}`);
  const buf = fs.readFileSync(file);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.runs[name]) throw new Error(`SETUP FAILURE: ${file} checksum mismatch`);
  return new Uint8Array(buf);
}

const parse = (script) => script.split(';').filter(Boolean).map((e) => { const [w, kind, val] = e.split(':'); return { k: +w.slice(1), kind, val }; });

// level `level` after `at` passes, `poke(g)`, then `n` passes with the script's events
async function run({ level, at, poke, script, n }) {
  const { c, error } = await levelSetupFromCapture(level);
  if (error) throw error;
  const s = new Session(c.mem, { strict: true, fs: await nodeSyncFS() });
  for (let p = 0; p < at; p++) { s.addTicks(4); s.pass(); }
  if (poke) poke(s.g);
  const evs = parse(script || '');
  for (let p = 0; p < n; p++) {
    for (const ev of evs.filter((e) => e.k === p + 1)) {
      if (ev.kind === 'mouse') {
        const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
        s.mouse.push({ mouse: { ax, bx, cx, dx } });
      } else s.keyEvent(parseInt(ev.val, 0));
    }
    s.addTicks(4);
    s.pass();
  }
  return s;
}

const UNIT = (i) => 0x162e54 + 0xb8 * i; // static
const rest = (s, name) => classifyIngame(s.g.m.u8a, fixture(name), NAMES).rest;

// Level 3 after 1000 passes: the enemy soldier unit 19 (group 124) placed at (300, 1075), inside the view that
// the selection of the player's squad (unit 0, click at loop head 4 / 5) scrolls to (0x120, 0x424); at loop head 42 the
// pointer moves onto it (the attack pointer with the path preview, FUN_00019d0c), 44 / 45 a click: the attack order
// of FUN_000726b1 (command 5 on group 124, the order cursor, marker, acknowledgement speech FUN_00045fd6)
const ATTACK = {
  level: 3,
  at: 1000,
  poke: (g) => { g.setw(UNIT(19) + 0x2c, 300); g.setw(UNIT(19) + 0x2e, 0x433); },
  script: 'L2:mouse:1,0,1168,440;L4:mouse:2,1,1168,440;L5:mouse:4,0,1168,440;L42:mouse:1,0,80,92;L44:mouse:2,1,80,92;L45:mouse:4,0,80,92',
  n: 70,
};

test('scenario: the player selects a squad and orders an attack on an enemy soldier (level 3)', async () => {
  const s = await run(ATTACK);
  assert.deepEqual(rest(s, 'scen_attack_click.emu.bin').slice(0, 16).map((a) => a.toString(16)), []);
  assert.equal(s.g.b(0xff210), 5, 'the attack command was issued');
  assert.equal(s.g.w(0xf3e0f), 0xff83, 'on group 124');
});

test('scenario negative controls: no click, a different pointer position', async () => {
  const a = await run({ ...ATTACK, script: ATTACK.script.replace(/L4[45]:[^;]*;?/g, '').replace(/;$/, '') });
  assert.ok(rest(a, 'scen_attack_click.emu.bin').length > 0, 'without the click');
  const b = await run({ ...ATTACK, poke: (g) => { g.setw(UNIT(19) + 0x2c, 301); g.setw(UNIT(19) + 0x2e, 0x433); } });
  assert.ok(rest(b, 'scen_attack_click.emu.bin').length > 0, 'the enemy one pixel away');
});
