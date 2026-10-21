// EXPLORATORY: the strict stop of a level in VGA mode (SVGA Off; tests/unit/vgaroute.js) with the
// VGA model, headless, 4 ticks per pass, no input. Usage: node tools/dev/vga_stops.mjs LEVEL [MAXPASSES=5000]
// Prints "level L: N passes" (no stop) or "level L pass P: message" (P passes completed before it).
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const { vgaLevel } = await import(R + '/tests/unit/vgaroute.js');
const [lv, max = '5000'] = process.argv.slice(2);
const { s } = await vgaLevel(Number(lv));
let p = 0;
for (; p < Number(max); p++) {
  s.addTicks(4);
  try { s.pass(); } catch (e) { console.log(`level ${lv} pass ${p}: ${e.message}`); if (process.env.STACK) console.log(e.stack); process.exit(0); }
}
console.log(`level ${lv}: ${p} passes`);
