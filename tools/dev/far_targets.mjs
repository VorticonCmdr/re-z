// EXPLORATORY: screen points of select_move tick205 (unit 0's squad selected, before the
// move press) where a move order would exercise the route planner's region chain: plain
// ground (class value 0 in 0x1071d1), no blocked corner, >= 120 px away, target road region
// != unit region and a next hop exists. Prints screen and INT 33h driver coordinates (x4).
// Usage: node tools/dev/far_targets.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from '../../tests/unit/fixtures.js';
import { memoryFrom } from '../../tests/unit/passes.js';
import { Game } from '../../src/game/core.js';
import { S } from '../../src/game/memory.js';
import { nearestRoad, regionAt, nextHop } from '../../src/game/subsys/route.js';

const file = path.join(DATA_ROOT, 'local/captures/scenarios/select_move/tick205.mem');
const bytes = new Uint8Array(fs.readFileSync(file));
const base = await memoryFrom(bytes, 0x2ce000);
const g0 = new Game(base, { strict: false });
const ebp = S(0x162e54);
const m = g0.m;
const ux = m.u16(ebp + 0x2c), uy = m.u16(ebp + 0x2e);
const sx = g0.w(0xf3f60), sy = g0.w(0xf3f64);
const cell = (x, y) => m.u8(S(0xf6910) + (x >>> 4) + (y & 0xfff0) * 8 + 0x4000) & 0x7f;
const table = m.u32(ebp + 0x18);
const u = nearestRoad(g0, ebp, ux, uy);
const ur = regionAt(g0, u.ax, u.bx);
console.log(`unit 0 at ${ux},${uy} road ${u.ax},${u.bx} region ${ur}; scroll ${sx},${sy}`);
const out = [];
for (let y = 8; y < 0x170; y += 8) {
  for (let x = 8; x < 0x220; x += 8) {
    const mx = x + sx, my = y + sy;
    if (m.u8(S(0x1071d1) + cell(mx, my)) !== 0) continue;
    if ([[-7, -7], [7, -7], [-7, 7], [7, 7]].some(([dx, dy]) => m.u8(table + cell(mx + dx, my + dy)) === 0xff)) continue;
    const ddx = mx - ux, ddy = my - uy;
    if (ddx * ddx + ddy * ddy < 0x3840) continue;
    const g = new Game(base, { strict: false });
    const t = nearestRoad(g, ebp, mx, my);
    if (!t) continue;
    const tr = regionAt(g, t.ax, t.bx);
    if (tr === null || tr === ur) continue;
    if (nextHop(g, tr, ur) === 0xff) continue;
    out.push(`screen ${x},${y} -> driver ${x * 4},${y * 4} map ${mx},${my} region ${tr}`);
  }
}
console.log(out.length + ' candidates');
for (const l of out.filter((l) => { const [x, y] = l.split(" ")[1].split(",").map(Number); return x >= 96 && x <= 440 && y >= 64 && y <= 300; }).filter((_, i) => i % 10 === 0).slice(0, 12)) console.log(l);
