// Strict verification entry point: `npm run verify`.
// 1. asset identity (hashes of every original file the port reads)  2. unit/regression tests
// 3. browser acceptance (Vite + Chromium). Any failure, skip or zero-test run exits non-zero.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let failed = false;
const step = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
  if (!ok) failed = true;
};

// 1. asset identities
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'docs/evidence/assets.json'), 'utf8'));
let checked = 0;
for (const [rel, want] of Object.entries(manifest.files)) {
  const p = path.join(root, 'game', rel);
  if (!fs.existsSync(p)) { step(`asset ${rel}`, false, 'missing (setup failure)'); continue; }
  const h = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  if (h !== want) step(`asset ${rel}`, false, `sha256 ${h} != ${want}`);
  checked++;
}
step('original asset identities', checked === Object.keys(manifest.files).length && !failed,
  `${checked}/${Object.keys(manifest.files).length} files`);

// 2. unit + regression tests (node:test, TAP summary parsed for counts)
const unit = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/unit/'], { cwd: root, encoding: 'utf8' });
const count = (k) => Number((unit.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] ?? NaN);
const pass = count('pass'), fail = count('fail'), skip = count('skipped'), todo = count('todo');
step('unit/regression tests', unit.status === 0 && pass > 0 && fail === 0 && skip === 0 && todo === 0,
  `pass ${pass} fail ${fail} skipped ${skip} todo ${todo}`);
if (unit.status !== 0) console.log(unit.stdout.split('\n').filter((l) => /^not ok|# /.test(l)).join('\n'));

// 3. browser acceptance
if (process.argv.includes('--no-browser')) {
  step('browser acceptance', false, 'skipped by --no-browser (not an acceptance run)');
} else {
  const b = spawnSync(process.execPath, ['tests/browser/run.mjs'], { cwd: root, encoding: 'utf8' });
  process.stdout.write(b.stdout.split('\n').map((l) => '  ' + l).join('\n') + '\n');
  step('browser acceptance', b.status === 0 && /PASS/.test(b.stdout) && !/FAIL/.test(b.stdout));
}

console.log(failed ? '\nVERIFY FAILED' : '\nVERIFY OK');
process.exit(failed ? 1 : 0);
