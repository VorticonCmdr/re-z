// EXPLORATORY (not an acceptance test): for each drawing/HUD step of a pass capture, count
// the drawing calls made through Draw (sprites that passed the clip, lines) and the sprite-list
// entries appended, so a byte-exact segment can be classified as "drew", "ran, nothing in
// view" or "entry condition false".
// Usage: Z_DATA_ROOT=... node tools/dev/draw_activity.mjs PASS   (e.g. p200, ../scenarios/select_move/seg_200)
import { loadPass, memoryFrom } from '../../tests/unit/passes.js';
import { segmentOf } from '../../tests/unit/segment.js';
import { Game } from '../../src/game/core.js';
import '../../src/game/subsys/index.js';
import { IMPL, STEPS } from '../../src/game/pass.js';
import { Draw } from '../../src/game/subsys/draw.js';

const name = process.argv[2] || 'p200';
const SITES = [0x14ae7, 0x14b48, 0x14bf3, 0x14c58, 0x14cc2, 0x14d23, 0x14df3, 0x14ebe, 0x14f24, 0x14f90, 0x14ffa,
  0x1512a, 0x15259, 0x15758, 0x158d8, 0x15fc9, 0x1621f, 0x16280, 0x163af, 0x16417, 0x16481, 0x164ea, 0x16552,
  0x16678, 0x16a6b, 0x16ad4, 0x16b36, 0x16b9e, 0x16c09, 0x16cde, 0x16d43, 0x16dac, 0x16e1f, 0x171e2];
const count = { sprite: 0, drawn: 0, line: 0 };
const proto = Draw.prototype;
const sprite = proto.sprite;
proto.sprite = function (ptr, ax, bx, cx) {
  count.sprite++;
  const before = this.pf.st.locals;
  sprite.call(this, ptr, ax, bx, cx);
  if (this.pf.st.locals !== before && this.pf.st.locals && this.pf.st.locals.h !== null) count.drawn++;
};
for (const k of ['hline', 'vline']) {
  const f = proto[k];
  proto[k] = function (...a) { count.line++; return f.apply(this, a); };
}
const pass = loadPass(name);
const executed = new Set(pass.index.segments.map((s) => parseInt(s.stop_at, 16)));
for (const site of SITES) {
  if (!executed.has(site)) continue;
  const step = STEPS.find((s) => s[0] === site);
  const mem = await memoryFrom(pass.stateAt(segmentOf(pass, site)), pass.lo);
  const g = new Game(mem, { strict: false });
  g.env = {};
  count.sprite = count.drawn = count.line = 0;
  const l0 = g.d(0xf4010);
  const fn = step[1] < 0 ? g.d(-step[1]) - 0x20f000 : step[1];
  IMPL.get(fn)(g);
  const appended = ((g.d(0xf4010) - l0) | 0) / 8;
  const gated = g.recoveries.length ? ` GATED: ${g.recoveries[0].slice(0, 80)}` : '';
  console.log(`0x${site.toString(16)} fn 0x${fn.toString(16)}: sprite calls ${count.sprite} (drawn ${count.drawn}), lines ${count.line}, list entries ${appended}${gated}`);
}
