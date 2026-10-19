// Dev aid: where static addresses are mentioned in src/ (translated functions, gates).
// Usage: node tools/dev/where.mjs HEX...
import fs from 'node:fs';
import path from 'node:path';
const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk('src');
const texts = files.map((f) => [f, fs.readFileSync(f, 'utf8').split('\n')]);
for (const a of process.argv.slice(2)) {
  const re = new RegExp(`(0x|FUN_000?)0*${a.replace(/^0x/, '')}\\b`, 'i');
  const hits = [];
  for (const [f, lines] of texts) lines.forEach((l, i) => { if (re.test(l)) hits.push(`${f}:${i + 1}`); });
  console.log(`${a}: ${hits.slice(0, 6).join(' ')}${hits.length > 6 ? ` (+${hits.length - 6})` : ''}`);
}
