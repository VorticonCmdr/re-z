// Dev aid [oracle]: a screen reached by a menu click, the port (VGA model) against the Unicorn
// oracle's picture. Oracle run, e.g. High Score clicked at menu (60, 120):
//   emu_m2.py --vga --vgasnap 517e5#40 --script '60:key:1;400:key:1;800:key:1;
//     @515c6#40:mouse:1,0,480,960;@515c6#42:mouse:2,1,480,960;@515c6#44:mouse:4,0,480,960'
// (snapshot at the top of the 40th pass of the screen's loop: 0x517e5 High Score, 0x930b2 the
// Replay Level / Load Game list dialog). The port: the same click, the picture at the 40th swap
// yield of that loop (its hot spot table active).
// Usage: node tools/dev/hiscore_frame.mjs ORACLE_FILE [hiscore|dialog] [MENU_X MENU_Y] [N=40]
import fs from 'node:fs';
import { bootFrames, toMenuPass, stepUntil } from '../../tests/unit/frontend-run.js';
import { mouseEvent } from '../../src/game/input.js';
import { S } from '../../src/game/memory.js';

const [file, which = 'hiscore', mx = '60', my = '120', nArg = '40'] = process.argv.slice(2);
const left = { hiscore: 0x5484c, dialog: 0x8f3b3 }[which];
const o = fs.readFileSync(file);
const run = await bootFrames();
const cx = +mx * 8, dx = +my * 8;
toMenuPass(run, 39);
mouseEvent(run.g, { ax: 1, bx: 0, cx, dx });
toMenuPass(run, 2);
mouseEvent(run.g, { ax: 2, bx: 1, cx, dx });
let k = 0;
stepUntil(run, (g, v) => v === 'swap' && ++k === 2); // the screen may take over at once
mouseEvent(run.g, { ax: 4, bx: 0, cx, dx });
const inScreen = (g) => g.m.u32(S(0x1b10b8) + 0xc) === left + 0x20f000;
let n = 0;
stepUntil(run, (g, v) => v === 'swap' && inScreen(g) && ++n === +nArg);
const pix = run.vga.display();
let d = 0;
for (let i = 0; i < 64000; i++) if (pix[i] !== o[i]) d++;
let dd = 0;
for (let i = 0; i < 768; i++) if (run.g.env.video.dac[i] !== o[64000 + i]) dd++;
console.log(`${which}, loop pass ${nArg}: ${d} pixels differ, ${dd} DAC bytes differ`);
