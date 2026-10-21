// Dev comparison of in-game input paths with the Unicorn oracle (tools/oracle/emu_m2.py --entry
// 14741 --ingame --svga). Dev aid only (the oracle's timing and Miles model differ from the
// captures); results that tests use are copied into them as [oracle] values.
//
//   node tools/dev/ingame_oracle.mjs vram DUMP OUT.vram
//     the port's frame at the dump's loop head on both SVGA pages (banks 0 and 4): --vram input
//   node tools/dev/ingame_oracle.mjs run DUMP 'SCRIPT' N OUTPREFIX [ORACLEPREFIX]
//     runs the port from DUMP with the oracle's script syntax restricted to loop-head events
//     (L<k>:mouse:AX,BX,CX,DX | L<k>:make:SCAN | L<k>:brk:SCAN; k = 1 is the dump's loop head)
//     until loop head N (dialog frames count as frames, not loop heads); writes
//     OUTPREFIX.port.bin (0x21f000..0x860000) and OUTPREFIX.frame.bin (640x400 indices: the
//     displayed frame); with ORACLEPREFIX compares with ORACLEPREFIX.emu.bin and
//     ORACLEPREFIX.svga_14741_N.bin.
import '../../src/game/level.js';
import fs from 'node:fs';
import { gameFile } from '../../tests/unit/fixtures.js';
import { nodeSyncFS } from '../../tests/unit/nodefs.js';
import { buildMemory } from '../../src/game/image.js';
import { bootEnvironment } from '../../src/game/bootlevel.js';
import { DOSBOX_REFERENCE, dos } from '../../src/game/dos.js';
import { Session } from '../../src/host/session.js';

const LO = 0x21f000;
const [mode, dumpPath, ...rest] = process.argv.slice(2);

export async function sessionAt(dumpPath) {
  const { mem } = buildMemory(await gameFile('hd:ZED.EXE'));
  mem.set(LO, new Uint8Array(fs.readFileSync(dumpPath)));
  // POKE=static=byte,... as emu_m2.py --poke (experiments on the start state)
  for (const pk of (process.env.POKE || '').split(',').filter(Boolean)) {
    const [a, v] = pk.split('=').map((x) => parseInt(x, 16));
    mem.w8(a + (a >= 0xd0000 ? 0x1fe000 : 0x20f000), v);
  }
  const fsys = await nodeSyncFS();
  const env = bootEnvironment({ fs: fsys, dos: { ...DOSBOX_REFERENCE, cwd: { C: '\\Z', D: '\\Z' } }, console: { write() {} } });
  const s = new Session(mem, { env, fs: fsys });
  s.dacFromFadeState();
  // FILES=C:SAVE0.Z=path,...: files in the DOS model's overlay (as emu_m2.py --files-in)
  for (const f of (process.env.FILES || '').split(',').filter(Boolean)) {
    const i = f.indexOf('=');
    dos(s.g).overlay.set(f.slice(0, i), new Uint8Array(fs.readFileSync(f.slice(i + 1))));
  }
  return s;
}

function parseScript(script) {
  return script.split(';').filter(Boolean).map((e) => {
    const [when, kind, val] = e.split(':');
    return { at: when[0], k: +when.slice(1), kind, val }; // L<k> loop head, F<n> dialog frame
  });
}

function apply(s, ev) {
  if (ev.kind === 'mouse') {
    const [ax, bx, cx, dx] = ev.val.split(',').map((v) => parseInt(v, 0));
    s.mouse.push({ mouse: { ax, bx, cx, dx } });
  } else if (ev.kind === 'make' || ev.kind === 'brk') s.keyEvent(parseInt(ev.val, 0));
  else throw new Error(`event kind ${ev.kind}`);
}

const stat = (live) => (live < 0x2ce000 ? live - 0x20f000 : live < 0x402000 ? live - 0x1fe000 : live);
function ranges(a, b) {
  const runs = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const st = i;
    while (i < a.length && (a[i] !== b[i] || (i + 1 < a.length && a[i + 1] !== b[i + 1]) || (i + 2 < a.length && a[i + 2] !== b[i + 2]))) i++;
    runs.push([st, i]);
  }
  return runs;
}

if (mode === 'vram') {
  const s = await sessionAt(dumpPath);
  const fb = s.render();
  const v = new Uint8Array(0x80000);
  v.set(fb.pixels.subarray(0, 640 * 400), 0);
  v.set(fb.pixels.subarray(0, 640 * 400), 0x40000);
  fs.writeFileSync(rest[0], v);
} else if (mode === 'run') {
  const [script, nArg, out, oracle] = rest;
  const n = +nArg;
  const evs = parseScript(script);
  const s = await sessionAt(dumpPath);
  s.render();
  let k = 1;
  let frames = 0;
  let r = 'continue';
  while (k < n) {
    if (r !== 'modal') { for (const ev of evs) if (ev.at === 'L' && ev.k === k) apply(s, ev); } else for (const ev of evs) if (ev.at === 'F' && ev.k === frames + 1) apply(s, ev);
    if (frames > +(process.env.MAXF || 200)) break;
    s.addTicks(s.ticksPerPass());
    r = s.pass();
    if (r === 'exit' && s.exit.from === 'restart') { // Ctrl+R: the level started again
      s.restart();
      r = 'continue';
      k++;
      continue;
    }
    if (r === 'exit') break;
    if (r === 'modal') frames++;
    else k++;
    try { s.render(); } catch (e) { if (process.env.STRICT_RENDER) throw e; if (!s.renderNote) console.log(`render stops at loop head ${k}: ${e.message}`); s.renderNote = true; }
  }
  console.log('result', r, 'loop head', k, 'dialog frames', frames, s.g.dialog || '');
  const mem = s.g.m.u8a.slice(LO, 0x860000);
  fs.writeFileSync(`${out}.port.bin`, mem);
  const frame = s.fb.pixels.slice(0, 640 * 400);
  fs.writeFileSync(`${out}.frame.bin`, frame);
  if (oracle) {
    const snapN = `${oracle}.snap_14741_${n}.bin`; // emu_m2.py --snapn 14741#N
    const o = new Uint8Array(fs.readFileSync(fs.existsSync(snapN) ? snapN : `${oracle}.emu.bin`));
    const rs = ranges(mem, o);
    let nd = 0;
    for (let i = 0; i < mem.length; i++) if (mem[i] !== o[i]) nd++;
    console.log(`memory: ${nd} differing bytes, ${rs.length} runs`);
    for (const [a, b] of rs.slice(0, Number(process.env.SHOW || 40))) {
      const live = LO + a;
      console.log(`  live ${live.toString(16)} (static ${stat(live).toString(16)}) +${b - a}`);
    }
    const sf = `${oracle}.svga_14741_${n}.bin`;
    if (fs.existsSync(sf)) {
      const of = new Uint8Array(fs.readFileSync(sf));
      let d = 0, x0 = 640, y0 = 400, x1 = -1, y1 = -1;
      for (let i = 0; i < 640 * 400; i++) {
        if (of[i] === frame[i]) continue;
        d++;
        const x = i % 640, y = (i / 640) | 0;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      console.log(`frame: ${d} differing pixels${d ? ` in (${x0},${y0})..(${x1},${y1})` : ''}`);
    }
  }
}
