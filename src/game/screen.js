// Presentation side of level initialisation: loading screen (FUN_00088eb2), palettes and fades,
// display-mode switches and the video-mode function table at 0xf42ec..0xf438c. Hardware effects
// (VGA/VESA registers, video memory at 0xa0000, retrace waits, INT 33h) are not reproduced;
// every write the original makes to its own memory is.
// Environment: g.env.video (see videoEnv), g.env.mouse.int33, g.env.diskFree.
import { S, D_CODE } from './memory.js';
import { pacLoad, loadFile, allocTemp, freeTemp, selectDir } from './files.js';
import { dos } from './dos.js';
import { strcpy, toupper } from './crt.js';
import { loadMap } from './level.js';
import { loadSprite, loadSpriteGroup, resetSpriteCache, loadGroupList } from './sprites.js';
import { fn229b5, fadeSequence, startMusic, stopMusic } from './sound.js';
import { fn2d70e, fn5f3c9, VIDEO_TARGETS as HUD_TARGETS } from './screen-hud.js';
import { fn35678, fn356a1, fn3581c, fn368b8, fn3f612, VIDEO_TARGETS as PANEL_TARGETS } from './screen-panel.js';
import * as vesa from './screen-vesa.js';
import { pointerSprite } from './pointer.js';
import { setVideoDispatch } from './timer.js';
import { timePoint } from './timepoint.js';
import { IMPL } from './pass.js';
import { drive } from './flow.js';
import { vgaOf } from './vga.js';

export { fn2d70e, fn35678, fn356a1, fn3581c, fn368b8, fn3f612 };
export const fn1abf0 = (g) => vesa.fn1abf0(g);
export const fn3b2bc = (g) => vesa.fn3b2bc(g);

const s16 = (v) => (v << 16) >> 16;
const s8 = (v) => (v << 24) >> 24;

// --- environment ---------------------------------------------------------------------------

// g.env.video:
//   vbeModeInfo: Uint8Array(256), the VBE 4F01h ModeInfoBlock of the game's SVGA mode
//   retraceCalibration: the word FUN_000824a7 measures from port 0x3da polls (0x1c as the oracle
//     models it; DOSBox measured 0x10 at level_start [obs]); null = the measurement times out
//   dac: Uint8Array(768), the DAC as written by the translated code (read back by INT 10h/1017h)
//   swapTicks: ISR tick count the swap wait (FUN_00081712) finds in [0xfe96a] when it has to wait
//     (default: the minimum that ends the wait)
export function videoEnv(g) {
  if (!g.env.video) g.env.video = {};
  const v = g.env.video;
  if (v.retraceCalibration === undefined) v.retraceCalibration = 0x1c;
  if (!v.dac) v.dac = new Uint8Array(768);
  return v;
}

// DAC writes (port 0x3c8/0x3c9): only the model in the environment
function dacWrite(g, src, n) {
  const dac = videoEnv(g).dac;
  for (let i = 0; i < n; i++) dac[i] = g.m.u8(src + i);
}

// INT 33h through FUN_0006f339 (registers in/out); default: the driver answers nothing
// (registers unchanged), as in the oracle
function int33(g, r) {
  const f = g.env.mouse && g.env.mouse.int33;
  return f ? f(r) : r;
}

// --- video function table ------------------------------------------------------------------

const ret = () => {};
// a vertical retrace: the environment's frame (time, ticks, input delivery), see boot-input.js
export function envFrame(g) { if (g.env.frame) g.env.frame(g); }
let targets = null;
const ADDED_TARGETS = new Map();
function videoTargets() {
  if (!targets) {
    targets = new Map(Object.entries({
      ...LOCAL_TARGETS, ...HUD_TARGETS, ...PANEL_TARGETS, ...vesa.VIDEO_TARGETS,
    }).map(([k, v]) => [Number(k), v]));
    for (const [k, v] of ADDED_TARGETS) targets.set(k, v);
  }
  return targets;
}
// a video entry translated in a module outside this graph (e.g. 0x812b7 in subsys/present.js)
export function addVideoTarget(addr, f) {
  if (ADDED_TARGETS.has(addr)) throw new Error(`video target 0x${addr.toString(16)} added twice`);
  ADDED_TARGETS.set(addr, f);
  if (targets) targets.set(addr, f);
}

// CALL dword ptr [ptr] (static address of the pointer): dispatch on the live target
export function callPtr(g, ptr, ...args) {
  const t = g.d(ptr) - D_CODE;
  const f = videoTargets().get(t);
  if (!f) {
    g.unsupported(ptr, `CALL [0x${ptr.toString(16)}] -> 0x${t.toString(16)}`);
    return undefined;
  }
  return f(g, ...args);
}
export const callF433c = (g, eax = 0, ebx = 0) => callPtr(g, 0xf433c, eax, ebx);
export const callF4334 = (g) => callPtr(g, 0xf4334);
export const callF4348 = (g, eax = 0) => callPtr(g, 0xf4348, eax);
export const callF42ec = (g, eax, ebx, ecx) => callPtr(g, 0xf42ec, eax, ebx, ecx);

// --- fade engine (Watcom C, 0x9ca0c..0x9cf1a) ------------------------------------------------
// state: 256 entries of 12 bytes at 0x1fb7dc (cur r,g,b in 9.7 fixed point, delta r,g,b),
// [0x1fc3dc] steps left (word), [0x1fc3de], [0x1fc3e0] wait steps, [0x1fc3e2] palette pointer

const FADE = 0x1fb7dc;
const fe = (i) => S(FADE) + i * 12;

// FUN_0009ca0c: clear the fade state
export function fn9ca0c(g) {
  g.setw(0x1fc3dc, 0);
  for (let i = 0; i < 256; i++) for (let k = 0; k < 12; k += 2) g.m.w16(fe(i) + k, 0);
}

// FUN_0009ca8a: fade state = palette `esi` (6-bit) without movement
export function fn9ca8a(g, esi) {
  g.setw(0x1fc3dc, 0);
  for (let i = 0; i < 256; i++, esi += 3) {
    for (let c = 0; c < 3; c++) g.m.w16(fe(i) + c * 2, g.m.u8(esi + c) << 7);
    for (let c = 3; c < 6; c++) g.m.w16(fe(i) + c * 2, 0);
  }
}

// FUN_0009cb2a: start a fade of `eax` steps: mode 1 = to palette `esi`, 2 = to black, 3 = from
// black to `esi` after `eax` steps at black
export function fn9cb2a(g, eax, esi, ebx) {
  const m = g.m;
  g.setw(0x1fc3e0, 2);
  g.setd(0x1fc3e2, esi);
  const steps = s16(eax);
  const mode = ebx & 0xffff;
  const toward = (i, p) => {
    for (let c = 0; c < 3; c++) {
      const v = s16(((m.u8(p + c) << 7) - m.u16(fe(i) + c * 2)) & 0xffff);
      m.w16(fe(i) + 6 + c * 2, Math.trunc(v / steps));
    }
  };
  if (mode === 1) {
    g.setw(0x1fc3dc, eax);
    for (let i = 0; i < 256; i++, esi += 3) toward(i, esi);
  } else if (mode === 2) {
    g.setw(0x1fc3dc, eax);
    const st = eax & 0xffff;
    for (let i = 0; i < 256; i++) {
      for (let c = 0; c < 3; c++) m.w16(fe(i) + 6 + c * 2, -Math.trunc(m.u16(fe(i) + c * 2) / st));
    }
  } else if (mode === 3) {
    g.setw(0x1fc3dc, -eax);
    g.setw(0x1fc3de, eax);
    for (let c = 0; c < 3; c++) m.w16(fe(0) + 6 + c * 2, 0);
    for (let i = 1; i < 256; i++) toward(i, esi + 3 * (i - 1));
  }
}

// FUN_0009cdf7: one fade step; returns 1 while the fade is running
export function fn9cdf7(g) {
  const m = g.m;
  if (g.w(0x1fc3dc) === 0) return 0;
  if (g.sw(0x1fc3e0) > 0) {
    g.setw(0x1fc3e0, g.w(0x1fc3e0) - 1);
    return 1;
  }
  if (g.sw(0x1fc3dc) < 0) {
    g.setw(0x1fc3dc, g.w(0x1fc3dc) + 1);
    if (g.w(0x1fc3dc) === 0) {
      g.setw(0x1fc3e0, -g.w(0x1fc3e0));
      fn9cb2a(g, g.d(0x1fc3dc) >> 16, g.d(0x1fc3e2), 1);
      for (let c = 0; c < 3; c++) m.w16(fe(0) + 6 + c * 2, 0);
      return 1;
    }
  }
  g.setw(0x1fc3dc, g.w(0x1fc3dc) - 1);
  for (let i = 0; i < 256; i++) {
    for (let c = 0; c < 3; c++) m.w16(fe(i) + c * 2, m.u16(fe(i) + c * 2) + m.u16(fe(i) + 6 + c * 2));
  }
  return 1;
}

// FUN_00024921: n entries of `eax` through the gamma table 0x1e509c into `edx`
export function fn24921(g, eax, edx, ebx) {
  for (let i = 0; i < ebx * 3; i++) g.m.w8(edx + i, g.b(0x1e509c + g.m.u8(eax + i)));
}

// FUN_00082640: retrace wait, DAC <- fade state
function fn82640(g) {
  callPtr(g, 0xf4350);
  const dac = videoEnv(g).dac;
  for (let i = 0; i < 256; i++) for (let c = 0; c < 3; c++) dac[i * 3 + c] = (g.m.u16(fe(i) + c * 2) >> 7) & 0xff;
}

// FUN_000825e4: fade to black in 15 steps and wait for it (AH: unused speed); frame-stepped
// (src/game/flow.js), fn825e4 runs it to the end
export function* fn825e4Frames(g, eax = 0) {
  fn9cb2a(g, 0xf, 0, 2);
  while (fn9cdf7(g) & 0xffff) {
    yield 'retrace';
    callPtr(g, 0xf4350);
    fn82640(g);
  }
}
export const fn825e4 = (g, eax = 0) => drive(fn825e4Frames(g, eax));

// FUN_0008259c: gamma-correct palette `esi` into 0x1c48f2 and start a 15-step fade to it
export function fn8259c(g, esi, eax = 0) {
  fn24921(g, esi, S(0x1c48f2), 0x100);
  fn9cb2a(g, 0xf, S(0x1c48f2), 1);
  g.setb(0xff30a, 1);
}

// FUN_00082505: like FUN_0008259c, but waits until the fade is done (frame-stepped)
export function* fn82505Frames(g, esi, eax = 0) {
  fn24921(g, esi, S(0x1c48f2), 0x100);
  fn9cb2a(g, 0xf, S(0x1c48f2), 1);
  while (fn9cdf7(g) & 0xffff) {
    yield 'retrace';
    callPtr(g, 0xf4350);
    fn82640(g);
  }
}
export const fn82505 = (g, esi, eax = 0) => drive(fn82505Frames(g, esi, eax));

// FUN_0008269d: after a retrace, the DAC and the fade state (FUN_0009ca8a) from 0x1b37f0
export function fn8269d(g) {
  callPtr(g, 0xf4350);
  dacWrite(g, S(0x1b37f0), 0x300);
  fn9ca8a(g, S(0x1b37f0));
}

// FUN_00082682: working palette 0x1b37f0 = black, DAC and fade state from it, fade state cleared
export function fn82682(g) {
  g.m.fill(S(0x1b37f0), 0x300, 0);
  fn8269d(g);
  fn9ca0c(g);
}

// FUN_000824a7 (retrace calibration, environment input): screen-vesa.js
export const fn824a7 = (g) => vesa.fn824a7(g);

// FUN_00056359: read the DAC into 0x1b37f0 (INT 10h/1017h), calibrate, fade out
export function fn56359(g) {
  g.m.set(S(0x1b37f0), videoEnv(g).dac);
  fn824a7(g);
  fn825e4(g, 0x400);
}

// --- small level-start functions -------------------------------------------------------------

// FUN_000485ad: wait for `cx` retraces
export function fn485ad(g, ecx) {
  do {
    ecx &= 0x3ff;
    callPtr(g, 0xf4350);
    callPtr(g, 0xf4340);
    ecx = (ecx - 1) >>> 0;
  } while (ecx !== 0);
}

// FUN_000814bc: VGA palette from SPRITES.RSC (only when [0x1d59ce] = 0)
export function fn814bc(g) {
  if (g.b(0x1d59ce) !== 0) return;
  if (g.b(0xff352) !== 0) { fn821f4(g); return; }
  g.unsupported(0x814d4, 'VGA palette from SPRITES.RSC');
}

// FUN_000458e3
export function fn458e3(g) {
  loadFile(g, S(0x134630), S(0x12138c), 3);
  g.setd(0x129dc9, 0);
  g.setd(0x129dc5, 0);
  g.setd(0x129d90, 0);
  for (const a of [0x129daf, 0x129dae, 0x129db0, 0x129db1, 0x129db2]) g.setb(a, 0); // FUN_00044269
}

// FUN_000821f4: the SVGA palette file into 0x1b37f0
export function fn821f4(g) {
  g.setb(0xff31e, 1);
  loadFile(g, S(0x1d59dd), S(0x1b37f0), 3);
  g.setb(0xff31e, 0);
}

// FUN_0001a33d: 20 rows of 0x13,0,0 + the 60 bytes from palette `esi`+0x1ef (0x1dfc96..)
export function fn1a33d(g, esi = S(0x1b3af0)) {
  const m = g.m;
  m.copy(S(0x1dfc96), esi + 0x1ef, 0x3c);
  let src = S(0x1dfc96);
  let dst = S(0x1dfcd5);
  for (let r = 0; r < 0x14; r++) {
    m.w8(dst, 0x13); m.w8(dst + 1, 0); m.w8(dst + 2, 0);
    dst += 3;
    for (let i = 0; i < 0x3c; i++) m.w8(dst++, m.u8(src++)); // overlapping MOVSB
    src += 3;
  }
}

// FUN_0002c4d0: brightness tables 0x121106 / 0x121206 from palette `esi`
export function fn2c4d0(g, esi) {
  const m = g.m;
  for (let i = 0; i < 256; i++, esi += 3) {
    const r = m.u8(esi), gg = m.u8(esi + 1), b = m.u8(esi + 2);
    g.setb(0x121106 + i, ((Math.floor((2 * r + 3 * gg + b) / 6) >>> 2) & 0xf) + 0x30);
    g.setb(0x121206 + i, ((Math.floor((2 * r + gg + b) / 4) >>> 2) & 0xf) + 0x50);
  }
}

// FUN_0005f4c1: palette index nearest to entry `eax` brightened by `bl` (searches 1..255)
function fn5f4c1(g, eax, ebx) {
  const m = g.m;
  g.setd(0xf4138, 5);
  const p = S(0x1b3af0) + (eax & 0xff) * 3;
  const r = m.u8(p), gg = m.u8(p + 1), b = m.u8(p + 2);
  g.setb(0x138dd8, r); g.setb(0x138dda, gg); g.setb(0x138dd9, b);
  const bl = ebx & 0xff;
  const lim = (v) => { const a = (bl + v) & 0xff; return a > 0x3f ? 0x3f : a; };
  g.setb(0x138ddb, lim(r)); g.setb(0x138ddc, lim(gg)); g.setb(0x138ddd, lim(b));
  const sh = (v) => (v >> 3) || 1;
  g.setb(0x138dde, sh(r)); g.setb(0x138ddf, sh(gg)); g.setb(0x138de0, sh(b));
  let esi = S(0x1b3af3);
  let ch = 0;
  let ebp = 0xffffffff;
  const comp = [[0, 0x138dd8, 0x138ddb, 0x138dde], [1, 0x138dda, 0x138ddc, 0x138ddf], [2, 0x138dd9, 0x138ddd, 0x138de0]];
  for (let dl = 0; dl < 255; dl++, esi += 3) {
    let sum = 0;
    let bx = 0;
    for (const [o, base, tgt, wgt] of comp) {
      const c = m.u8(esi + o);
      sum = (sum + s8((c - g.b(base)) & 0xff)) & 0xffff;
      let al = (g.b(tgt) - c) & 0xff;
      if (al & 0x80) al = (-al) & 0xff;
      bx = (bx + al * g.b(wgt)) & 0xffff;
    }
    g.setw(0x138dd4, sum);
    if (bx < ebp && !(sum & 0x8000)) { ch = dl; ebp = bx; }
  }
  return (ch + 1) & 0xff;
}

// FUN_0005f74e: 8 brightened colour maps of the palette 0x1b3af0 at 0xd1b74
export function fn5f74e(g) {
  let edi = 0xd1b74;
  let ebx = 1;
  for (let k = 0; k < 8; k++, ebx += 2) {
    for (let i = 0; i < 0x100; i++) g.setb(edi++, fn5f4c1(g, i, ebx));
  }
}

// FUN_00085a18: list of the map cells with terrain 9, 0x27 or 0x2a at 0x10d65f
export function fn85a18(g) {
  g.m.fill(S(0x10d65f), 0x8000, 0);
  let esi = S(0x10d65f);
  g.setw(0x11565f, 0);
  for (let bx = (g.w(0xf690e) - 1) & 0xffff; ; ) {
    let eax = (g.w(0xf690c) - 1) & 0xffff;
    for (;;) {
      g.setw(0xf3e93, eax);
      g.setw(0xf3e95, bx);
      const ebp = (0x80 * bx) & 0xffff; // MUL BX: AX only
      const al = g.b(0xfa910 + ebp + eax) & 0x7f;
      if (al === 9 || al === 0x27 || al === 0x2a) {
        g.m.w8(esi, g.w(0xf3e93) & 0xff);
        g.m.w8(esi + 1, g.w(0xf3e95) & 0xff);
        esi += 2;
        g.setw(0x11565f, g.w(0x11565f) + 1);
        if (g.sw(0x11565f) >= 0x3fff) return;
      }
      eax = (eax - 1) | 0;
      if (eax < 0) break;
    }
    bx = (bx - 1) | 0;
    if (bx < 0) break;
  }
}

// FUN_00011a52: open/close test of `name` in directory `dir`; returns the handle or -1
function fn11a52(g, name, dir) {
  strcpy(g.m, S(0x1de91c), name);
  selectDir(g, dir);
  g.setd(0x1dec24, 1); // FUN_00011aae
  g.setd(0x1dec24, 0);
  const d = dos(g);
  const h = d.open(String.fromCharCode(...g.m.get(name, 128)).split('\0')[0]);
  if (h !== -1) {
    // Watcom open/close keep the handle's mode word in the table at [0x143f4c] (FUN_000a9a23)
    const mode = (v) => { if (h <= g.d(0x143ef8)) g.m.w32(g.d(0x143f4c) + h * 4, v); };
    mode(0x4041);
    d.close(h);
    mode(0x4000);
  }
  return h;
}

// FUN_00093df3: main.pac must be readable
export function fn93df3(g) {
  if ((fn11a52(g, S(0x1dc9c6), 3) & 0xffff) === 0xffff) {
    g.unsupported(0x93e0a, 'main.pac not found (error exit)');
    return;
  }
  g.setb(0x1dccdd, 1);
}

// FUN_00012441: only acts when [0x1deb68] = 1
export function fn12441(g) {
  if (g.d(0x1deb68) === 1) g.unsupported(0x12462, 'INT 2Fh query ([0x1deb68] = 1)');
}

// FUN_00012357: free space on the CD drive (INT 21h/36h through int386; results on the stack)
export function fn12357(g) {
  const dl = (toupper(g.b(0x115eb8)) - 0x40) & 0xff;
  const f = g.env.diskFree || ((d) => (d === 4 ? { ax: 1, bx: 0, cx: 2048 } : { ax: 127, bx: 4031, cx: 512 }));
  const r = f(dl);
  if ((r.ax & 0xffff) === 0 || (r.bx & 0xffff) === 0 || (r.cx & 0xffff) === 0) return;
  g.unsupported(0x123b0, 'free disk space on the CD drive (error exit)');
}

// --- mouse -----------------------------------------------------------------------------------

// FUN_0006f339: INT 33h (BIOS byte 0x449 is set to 3 around the call and restored)
export function fn6f339(g, eax, ecx = 0, edx = 0, ebx = 0) {
  return int33(g, { eax, ebx, ecx, edx });
}

// FUN_00064417: probe the serial ports listed at 0xf3da5; with [0x10d2a6] set no message is shown
function fn64417(g) {
  let esi = 0xf3da5;
  for (let ecx = 1; ecx < 5; ecx++) {
    const dx = g.w(esi);
    esi += 2;
    if (dx === 0xffff) { msg64(g); continue; }
    const al = portIn(g, (dx & 0xff00) | ((dx + 2) & 0xff));
    msg64(g); // every outcome ends in FUN_0006449a
    void al;
  }
}
function msg64(g) { if (g.b(0x10d2a6) === 0) g.unsupported(0x644a3, 'serial port message'); }
function portIn(g, port) { const f = g.env.video && g.env.video.portIn; return f ? f(port) & 0xff : 0; }

// FUN_0006edc0: set the mouse position (AX, BX in screen units)
function fn6edc0(g, ax, bx) {
  if (g.b(0xfe978) === 0) return;
  g.setw(0xf3cdb, ax);
  g.setw(0xf3cdd, bx);
  let cx = (ax << 3) & 0xffff;
  let dx = (bx << 3) & 0xffff;
  if (g.b(0xff352) === 2) { cx >>= 1; dx >>= 1; }
  fn6f339(g, 4, cx, dx);
}

// FUN_0006ec4c: mouse set-up (driver detected earlier: [0xfe978] != 0); returns true (CLC)
export function fn6ec4c(g) {
  g.setb(0xfe97b, 0);
  if (g.b(0xfe978) === 0) {
    // driver reset (INT 33h/0) with the BIOS mode byte 0x449 set to 3 around the call
    const r = fn6f339(g, 0);
    if ((r.eax | 0) === 0) return false; // no driver (STC)
    g.setb(0xff35a, r.ebx & 0xff);
    g.setb(0xfe978, r.ebx & 0xff);
    g.setb(0x1d5a2a, 0);
    const t = fn6f339(g, 0x24); // driver version, type CH, IRQ CL
    g.setb(0x1c4c8e, (t.ecx >>> 8) & 0xff);
    g.setb(0x1c4c8d, t.ecx & 0xff);
    const cl = t.ecx & 0xff;
    if (((cl << 24) >> 24) < 0x10) {
      g.setb(0x10d52e + (cl & 0xf), 0xff);
      if (g.b(0x10d52e + g.b(0x1363c7)) !== 0 && g.b(0x1363e4) === 0) g.unsupported(0x6ecd4, 'serial mouse set-up (FUN_0005091e)');
    }
  }
  g.setb(0x10d2a6, 1);
  fn64417(g);
  g.setb(0xff355, 0);
  g.setb(0x67156, 0); // a byte in the code object (self-modifying code)
  fn6f339(g, 2);
  fn6f339(g, 7, 0, 0x9f8);
  fn6f339(g, 8, 0, 0x638);
  fn6edc0(g, 0x98, 0x5c);
  fn6f339(g, 0xf, 2, 2);
  fn6f339(g, 0x13, 0, 0x5000);
  if (g.b(0x1d5a2a) === 0) {
    fn6f339(g, 0xc, 0x7f, S(0x11ec3)); // event handler 0x11ec3, all events
    g.setd(0xf41c8, 0);
    g.setw(0xf3f3d, 0);
    g.setb(0xff375, 0);
    g.setb(0x1d5a2a, 1);
  }
  g.setb(0x10d361, 0);
  return true;
}

// --- VGA video-table targets -----------------------------------------------------------------
// Video memory and the VGA registers go to the environment's model (src/game/vga.js) when there
// is one (g.env.video.vga); the game-memory effects are the same with or without it.

// port writes / reads of the translated code (no model: nothing, reads answer 0)
export function vgaOut(g, port, v, size = 1) { const m = vgaOf(g); if (m) m.out(port, v, size); }
export function vgaIn(g, port) { const m = vgaOf(g); return m ? m.in(port) : 0; }
// MOV DX,idx; MOV AL,i; OUT DX,AL; INC DX; IN AL,DX; AL = f(AL); OUT DX,AL
function vgaModify(g, port, i, f) {
  const m = vgaOf(g);
  if (!m) return;
  m.out(port, i);
  m.out(port + 1, f(m.in(port + 1)));
}
export const mapMask = (g, v) => vgaOut(g, 0x3c4, (v << 8) | 2, 2); // MOV AL,2; MOV AH,v; OUT DX,AX

// FUN_00081513 ([0xf436c] in VGA): write mode 0, set/reset off, no rotation, all bits
export function fn81513(g) {
  vgaModify(g, 0x3ce, 5, (al) => al & 0xf0);
  vgaOut(g, 0x3ce, 0x0001, 2);
  vgaOut(g, 0x3ce, 0x0003, 2);
  vgaOut(g, 0x3ce, 0xff08, 2);
}

// FUN_0008161e: write mode 1 (latch copies)
export const fn8161e = (g) => vgaModify(g, 0x3ce, 5, (al) => (al & 0xf0) | 1);

// FUN_0008185e: fill the draw page with colour 3 (all planes, 0x4010 bytes)
export function fn8185e(g) {
  const edi = g.w(0xf3d89) << 4;
  callPtr(g, 0xf436c);
  const m = vgaOf(g);
  if (!m) return;
  mapMask(g, 0xf);
  for (let i = 0; i < 0x4010; i++) m.write8(edi + i, 3);
}

// FUN_00081056: VGA mouse pointer (restore the background, save it at AX,BX); the pixels move
// between the display page and the save area 0xa8030 with latch copies (write mode 1)
function fn81056(g, eax = 0, ebx = 0) {
  if (g.b(0x10d361) !== 0) return;
  const m = vgaOf(g);
  mapMask(g, 0xf);
  vgaModify(g, 0x3ce, 5, (al) => (al & 0xfd) | 1);
  const ax = eax & 0xffff, bx = ebx & 0xffff;
  const same = () => ax === g.w(0xf3da1) && bx === g.w(0xf3da3);
  if (g.b(0xfe976) !== 0 && !same()) {
    if (m) { // restore: 0xa8030 -> [0xf4000], 5 bytes per row
      let esi = 0xa8030, edi = g.d(0xf4000);
      for (let n = g.b(0xfe977); n > 0; n--, esi += 5, edi += 0x52) {
        for (let k = 0; k < 5; k++) { m.read8(esi + k); m.write8(edi + k, ebx & 0xff); }
      }
    }
    g.setb(0xfe976, 0);
  }
  if (g.b(0xfe976) !== 0 && same()) return;
  if (g.b(0xfe974) === 0) return;
  const x = ax & 0x8000 ? 0 : ax;
  const y = bx & 0x8000 ? 0 : bx;
  g.setw(0xf3da1, x);
  g.setw(0xf3da3, y);
  const esi = ((s16(x) >> 2) + g.d(0xd0208 + y * 4) + (g.w(0xf3d85) << 4)) >>> 0;
  g.setd(0xf4000, esi);
  let cl = 0x10;
  if (y >= 0xb8) {
    cl -= y - 0xb8;
    if (cl <= 0) return;
  }
  g.setb(0xfe977, cl);
  if (m) { // save: the display page -> 0xa8030
    let s = esi, d = 0xa8030;
    for (let n = cl; n > 0; n--, s += 0x52, d += 5) {
      for (let k = 0; k < 5; k++) { m.read8(s + k); m.write8(d + k, ebx & 0xff); }
    }
  }
  g.setb(0xfe976, 1);
}

// FUN_00081804: swap the display/draw page words and show the new display page (CRTC start)
function fn81804(g) {
  const ax = g.w(0xf3d89);
  const dx = g.w(0xf3d85);
  g.setw(0xf3d85, ax);
  g.setw(0xf3d89, dx);
  g.setd(0xf4114, dx << 4);
  vgaOut(g, 0x3d4, ((((ax & 0xff0) >> 4) & 0xff) << 8) | 0xc, 2);
  const ah = (((g.b(0xf3d41) & 0x18) >> 3) + ((g.w(0xf3d85) & 0xf) << 4)) & 0xff;
  vgaOut(g, 0x3d4, (ah << 8) | 0xd, 2);
}

// FUN_00080f5c: mouse pointer animation (only with [0xfe974] set)
// (frame counter 0x1d59ea, then the pointer at the display page: background FUN_00081056 and
// sprite [0xf42ec] with the full-screen clip)
function fn80f5c(g) {
  if (g.b(0x10d361) !== 0 || g.b(0xfe974) === 0) return;
  g.setb(0x1d59ea, (g.b(0x1d59ea) + 1) & 7);
  const { ax, bx } = pointerSprite(g); // FUN_00080dbb
  const saved = [g.w(0xf3d89), g.d(0x131365), g.d(0xf4114), g.w(0xf4104), g.w(0xf4108)];
  const dx = g.w(0xf3d85);
  g.setw(0xf3d89, dx);
  g.setd(0xf4114, dx << 4);
  g.setd(0x131365, g.d(0x131369));
  g.setw(0xf4104, 0x140);
  g.setw(0xf4108, 0xc8);
  if (g.b(0x1c51b9) !== 1 && g.b(0xff20e) !== 0 && g.b(0xff352) !== 0) {
    g.setw(0xf4104, 0x280);
    g.setw(0xf4108, g.d(0xf412c));
  }
  callPtr(g, 0xf433c, ax, bx);
  callPtr(g, 0xf42ec, ax, bx, g.d(0x1d59eb));
  g.setw(0xf4108, saved[4]); g.setw(0xf4104, saved[3]); g.setd(0xf4114, saved[2]); g.setd(0x131365, saved[1]);
  g.setw(0xf3d89, saved[0]);
  g.m.copy(S(0xd0018), S(0x138eb2), 0x10); // FUN_0005f39e
}

// FUN_00081712: VGA swap_wait (flip pages, redraw the pointer, wait for the next tick)
// the presenting half of FUN_00081712 (before its tick wait): flip, pel panning, the pointer's
// save-under and its drawing; false when a code check stops the game
export function vgaPresent(g) {
  const saved = g.b(0xfe974);
  g.setb(0xfe974, 0);
  fn81804(g);
  // the retrace waits (ports), then the pixel panning: attribute register 0x13 = [0xf3d41] * 2
  // (0 while the word [0xf3d3f] is 0), and the palette access bit back on
  vgaIn(g, 0x3da);
  vgaOut(g, 0x3c0, 0x33);
  vgaOut(g, 0x3c0, g.w(0xf3d3f) === 0 ? 0 : (g.b(0xf3d41) << 1) & 0xff);
  vgaIn(g, 0x3da);
  vgaOut(g, 0x3c0, 0x20);
  g.setb(0xfe974, saved);
  callPtr(g, 0xf433c, 0, 0xfffffd44);
  g.setb(0xfe976, 0);
  callPtr(g, 0xf4360);
  // the end words of the sprite list (0xf55f8) and of the chain records (0xf68ba) hold 0x2084: a producer that wrote past its end (the capacity test 0x49bba only guards the start of an object's
  // entries: a burning object adds six) overwrote one and the original dies here with its fatal error (VGA mode only: the SVGA swap wait 0x816a4 has no such check)
  // [oracle: tests/unit/displaygates.test.js sprite_list_full_vga_crash]. EAX = 0 and EBX = 0xfffffd44 are the swap's own values (0x8178e / 0x81792); the others are what the pointer routines left.
  const regs = { eax: 0, ebx: 0xfffffd44, ecx: null, edx: null, esi: null, edi: null, ebp: null, esp: null };
  if (g.w(0xf55f8) !== 0x2084) return g.crash({ entry: 0x645e1, where: 'swap_wait code check 0xf55f8: the sprite list overran its end word (JMP 0x645e1 at 0x817b6)', regs });
  if (g.w(0xf68ba) !== 0x2084) return g.crash({ entry: 0x6462b, where: 'swap_wait code check 0xf68ba: the chain records overran their end word (JMP 0x6462b at 0x817c6)', regs });
  return true;
}

function fn81712(g, eax = 0) {
  if (!vgaPresent(g)) return;
  const al = (eax & 0xff) || 1;
  g.setb(0x1d62f9, 1);
  g.setb(0x1d62f9, 0);
  timePoint(g, 0x817f1); // a recorded environment: the ticks up to the end of the wait
  if (g.env.frame) { // frame-driven environment: the 70 Hz ISR runs at the frame waits
    for (let n = 0; al >= g.b(0xfe96a); n++) {
      if (n === 1000) { g.unsupported(0x817e9, 'swap wait: the timer does not advance'); return; }
      envFrame(g);
    }
  } else if (al >= g.b(0xfe96a)) { // the 70 Hz ISR advances [0xfe96a] while the original waits
    const t = videoEnv(g).swapTicks;
    g.setb(0xfe96a, t !== undefined ? t : al + 1);
  }
  g.setb(0xfe96d, g.b(0xfe96a));
  g.setb(0xfe96a, 0);
}

// FUN_00081649: copy 0x4010 bytes between the VGA pages (latch copy, all planes)
function fn81649(g, esi, edi) {
  const vid = (a) => a >= 0xa0000 && a + 0x4010 <= 0xc0000;
  if (!vid(esi) || !vid(edi)) { g.unsupported(0x8165d, 'page copy outside video memory'); return; }
  const m = vgaOf(g);
  mapMask(g, 0xf);
  fn8161e(g);
  if (m) for (let i = 0; i < 0x4010; i++) { m.read8(esi + i); m.write8(edi + i, 0); }
}

// FUN_0008162e: copy the display page to the draw page through [0xf4344]
export function fn8162e(g) {
  callPtr(g, 0xf4344, g.w(0xf3d85) << 4, g.w(0xf3d89) << 4);
}

// CALLF 0xbec25 (FUN_000bec25): the video memory speed probe. It times REP MOVSD over 200
// dwords of the second page onto themselves (after CALL [0xf436c]); the timing is the
// environment's (env.boot.videoSpeed), the copy itself rewrites those bytes through the
// current registers (read map, map mask).
export function videoSpeedProbe(g) {
  callPtr(g, 0xf436c);
  const m = vgaOf(g);
  if (m) {
    for (let i = 0; i < 0xc8 * 4; i += 4) {
      const b = [0, 1, 2, 3].map((k) => m.read8(0xa4020 + i + k));
      for (let k = 0; k < 4; k++) m.write8(0xa4020 + i + k, b[k]);
    }
  }
  return (g.env.boot || {}).videoSpeed ?? 0;
}

// FUN_0007f7d4: search the 4 bytes BH,BL,DH,DL from `esi` ([0xf3ff0] positions)
function find4(g, esi, bx, dx) {
  const m = g.m;
  const want = [bx >> 8, bx & 0xff, dx >> 8, dx & 0xff];
  let ecx = g.d(0xf3ff0);
  do {
    let k = 0;
    while (k < 4 && m.u8(esi + k) === want[k]) k++;
    if (k === 4) return { found: true, esi: esi + 4 };
    esi++;
    ecx = (ecx - 1) >>> 0;
  } while (ecx !== 0);
  return { found: false, esi };
}

// FUN_0007f78d: one 320-byte line into 0x13c5b2 (ByteRun1 when [0x13c5b1] != 0)
function fn7f78d(g, esi) {
  const m = g.m;
  let edi = S(0x13c5b2);
  if (g.b(0x13c5b1) === 0) {
    m.copy(edi, esi, 0x140);
    return esi + 0x140;
  }
  let bp = 0x140;
  do {
    let al = m.u8(esi++);
    if (!(al & 0x80)) {
      const cl = (al + 1) & 0xff;
      bp = (bp - cl) & 0xffff;
      for (let i = 0; i < cl; i++) m.w8(edi++, m.u8(esi++));
    } else {
      const cl = ((-al & 0xff) + 1) & 0xff;
      bp = (bp - cl) & 0xffff;
      al = m.u8(esi++);
      for (let i = 0; i < cl; i++) m.w8(edi++, al);
    }
  } while (bp !== 0);
  return esi;
}

// FUN_0007f630: IFF picture (PBM or ILBM, 320x200) at `esi`: palette (6-bit) to `edi`, rows
// decoded through 0x13c5b2 to the draw page. false = not an IFF picture (STC)
export function fn7f630(g, esi, edi) {
  const m = g.m;
  let r = find4(g, esi, 0x464f, 0x524d); // FORM
  if (!r.found) return false;
  esi = r.esi;
  g.setb(0x13c5b1, 0);
  g.setb(0x13c5b0, 0);
  r = find4(g, esi, 0x5042, 0x4d20); // PBM
  if (r.found) esi = r.esi;
  else {
    r = find4(g, esi, 0x494c, 0x424d); // ILBM
    if (!r.found) return false;
    esi = r.esi;
    g.setb(0x13c5b0, 1);
  }
  r = find4(g, esi, 0x424d, 0x4844); // BMHD
  if (!r.found) return false;
  esi = r.esi;
  g.setb(0x13c5b1, m.u8(esi + 0xe));
  r = find4(g, esi, 0x434d, 0x4150); // CMAP
  if (!r.found) return false;
  esi = r.esi + 4;
  for (let i = 0; i < 0x300; i++) m.w8(edi + i, m.u8(esi + i) >> 2);
  esi += 0x300;
  r = find4(g, esi, 0x424f, 0x4459); // BODY
  if (!r.found) return false;
  esi = r.esi + 4;
  let vid = g.w(0xf3d89) << 4;
  callPtr(g, 0xf436c);
  const v = vgaOf(g);
  const line = S(0x13c5b2);
  if (g.b(0x13c5b0) === 0) { // 0x7f6e6: chunky rows, the map mask cycles per pixel
    for (let row = 0; row < 0xc8; row++) {
      esi = fn7f78d(g, esi);
      if (v) {
        let mask = 1;
        for (let x = 0; x < 0x140; x++) {
          mapMask(g, mask);
          v.write8(vid, m.u8(line + x));
          mask <<= 1;
          if (mask >= 0x10) { mask = 1; vid++; }
        }
        vid += 2;
      }
    }
  } else { // 0x7f720: 8 bit planes of 40 bytes per row, pixel = bits of planes 7..0
    mapMask(g, 1);
    let dl = 1;
    for (let row = 0; row < 0xc8; row++) {
      esi = fn7f78d(g, esi);
      if (!v) continue;
      for (let b = 0; b < 0x28; b++) {
        for (let cl = 7; cl >= 0; cl--) {
          let ah = 0;
          for (let p = 0x118; p >= 0; p -= 0x28) ah = ((ah << 1) | ((m.u8(line + b + p) >> cl) & 1)) & 0xff;
          v.write8(vid, ah);
          dl <<= 1;
          if (dl > 8) { dl = 1; vid++; }
          mapMask(g, dl);
        }
      }
      vid += 2;
    }
  }
  return true;
}

// FUN_00080ba9: tileset palette `edx` (IFF) into 0x1b37f0 and 0x1dc2b8; the picture to the draw
// page, then its 240 tiles (12 rows of 20, 16 x 16 pixels) by latch copies (MOVSB with write
// mode 1, all planes) to the tile cache at EDI = `edi` (4 bytes per tile row, 64 per tile); returns
// the next EDI. The cache starts at 0xa81f0 (FUN_00080b61) [static; oracle: planes at the first
// loop head of a VGA level]
function fn80ba9(g, edx, edi) {
  loadFile(g, edx, g.d(0xf4024), 3);
  if (!fn7f630(g, g.d(0xf4024), S(0x1b37f0))) { g.unsupported(0x80bce, 'tileset picture is not IFF (error exit)'); return edi; }
  g.m.copy(S(0x1dc2b8), S(0x1b37f0), 0x300);
  fn8161e(g);
  mapMask(g, 0xf);
  const v = vgaOf(g);
  const page = g.w(0xf3d89) << 4;
  for (let dh = 0; dh < 0xc; dh++) {
    for (let dl = 0; dl < 0x14; dl++) {
      let esi = page + dh * (0x14 * 4 + 0x4d0 + 0) + dl * 4; // the row group steps: ADD ESI,4 per tile, then 0x4d0
      if (v) {
        for (let r = 0; r < 0x10; r++) {
          for (let k = 0; k < 4; k++) { v.read8(esi + k); v.write8(edi + k, 0); }
          edi += 4;
          esi += 0x52; // 4 bytes copied + ADD ESI,0x4e
        }
      } else edi += 0x40;
    }
  }
  return edi;
}

// FUN_00080b61: VGA [0xf4334]: tileset pictures into video memory
function fn80b61(g) {
  if (g.b(0xf68f0) === 0) loadMap(g);
  allocTemp(g, 0x10d0);
  let edi = 0xa81f0; // MOV EDI,0xa81f; SHL EDI,4
  g.setb(0xff31e, 1);
  edi = fn80ba9(g, S(0xf68f0), edi);
  fn80ba9(g, S(0xf68fe), edi);
  freeTemp(g);
  g.setb(0x1d59ce, 1);
}

// FUN_0008221e: SVGA [0xf4334]: the level's block file into [0xf4188]
function fn8221e(g) {
  g.setb(0xff31e, 1);
  loadFile(g, S(0x1d59d0), g.d(0xf4188), 3);
  g.setb(0xff31e, 0);
  g.setb(0x1d59ce, 0);
}

// row handlers of FUN_0005a9cd (table 0xf44cc, indexed by the row type byte * 2): `n` bytes from
// `esi` to video memory at `edi`; transparent ones skip 0, the remapped ones go through the table
// 0xd0008 unless [0x138db6] is set
const ROW_HANDLERS = {
  0: 'copy', // 0x5acd0: REP MOVSW
  2: 'transparent', // 0x5ac6e
  4: 'remap', // 0x5aca2 (with [0x138db6]: 0x5acd0)
  6: 'transparentRemap', // 0x5ac2d (with [0x138db6]: 0x5ac6e)
};
function spriteRow(g, v, kind, esi, edi, n) {
  const m = g.m;
  const remap = g.b(0x138db6) === 0;
  if (kind === 'remap' && !remap) kind = 'copy';
  if (kind === 'transparentRemap' && !remap) kind = 'transparent';
  for (let i = 0; i < n; i++) {
    const al = m.u8(esi + i);
    if (kind === 'copy') v.write8(edi + i, al);
    else if (kind === 'remap') v.write8(edi + i, g.b(0xd0008 + al));
    else if (al !== 0) v.write8(edi + i, kind === 'transparent' ? al : g.b(0xd0008 + al));
  }
}

// JMP to a video entry translated in another module (addVideoTarget)
function jumpTo(g, addr, ...args) {
  const f = videoTargets().get(addr);
  if (!f) { g.unsupported(addr, `video entry 0x${addr.toString(16)}`); return; }
  f(g, ...args);
}

// FUN_0005a9cd: VGA sprite `cx` at AX,BX in the clip window [0xf40fc..0xf4104) x
// [0xf4100..0xf4108): planar, one pass per plane, rows of the sprite's row types
function fn5a9cd(g, eax, ebx, ecx) {
  const m = g.m;
  let ax = eax & 0xffff;
  let bx = ebx & 0xffff;
  const cx = ecx & 0xffff;
  g.setw(0x138da4, ax);
  g.setw(0x138da6, bx);
  g.setw(0x138da8, cx);
  g.setw(0x138daa, g.w(0xf4104));
  g.setw(0x138dac, g.w(0xf4108));
  g.setw(0x138dae, g.w(0xf40fc));
  g.setw(0x138db0, g.w(0xf4100));
  if (cx >= 0x1c2a) return g.crash({ entry: 0x64675, where: `sprite ${cx} out of range (CALL 0x64675 at 0x5aa1a)`, regs: { eax: null, ebx: null, ecx: cx, edx: null, esi: null, edi: null, ebp: null, esp: null } }); // [static]
  if (g.b(0xff324) !== 0) { jumpTo(g, 0x5b2a6, eax, ebx, cx); return; } // JNZ 0x5b2a6 (the silhouette, vgadraw.js)
  loadSprite(g, cx);
  ax = (ax + g.w(0xf3d41)) & 0xffff;
  callPtr(g, 0xf436c);
  g.setd(0xf3fd0, 0);
  g.setd(0xf3fd4, 0);
  g.setw(0xd0528, ax);
  let edi = ((g.w(0xf3d89) << 4) + (s16(ax) >> 2)) >>> 0;
  let esi = g.d(0x19cd68 + cx * 4);
  let rows = m.u8(esi);
  let ch = m.u8(esi + 1);
  esi += 2;
  let ebp = esi;
  esi = ((esi + rows + 3) & ~3) >>> 0;
  const xlow = ax & 0xff;
  // bottom clip: rows below [0xf4108] are skipped at the end of each plane
  let dx = s16((g.w(0xf4108) - rows - bx) & 0xffff);
  if (dx <= 0) {
    rows = (rows + dx) & 0xffff;
    if (rows === 0 || (rows & 0x8000)) return;
    g.setd(0xf3fd0, (Math.imul(ch << 1, -dx & 0xffff)) & 0xffff);
  }
  // top clip: rows above [0xf4100] are skipped at the start (and at each plane's end)
  if (s16(bx) < g.sw(0xf4100)) {
    const above = (s16(bx) - g.d(0xf4100)) | 0; // negative
    ebp = (ebp - above) >>> 0;
    rows = (rows + above) & 0xffff;
    if (s16(rows) <= 0) return;
    const skip = Math.imul(ch << 1, (-above) & 0xffff) & 0xffff;
    g.setd(0xf3fd0, (g.d(0xf3fd0) + skip) >>> 0);
    esi = (esi + skip) >>> 0;
    bx = g.d(0xf4100) & 0xffff;
  }
  // right / left clip in units of 8 pixels (2 bytes per plane row)
  const right = s16((((((ch << 3) + g.w(0xd0528)) & 0xffff) & 0xfff8) - g.w(0xf4104)) & 0xffff);
  if (right > 0) {
    if (g.sw(0xd0528) >= g.sw(0xf4104)) return;
    const units = (right & 0xff) >> 3;
    ch = (ch - units) & 0xff;
    if (ch === 0 || (ch & 0x80)) return;
    g.setd(0xf3fd4, (((right & 0xff00) | units) << 1) & 0xffff);
  } else if (g.sw(0xd0528) < 0) {
    let e = g.sw(0xd0528);
    if (e <= -200) return;
    e = (-e) >>> 3;
    ch = (ch - (e & 0xff)) & 0xff;
    if (ch === 0 || (ch & 0x80)) return;
    e <<= 1;
    g.setd(0xf3fd4, e);
    esi = (esi + e) >>> 0;
    edi = (edi + e) >>> 0;
  }
  let mask = (1 << (xlow & 3)) & 0xff;
  g.setb(0xd6873, 1);
  g.setb(0xd6872, mask);
  edi = (edi + g.d(0xd0208 + bx * 4)) >>> 0;
  g.setb(0x138db2, ch);
  const v = vgaOf(g);
  const n = rows & 0xff; // DH = AL
  do { // 4 planes
    if (v) {
      mapMask(g, g.b(0xd6872));
      for (let r = 0; r < n; r++) {
        const t = m.u8(ebp + r);
        const kind = ROW_HANDLERS[t];
        if (kind === undefined) { g.unsupported(g.d(0xf44cc + t * 2) - D_CODE, `VGA sprite row type ${t}`); return; }
        spriteRow(g, v, kind, esi, edi + r * 0x52, ch * 2);
        esi = (esi + ch * 2 + g.d(0xf3fd4)) >>> 0;
      }
    } else esi = (esi + n * (ch * 2 + g.d(0xf3fd4))) >>> 0;
    mask = (g.b(0xd6872) << 1) & 0xff;
    if (s8(mask) > 8) { mask = 1; edi++; }
    g.setb(0xd6872, mask);
    esi = (esi + g.d(0xf3fd0)) >>> 0;
    g.setb(0xd6873, g.b(0xd6873) + 1);
  } while (g.sb(0xd6873) <= 4);
}

// FUN_0005ace1 ([0xf42f0] in VGA, and the interrupt-time pointer): a 16-pixel wide transparent
// sprite (4 bytes per plane row, remapped through 0xd0008) without clipping; other cases go to
// [0xf42ec] (FUN_0005a9cd)
export function fn5ace1(g, eax, ebx, ecx) {
  const m = g.m;
  const cx = ecx & 0xffff;
  if (cx >= 0x1c2a) return;
  if (g.b(0xff324) !== 0) { jumpTo(g, 0x5b2a6, eax, ebx, cx); return; }
  const ax = ((eax & 0xffff) + g.w(0xf3d41)) & 0xffff;
  const bx = ebx & 0xffff;
  if ((ax & 0x8000) || (bx & 0x8000) || s16((ax + 0x10) & 0xffff) > g.sw(0xf4104)) { callPtr(g, 0xf42ec, ax, bx, cx); return; }
  g.setw(0xf3d9d, ax);
  g.setw(0xf3d9f, cx);
  callPtr(g, 0xf436c);
  let edi = ((g.w(0xf3d89) << 4) + ((ax >> 2) & 0xffff)) >>> 0;
  let esi = g.d(0x19cd68 + cx * 4);
  const fallback = () => callPtr(g, 0xf42ec, g.w(0xf3d9d), bx, g.w(0xf3d9f)); // 0x5ae25
  if (esi === 0xffffffff || m.u8(esi + 1) !== 2) { fallback(); return; }
  const rows = m.u8(esi);
  esi = ((esi + 2 + rows + 3) & ~3) >>> 0;
  if (s16((bx + rows) & 0xffff) > g.sw(0xf4108)) { fallback(); return; }
  edi = (edi + g.d(0xd0208 + bx * 4)) >>> 0;
  let dl = (1 << (ax & 3)) & 0xff;
  g.setb(0xd6873, 1);
  const v = vgaOf(g);
  do {
    if (v) {
      mapMask(g, dl);
      for (let r = 0; r < rows; r++, esi += 4) {
        for (let k = 0; k < 4; k++) {
          const al = m.u8(esi + k);
          if (al !== 0) v.write8(edi + r * 0x52 + k, g.b(0xd0008 + al));
        }
      }
    } else esi += rows * 4;
    dl = (dl << 1) & 0xff;
    if (dl > 8) { dl = 1; edi++; }
    g.setb(0xd6873, g.b(0xd6873) + 1);
  } while (g.sb(0xd6873) <= 4);
}

const LOCAL_TARGETS = {
  0x69ae2: ret, // FUN_00069ae2: RET
  0x82445: envFrame, // FUN_00082445: VGA vertical retrace wait (ports; one frame of the environment)
  0x82476: envFrame, // FUN_00082476: SVGA vertical retrace wait (ports; one frame of the environment)
  0x814a5: envFrame, // FUN_000814a5: wait for a vertical retrace (ports; one frame)
  0x81513: fn81513,
  0x81056: fn81056,
  0x81712: fn81712,
  0x80f5c: fn80f5c,
  0x81649: fn81649,
  0x80b61: fn80b61,
  0x8221e: fn8221e,
  0x5a9cd: fn5a9cd,
  0x5ace1: fn5ace1,
};

// --- loading screen ------------------------------------------------------------------------

// FUN_0005da26: special characters; returns the sprite (CF) or null
const SPECIAL = [[0x84, 5, 0x13, 0x1902], [0x94, 5, 0x12, 0x1903], [0x81, 5, 0x14, 0x1904], [0x85, 5, 0x13, 0x1905],
  [0x83, 5, 0x12, 0x1912], [0x82, 5, 0xf, 0x1907], [0x8a, 5, 0xf, 0x1906], [0x88, 5, 0xe, 0x1908],
  [0x8b, 5, 0xe, 0x1909], [0x8c, 5, 0xa, 0x1913], [0x93, 5, 0x11, 0x190e], [0x96, 5, 0x14, 0x190d],
  [0xa3, 5, 0x13, 0x190c], [0xa0, 5, 0x13, 0x1910], [0xa1, 5, 9, 0x190a], [0xa2, 5, 0x12, 0x190f],
  [0x95, 5, 0x12, 0x190b], [0x97, 5, 0x14, 0x1914], [0x8e, 5, 0x13, 0x1902], [0x99, 5, 0x12, 0x1903],
  [0x9a, 5, 0x14, 0x1904], [0x80, 5, 0x10, 0x1911], [0x26, 0, 0x13, 0x1915]];
export function fn5da26(g, dl) {
  g.setd(0x1cce99, 0);
  g.setd(0x1d59bd, 3);
  const e = SPECIAL.find((x) => x[0] === dl);
  if (!e) return null;
  g.setd(0x1cce99, e[1]);
  g.setd(0x1d59bd, g.d(0x1d59bd) + e[2]);
  return e[3];
}

// font sprite of a plain character (0x18d8 + index), or null to skip it; 0x20 = space
function fontSprite(dl) {
  if (dl >= 0x41 && dl <= 0x5a) return 0x18d8 + dl - 0x41;
  if (dl >= 0x61 && dl <= 0x7a) return 0x18d8 + dl - 0x61;
  if (dl >= 0x30 && dl <= 0x39) return 0x18d8 + dl - 0x30 + 0x1a;
  const p = { 0x2e: 0x18fc, 0x2c: 0x18fd, 0x3f: 0x18fe, 0x22: 0x18ff, 0x3a: 0x1901 }[dl];
  return p === undefined ? null : p;
}
const fontWidth = (g, spr) => g.b(0x13cf9c + spr - 0x18d8);

// FUN_00089f60: pixel width of the text at `esi` (word, also in [0x13d787])
export function fn89f60(g, esi) {
  g.setw(0x13d787, 0);
  for (;;) {
    const dl = g.m.u8(esi++);
    let cx;
    if (fn5da26(g, dl) !== null) cx = 0x20;
    else if (s8(dl) <= 0) return g.w(0x13d787);
    else if (dl === 0x20) cx = 0xa;
    else {
      const spr = fontSprite(dl);
      if (spr === null) continue;
      cx = fontWidth(g, spr) + 3;
    }
    g.setw(0x13d787, g.w(0x13d787) + cx);
  }
}

// FUN_00089c6e: draw the text at `esi` from AX,BX through [0xf42ec]
export function fn89c6e(g, eax, ebx, esi) {
  g.setw(0x13d789, 0);
  for (;;) {
    const dl = g.m.u8(esi++);
    const sp = fn5da26(g, dl);
    if (sp !== null) {
      callPtr(g, 0xf42ec, eax, (ebx - g.d(0x1cce99)) >>> 0, sp);
      eax = (eax + g.d(0x1d59bd)) >>> 0;
      continue;
    }
    if (s8(dl) <= 0) return;
    if (dl === 0x20) { eax = (eax + 0xa) >>> 0; continue; }
    const spr = fontSprite(dl);
    if (spr === null) continue;
    callPtr(g, 0xf42ec, eax, ebx, (spr & 0xffff0000) | ((spr + g.w(0x13d789)) & 0xffff));
    eax = ((eax & 0xffff0000) | ((eax + 3) & 0xffff)) >>> 0;
    eax = (eax + fontWidth(g, spr)) >>> 0;
  }
}

// FUN_00043b70: is entry `edx` in main.pac or the language's wardata.pac? (size query only)
export function fn43b70(g, edx) {
  if (pacLoad(g, S(0x1dc9c6), 3, edx, 0) >= 0) return true;
  const lang = g.b(0x10d44b);
  const t = { 1: 0x107bbe, 2: 0x107bca, 3: 0x107bd7, 4: 0x107be4, 5: 0x107bf1 }[lang];
  if (!t) { g.unsupported(0x43bd1, `language ${lang}: EAX keeps the last compared value`); return false; }
  return pacLoad(g, S(t), 3, edx, 0) >= 0;
}

// FUN_00055c08: the loading picture `edx` (IFF): palette to 0x1b3af0, pixels to the draw page
export function fn55c08(g, edx) {
  allocTemp(g, 0x10d0);
  g.setb(0xff31e, 0);
  const dir = g.b(0x1d632e) !== 0 ? 8 : 3;
  if (!loadFile(g, edx, g.d(0xf4024), dir)) { g.unsupported(0x55c4f, 'loading picture missing (error exit)'); return; }
  if (!fn7f630(g, g.d(0xf4024), S(0x1b3af0))) { g.unsupported(0x55c66, 'loading picture is not IFF (error exit)'); return; }
  freeTemp(g);
}

// FUN_000807a4 / FUN_000807be: save the background of the loading picture's animated corner at
// 0x78,0x84 (FUN_0008081c -> [0x115669], 0xa8080; FUN_0008099e -> [0x1d6330], 0xa9080): 13 rows of
// 20 bytes of the draw page, latch copies (write mode 1, all planes)
export function savePointerBg(g, slot) {
  if (g.b(0x6593e) !== 0) return;
  const esi = (s16(0x78) >> 2) + g.d(0xd0208 + 0x84 * 4);
  g.setd(slot, esi);
  const v = vgaOf(g);
  if (!v) return;
  let s = (esi + (g.w(0xf3d89) << 4)) >>> 0;
  let d = slot === 0x115669 ? 0xa8080 : 0xa9080;
  fn8161e(g);
  mapMask(g, 0xf);
  for (let r = 0; r < 0xd; r++, s += 0x3e) {
    for (let k = 0; k < 0x14; k++, s++, d++) { v.read8(s); v.write8(d, 0); }
  }
}

// FUN_00069ab7: the 0xffffffff-terminated dword list 0xd05fc into 0x1b10b8
export function fn69ab7(g) {
  let esi = 0xd05fc;
  if (g.b(0xff352) !== 0) {
    vesa.fn82005(g);
    esi = 0xd07cc;
  }
  let edi = 0x1b10b8;
  let v;
  do {
    v = g.d(esi);
    g.setd(edi, v);
    esi += 4; edi += 4;
  } while (v !== 0xffffffff);
}

// FUN_00081d66: move the view by half a screen, clamped to the map
export function fn81d66(g) {
  const clamp = (a, lim, size) => {
    g.setd(a, (g.d(a) + size / 2) >>> 0);
    const eax = (g.d(a) + size) >>> 0;
    if ((eax & 0xffff) >= g.w(lim)) g.setd(a, (((eax & 0xffff0000) | g.w(lim)) - size) >>> 0); // MOV AX,[lim]
  };
  clamp(0xf3f60, 0xf3d17, 0x140);
  clamp(0xf3f64, 0xf3d19, 0xc8);
}

// FUN_00081c84: switch from SVGA to VGA for the loading screen and set up the VGA HUD
export function fn81c84(g) {
  if (g.b(0x115e6a) === 0) return;
  if (g.b(0xff352) === 0) return;
  timePoint(g, 0x81c9b); // the level clock stops: a recorded environment's ticks before it
  g.setb(0x1d5b05, 1);
  if (g.b(0xf3e93) === 0) fn825e4(g, 0x300);
  g.setb(0xfe974, 0);
  fn485ad(g, 3);
  // EAX = 0x300 after FUN_000825e4 (never a pointer x: the old save-under is restored)
  if (g.b(0xf3e93) === 0) callPtr(g, 0xf433c, 0x300, 0);
  else callPtr(g, 0xf433c);
  g.setb(0xfe976, 0);
  g.setb(0xff352, 0);
  g.setw(0xf4104, 0x110);
  g.setw(0xf4108, 0xb8);
  vesa.fn1abd9(g);
  callPtr(g, 0xf434c);
  vesa.fn81f2b(g);
  fn6ec4c(g);
  if (g.b(0xf3e93) === 0) {
    callPtr(g, 0xf4334);
    fn2d70e(g);
    fn35678(g);
    fn356a1(g);
    fn3581c(g);
    fn368b8(g);
    fn69ab7(g);
    fn81d66(g);
    timePoint(g, 0x81d36); // the level clock runs again
    g.setb(0x1d5b05, 0);
    fn8259c(g, S(0x1b3af0), 0x100);
  }
  g.setb(0xf3e93, 0);
  if (g.b(0xfe91e) === 0) g.setb(0xff36d, g.b(0x1d5b21));
}

// FUN_00069f5b: reload the menu sprite groups listed at 0x115e50
export function fn69f5b(g) {
  g.setb(0x10d4cc, 1);
  const saved = g.b(0xfe974);
  g.setb(0xfe974, 0);
  resetSpriteCache(g); // FUN_00069f8c
  for (let i = 0; i < 0x32; i++) g.setb(0x162d54 + i, 0);
  loadGroupList(g, S(0x115e50));
  g.setb(0x10d4cc, 0);
  g.setb(0xfe974, saved);
}

// FUN_00088eb2: the loading screen of level_load (single player, [0x13d771] set)
// frame-stepped: a yield per retrace of the fades (src/game/flow.js); the sync wrapper below drives it
export function* fn88eb2Frames(g) {
  const saved = g.b(0xff352);
  fn5f3c9(g);
  yield* fn825e4Frames(g, 0x300);
  fadeSequence(g, 0, 2);
  fn229b5(g);
  if (g.b(0x13898e) === 1) { // a saved game is loaded (front end Load Game): the teardown's picture
    IMPL.get(0x892cf)(g); // FUN_000892cf (src/game/subsys/leave.js levelTeardown)
    g.setb(0xff352, saved);
    return;
  }
  if (g.b(0x13d771) !== 0) {
    g.setb(0xfe974, 0);
    fn485ad(g, 3);
    if (g.b(0xfe976) === 0) callPtr(g, 0xf433c); // no saved pointer: AX, BX do not matter
    else {
      // a saved pointer (the level restarted from the game, Ctrl+R): AX = what FUN_000229b5
      // returned, its channel count [0x11de82] when the sound runs; only a different x is safe
      // to decide without BX (the old save-under is restored)
      const ax = g.d(0x11de82) & 0xffff;
      if (g.d(0x11de54) === 0 || ax === g.w(0xf3da1)) { g.unsupported(0x88f0c, 'loading screen: the pointer save-under with AX, BX unknown'); return; }
      callPtr(g, 0xf433c, ax, 0);
    }
    g.setb(0xfe976, 0);
    fn69f5b(g);
    g.setb(0x10d4cc, 1);
    loadSpriteGroup(g, 0);
    loadSpriteGroup(g, 0x25);
    g.setb(0x10d4cc, 0);
    g.setw(0xf3d5f, 0);
    g.setw(0xf3d61, 0);
    g.setw(0xf4104, 0x140);
    g.setw(0xf4108, 0xc8);
    fn56359(g);
    g.setb(0xf3e93, 0);
    fn81c84(g);
    g.setw(0xf4104, 0x140);
    g.setw(0xf4108, 0xc8);
    g.setb(0xfe974, 0);
    g.setb(0xfe976, 0);
    fn82682(g);
    if (g.b(0xfe91e) !== 0) { g.unsupported(0x88fa3, 'multiplayer loading screen'); return; }
    // pick one of the four loading pictures of the level's set ([0x140059] cycles)
    const set = g.b(0xd2402 + ((0xf0 * g.b(0xf3d63)) & 0xffff));
    const ebx = g.d(0x13cff1 + set * 4);
    let edx;
    for (;;) {
      const eax = (g.d(0x140059) + 1) & 3;
      g.setd(0x140059, eax);
      edx = g.m.u32(ebx + eax * 4);
      g.setb(0x1c5446, 0);
      if (fn43b70(g, edx)) break;
      if (g.b(0x1c5446) !== 0) { g.unsupported(0x88fee, 'no loading picture (error exit)'); return; }
      // ECX stays 0: the original retries until a picture is found
    }
    fn55c08(g, edx);
    savePointerBg(g, 0x115669);
    callPtr(g, 0xf42ec, 0x78, 0x84, 0x31);
    savePointerBg(g, 0x1d6330);
    const rec = S(0xd2394) + ((0xf0 * g.b(0xf3d63)) & 0xffff);
    g.setd(0xf4134, rec);
    g.m.copy(S(0x13d772), rec, 0x14);
    let w = fn89f60(g, g.d(0xf4134));
    fn89c6e(g, ((0xa0 - (w >> 1)) + 2) & 0xffff, 0x64, g.d(0xf4134));
    const lv = g.b(0xf3d63);
    const p = g.d(0x141324);
    g.m.w8(p, (Math.floor(lv / 10) + 0x30) & 0xff);
    g.m.w8(p + 1, (lv % 10 + 0x30) & 0xff);
    w = fn89f60(g, g.d(0x141124));
    fn89c6e(g, (0xa0 - (w >> 1)) & 0xffff, 0x18, g.d(0x141124));
    g.setb(0xfe974, 0);
    fn485ad(g, 3);
    callPtr(g, 0xf433c);
    g.setb(0xfe976, 0);
    callPtr(g, 0xf4348, 0);
    fn8162e(g);
    yield* fn82505Frames(g, S(0x1b3af0), 0x100);
    g.m.copy(S(0x1dc9d0), S(0x1b3af0), 0x300);
    startMusic(g, 2);
    stopMusic(g);
    g.setb(0x115668, 1);
  }
  g.setb(0xff352, saved);
}
export const fn88eb2 = (g) => drive(fn88eb2Frames(g));
export { fn88eb2 as loadingScreen };

setVideoDispatch(callPtr, { fn5ace1 });
