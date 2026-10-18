// EXPLORATORY: changed byte runs of one segment (by CALL site of its step) outside the
// standard segment exclusions, as static (obj3) addresses.
// Usage: node tools/dev/segdiff.mjs PASS SITE
import { loadPass } from '../../tests/unit/passes.js';
import { segmentOf, segmentExclusions } from '../../tests/unit/segment.js';

const [passName, siteHex] = process.argv.slice(2);
const pass = loadPass(passName);
const k = segmentOf(pass, parseInt(siteHex, 16));
const a = pass.stateAt(k);
const b = pass.stateAt(k + 1);
const ex = segmentExclusions();
let runs = [];
let cur = null;
for (let i = 0; i < a.length; i++) {
  if (a[i] === b[i]) continue;
  const live = pass.lo + i;
  if (ex.some(([l, h]) => live >= l && live < h)) continue;
  if (cur && live <= cur[1] + 2) cur[1] = live;
  else { cur = [live, live]; runs.push(cur); }
}
for (const [l, h] of runs) {
  const bytes = Array.from(b.subarray(l - pass.lo, Math.min(h + 1, l + 24) - pass.lo)).map((x) => x.toString(16).padStart(2, '0')).join('');
  const was = Array.from(a.subarray(l - pass.lo, Math.min(h + 1, l + 24) - pass.lo)).map((x) => x.toString(16).padStart(2, '0')).join('');
  console.log(`${(l - 0x1fe000).toString(16)} +${h - l + 1}: ${was} -> ${bytes}`);
}
console.log(`${runs.length} runs`);
