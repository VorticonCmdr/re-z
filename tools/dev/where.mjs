// Dev aid: where static addresses are mentioned in src/ (translated functions, gates).
// Usage: node tools/dev/where.mjs [-l] HEX...   (-l: print the definition-like lines)
import fs from 'node:fs';
import path from 'node:path';
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk('src');
const texts = files.map((f) => [f, fs.readFileSync(f, 'utf8').split('\n')]);
const args = process.argv.slice(2);
const long = args[0] === '-l';
for (const a of long ? args.slice(1) : args) {
  const re = new RegExp(`(0x|FUN_000?)0*${a.replace(/^0x/, '')}\\b`, 'i');
  const hits = [];
  for (const [f, lines] of texts) lines.forEach((l, i) => { if (re.test(l)) hits.push(`${f}:${i + 1}`); });
  if (long) {
    for (const [f, lines] of texts) {
      lines.forEach((l, i) => {
        if (re.test(l) && /^\/\/ FUN_|register\(|IMPL\.set/.test(l.trim())) console.log(`${a}: ${f}:${i + 1}: ${l.trim().slice(0, 110)}  || ${(lines[i + 1] || '').trim().slice(0, 70)}`);
      });
    }
    continue;
  }
  console.log(`${a}: ${hits.slice(0, 6).join(' ')}${hits.length > 6 ? ` (+${hits.length - 6})` : ''}`);
}
