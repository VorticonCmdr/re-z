// Dev aid: which lines of a source file did a run execute? Run the program with
// NODE_V8_COVERAGE=DIR (e.g. node tools/dev/level_run.mjs 11 1800 1), then
//   node tools/dev/cov_lines.mjs DIR src/game/subsys/attackorder.js [...]
// prints the line ranges the V8 block coverage reports as never executed (count 0) in the
// merged coverage of all the processes' dumps in DIR. Used to say which branches of a
// translated function an oracle comparison actually covered.
import fs from 'node:fs';
import path from 'node:path';
const [dir, ...files] = process.argv.slice(2);
const dumps = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
for (const file of files) {
  const abs = path.resolve(file);
  const src = fs.readFileSync(abs, 'utf8');
  const lineStart = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') lineStart.push(i + 1);
  const lineOf = (off) => { let lo = 0, hi = lineStart.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStart[mid] <= off) lo = mid; else hi = mid - 1; } return lo + 1; };
  // per character: the innermost range's count, over all dumps (covered if any dump covers it)
  const covered = new Uint8Array(src.length);
  let seen = false;
  for (const d of dumps) {
    for (const r of d.result) {
      if (!r.url.endsWith(abs)) continue;
      seen = true;
      const cnt = new Int32Array(src.length).fill(-1);
      const all = r.functions.flatMap((fn) => fn.ranges).sort((x, y) => (y.endOffset - y.startOffset) - (x.endOffset - x.startOffset));
      for (const rg of all) for (let i = rg.startOffset; i < Math.min(rg.endOffset, src.length); i++) cnt[i] = rg.count;
      for (let i = 0; i < src.length; i++) if (cnt[i] > 0) covered[i] = 1;
    }
  }
  console.log(`== ${file}${seen ? '' : ' (not loaded)'}`);
  if (!seen) continue;
  const lines = src.split('\n');
  const out = [];
  lines.forEach((ln, i) => {
    const t = ln.trim();
    if (!t || t.startsWith('//') || t === '}' || t === '};' || t.startsWith('import ') || t.startsWith('export const') && !t.includes('=>')) return;
    let any = false;
    for (let k = lineStart[i]; k < lineStart[i] + ln.length; k++) if (covered[k]) { any = true; break; }
    if (!any) out.push(i + 1);
  });
  let a = null, b = null;
  const flush = () => { if (a !== null) console.log(a === b ? `  ${a}` : `  ${a}-${b}`); };
  for (const n of out) { if (a !== null && n === b + 1) b = n; else { flush(); a = b = n; } }
  flush();
}
