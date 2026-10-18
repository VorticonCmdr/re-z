// EXPLORATORY: main-loop steps without a registered implementation.
import '../../src/game/subsys/index.js';
import { IMPL, STEPS } from '../../src/game/pass.js';
import fs from 'node:fs';

const names = new Map();
try {
  for (const c of JSON.parse(fs.readFileSync('local/le/mainloop_calls.json', 'utf8'))) names.set(c.site, c.name);
} catch { /* optional */ }
for (const [site, fn] of STEPS) {
  if (fn < 0) continue;
  if (!IMPL.has(fn)) console.log(`site 0x${site.toString(16)} fn 0x${fn.toString(16)} ${names.get(site) || ''}`);
}
