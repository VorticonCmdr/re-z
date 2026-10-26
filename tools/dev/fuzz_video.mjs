// EXPLORATORY: random player input (pointer moves, left / right clicks, F1..F5, A, Space, Delete, Enter) in the SVGA or VGA mode after PASSES passes of a level (strict, 4 ticks per pass): reports the
// first untranslated path / crash of each seed (equal outcomes grouped). EMIT=SEED prints that seed's script (loop-head events, tests/unit/ingame.js syntax) instead, for an oracle run:
// tools/dev/scenario_start.mjs, emu_m2.py --script, tools/dev/scenario_cmp.mjs (docs/evidence/video-long.md "Scenario repro").
//   node tools/dev/fuzz_video.mjs svga|vga LEVEL SEEDS HEADS [PASSES=1500]
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { scenarioStart } = await import(R + '/tests/unit/scenarios.js');
const { runScript } = await import(R + '/tests/unit/ingame.js');
const [kind, level, seeds, heads, passes] = process.argv.slice(2);
const U = kind === 'vga' ? 8 : 4; // driver units per pixel
const W = kind === 'vga' ? 320 : 640, H = kind === 'vga' ? 200 : 400;
function rng(seed) { let x = seed * 2654435761 >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
const KEYS = [0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x1e, 0x39, 0x53, 0x1c];
const seen = new Map();
for (let seed = 1; seed <= Number(seeds); seed++) {
  const r = rng(seed * 7919);
  const ev = [];
  let k = 2, btn = 0;
  while (k < Number(heads) - 2) {
    const x = Math.floor(r() * W) * U, y = Math.floor(r() * H) * U;
    const c = r();
    if (c < 0.35) ev.push(`L${k}:mouse:1,${btn},${x},${y}`);
    else if (c < 0.65) { ev.push(`L${k}:mouse:1,0,${x},${y}`); ev.push(`L${k}:mouse:2,1,${x},${y}`); ev.push(`L${k + 1}:mouse:4,0,${x},${y}`); k++; }
    else if (c < 0.75) { ev.push(`L${k}:mouse:1,0,${x},${y}`); ev.push(`L${k}:mouse:8,2,${x},${y}`); ev.push(`L${k + 3}:mouse:16,0,${x},${y}`); k += 3; }
    else if (c < 0.95) { const key = KEYS[Math.floor(r() * KEYS.length)]; ev.push(`L${k}:make:0x${key.toString(16)}`); ev.push(`L${k + 1}:brk:0x${(key | 0x80).toString(16)}`); k++; }
    k += 1 + Math.floor(r() * 4);
  }
  const script = ev.join(';');
  if (process.env.EMIT && Number(process.env.EMIT) === seed) { console.log('SCRIPT', script); continue; }
  if (process.env.EMIT) continue;
  const { s } = await scenarioStart(kind, Number(level), Number(passes || 1500));
  let msg = 'ok';
  try { runScript(s, script, Number(heads), { ticks: 4, maxFrames: 500 }); } catch (e) { msg = e.message.split('\n')[0].slice(0, 150); if (e.name === 'GameCrash' || !/unsupported/.test(msg)) msg = `${e.name}: ${msg}`; }
  const key = msg.replace(/0x[0-9a-f]+(?=[ ,)])/g, (m) => m);
  if (!seen.has(key)) seen.set(key, []);
  seen.get(key).push(seed);
}
for (const [m, ss] of seen) console.log(`${ss.length}x seeds ${ss.slice(0, 6).join(',')}: ${m}`);
