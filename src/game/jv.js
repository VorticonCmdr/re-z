// Cutscenes: FUN_0008a630 (play cutscene number EAX) and the JV player C module 0x1fdd2..0x21c3a
// (FUN_0006dc26 -> FUN_0001feb6 open, FUN_0001ff75 playback). Pictures go to video memory and
// sound to the Miles driver (environment); the player's state in game memory is reproduced.
import { S } from './memory.js';
import { fileExists } from './files.js';
import * as screen from './screen.js';
import * as snd from './sound.js';
import * as sys from './boot-sys.js';
import { drive } from './flow.js';
import { vgaOf } from './vga.js';
import { decodeBlocks } from './jvdec.js';

// FUN_0008a6f8 .. FUN_0008a7af: the file name "<CD>:\cuts\" + language letter + "_" + name
// + ".jv" at 0x1402e0 (EAX = cutscene, EBX/ECX = table indices)
export function cutsceneName(g, eax, ebx, ecx) {
  const m = g.m;
  let edi = S(0x1402e0);
  g.setd(0x1402a4, edi);
  let esi = S(0x1402b3);
  for (let n = 0x20; n > 0; n--) {
    const al = m.u8(esi);
    if (al === 0) break;
    m.w8(edi++, al);
    esi++;
  }
  m.w8(edi++, 0x5c);
  g.setd(0x1402a4, edi);
  // FUN_0008a726: language letter and '_'
  edi = g.d(0x1402a4);
  m.w8(edi, g.b(0x1c5198 + g.b(0x10d44b) - 1));
  m.w8(edi + 1, 0x5f);
  g.setd(0x1402a4, edi + 2);
  // FUN_0008a74d: the entry [[0x140320 + EBX*4] + ECX*4][EAX*4]; -1 tries the next EAX (3 times)
  g.setb(0x1cd2b1, 3);
  let p;
  for (;;) {
    p = m.u32(m.u32(m.u32(S(0x140320) + ebx * 4) + ecx * 4) + eax * 4);
    if (p !== 0xffffffff) break;
    eax = (eax + 1) & 3;
    g.setb(0x1cd2b1, g.b(0x1cd2b1) - 1);
    if (g.b(0x1cd2b1) === 0) break;
  }
  edi = g.d(0x1402a4);
  if (g.sb(0x10d44b) < 4) { g.setb(0x1cd8fe, m.u8(p)); p += 2; } else { p++; g.setb(0x1cd8fe, m.u8(p)); p++; }
  for (let n = 8; n > 0; n--) {
    const al = m.u8(p);
    if (al === 0) break;
    m.w8(edi++, al);
    p++;
  }
  g.setd(0x1402a4, edi);
  // FUN_0008a7af: ".jv" + NUL from 0x1402db
  edi = g.d(0x1402a4);
  for (let i = 0; i < 4; i++) m.w8(edi + i, g.b(0x1402db + i));
  g.setd(0x1402a4, edi + 4);
}

// FUN_0008a630 (frame-stepped: one yield per film frame, src/game/flow.js)
export function* playCutsceneFrames(g, eax, ebx, ecx) {
  if (g.b(0x1402ac) === 0) return;
  screen.fn12441(g);
  // FUN_0006f732: touches every page of the DPMI blocks (reads only)
  g.setd(0x10cc39, eax);
  cutsceneName(g, eax, ebx, ecx);
  snd.soundShutdown(g); // FUN_000235ef
  snd.setRegion(g, g.d(0xf4160), g.d(0x10d2c4));
  snd.soundStartup(g, 0x5622, 0x46, S(0x6e84c));
  let vol = (g.b(0x13446f) + g.b(0x1cd8fe)) & 0xff;
  if ((vol << 24) >> 24 < 0) vol = 1;
  yield* play(g, S(0x1402e0), 0x4650, vol, g.d(0x115eaa)); // FUN_0006dc26
  screen.fn82682(g);
  snd.fn229b5(g);
  snd.soundShutdown(g);
  snd.setRegion(g, g.d(0xf4160), g.d(0x10d2c4));
  snd.soundStartup(g, 0x2b11, 0x46, S(0x6e84c));
  snd.musicVolume(g); // FUN_0004589b
}
export const playCutscene = (g, eax, ebx, ecx) => drive(playCutsceneFrames(g, eax, ebx, ecx));

// FUN_0006dc26: EAX = file, EBX = 0x4650, ECX = volume, EDX = gamma
function* play(g, eax, ebx, ecx, edx) {
  g.setb(0x1d62fb, 0);
  g.setb(0x1d633a, 1);
  const h = fileExists(g, eax, 6);
  g.setb(0x1d633a, 0);
  if ((h & 0xffff) === 0xffff) { g.unsupported(0x6dc4b, 'cutscene file missing (fatal exit)'); return; }
  g.setb(0x1d62fb, 1);
  g.setd(0x1c519d, ecx);
  g.setd(0x1c51a1, edx);
  snd.stopSequences(g);
  snd.fn229b5(g);
  snd.releaseSequences(g);
  snd.releaseSamples(g);
  if (!open(g, eax, ebx, g.d(0x1c51a1), g.d(0x1c519d))) return; // FUN_0001feb6
  g.setb(0x10d361, 1);
  g.setb(0xfe974, 0);
  screen.fn485ad(g, 4);
  if (g.b(0xfe969) === 0) g.setb(0xfe969, g.env.boot?.biosVideoMode ?? 3); // FUN_00082257
  // INT 10h AX=0013h (mode 13h)
  const vga = vgaOf(g);
  if (vga) vga.setMode(0x13);
  screen.fn82682(g);
  yield* playback(g, 0, 0x3e8); // FUN_0001ff75
  g.setb(0x1d62fb, 0);
  screen.callPtr(g, 0xf434c);
  screen.fn6ec4c(g);
  g.setb(0x1d62fb, 0);
}

// --- the JV player (C module) --------------------------------------------------------------
// Header 0x68 bytes at 0x1e0600 ("JV", +0x4e width, +0x50 height, +0x52 frames, +0x54 frame
// time, +0x58 buffer size, +0x5c audio rate, +0x60 audio flags, +0x67 video flags); per frame
// a 16-byte index entry (+0 size, +4 audio bytes, +8 video bytes, +0xc palette flag, +0xd audio
// flag, +0xe video type). File handle 0x11de40, index 0x1e0f94, read ring 0x1e0f88 (size
// 0x1e0f78), frame buffer 0x1e0f74, audio ring 0x1e0fb4 (0x40000 bytes).

const w32 = (g, a) => g.d(a);

// FUN_00020707: read `n` bytes to `dest`; false = short read
function readBytes(g, dest, n) {
  const d = sys.dosOf(g);
  const b = d.read(g.d(0x11de40), n);
  g.m.set(dest, b);
  if (b.length !== n) return false;
  g.setd(0x1e0f9c, (g.d(0x1e0f9c) + n) >>> 0);
  return true;
}

// FUN_00020786: refill the read ring with up to `n` bytes
function refill(g, n) {
  if ((n | 0) > (g.d(0x1e0f6c) | 0)) n = g.d(0x1e0f6c);
  if (n === 0) return true;
  if (((n + g.d(0x1e0f80)) | 0) > (g.d(0x1e0f78) | 0)) return true;
  if ((g.d(0x1e0f8c) + n) >>> 0 > (g.d(0x1e0f88) + g.d(0x1e0f78)) >>> 0) { g.setd(0x11de48, 7); return false; }
  if (!readBytes(g, g.d(0x1e0f8c), n)) { g.setd(0x11de48, 5); return false; }
  g.setd(0x1e0f8c, (g.d(0x1e0f8c) + n) >>> 0);
  if ((g.d(0x1e0f88) + g.d(0x1e0f78)) >>> 0 === g.d(0x1e0f8c)) g.setd(0x1e0f8c, g.d(0x1e0f88));
  g.setd(0x1e0f80, (g.d(0x1e0f80) + n) >>> 0);
  g.setd(0x1e0f6c, (g.d(0x1e0f6c) - n) >>> 0);
  return true;
}

// FUN_00020874: the next `n` bytes of the read ring (contiguous, else copied to 0x1e0f74)
function take(g, n) {
  if ((n | 0) > (g.d(0x1e0f80) | 0)) { g.setd(0x11de48, 0xa); return 0; }
  const end = (g.d(0x1e0f88) + g.d(0x1e0f78)) >>> 0;
  if ((g.d(0x1e0f68) + n) >>> 0 <= end) {
    const p = g.d(0x1e0f68);
    g.setd(0x1e0f68, (p + n) >>> 0);
    g.setd(0x1e0f80, (g.d(0x1e0f80) - n) >>> 0);
    return p;
  }
  const first = (end - g.d(0x1e0f68)) >>> 0;
  const rest = (n - first) >>> 0;
  g.m.copy(g.d(0x1e0f74), g.d(0x1e0f68), first);
  g.m.copy(g.d(0x1e0f74) + first, g.d(0x1e0f88), rest);
  g.setd(0x1e0f68, (g.d(0x1e0f88) + rest) >>> 0);
  g.setd(0x1e0f80, (g.d(0x1e0f80) - n) >>> 0);
  return g.d(0x1e0f74);
}

// FUN_00020577: the chunks of the current frame at `p`
function parseFrame(g, p) {
  const e = (g.d(0x1e0f94) + (g.d(0x1e0f98) << 4)) >>> 0;
  const m = g.m;
  g.setd(0x11de4c, 0);
  if ((m.u32(e + 4) | 0) > 0) {
    if (m.u8(e + 0xd) === 0) {
      g.setd(0x1e0fb8, p);
      g.setd(0x1e0fa8, m.u32(e + 4));
      p = (p + m.u32(e + 4)) >>> 0;
      g.setb(0x11de4c, g.b(0x11de4c) | 4);
    } else g.setb(0x11de4f, g.b(0x11de4f) | 0x80);
  }
  if (m.u8(e + 0xc) !== 0) {
    m.copy(S(0x1e0c68), p, 0x300);
    p = (p + 0x300) >>> 0;
    g.setb(0x11de4c, g.b(0x11de4c) | 2);
  }
  if ((m.u32(e + 8) | 0) > 0) {
    const t = m.u8(e + 0xe);
    const px = Math.imul(g.d(0x11de38), g.d(0x11de3c)) >>> 0;
    // the decoders write the picture to [0x11de44] (video memory 0xa0000, mode 13h)
    const pic = g.d(0x11de44);
    if (t === 0 || t === 1) {
      if (t === 0) { // FUN_00021bba: the raw picture, then the block data after it
        if (pic !== 0) picCopy(g, pic, p, px);
        p = (p + px) >>> 0;
      }
      if (pic !== 0) picDecode(g, pic, p); // FUN_00021bd8
      p = (p + m.u32(e + 8)) >>> 0;
      g.setb(0x11de4c, g.b(0x11de4c) | 1);
    } else if (t === 2) { // FUN_00021b93: one colour
      if (pic !== 0) picFill(g, pic, px, m.u8(p));
      p = (p + 1) >>> 0;
      g.setb(0x11de4c, g.b(0x11de4c) | 1);
    } else g.setb(0x11de4f, g.b(0x11de4f) | 0x80);
  }
}

// The picture in video memory ([0x11de44] = 0xa0000, chain-4): only with the VGA model of the
// environment (g.env.video.vga); without it the picture is not reproduced. [0x11de50] = 0 selects
// word instead of dword moves (FUN_0002166d instead of FUN_00021a1a): the same pixels.
function picCopy(g, pic, src, n) { // FUN_00021bba
  const v = vgaOf(g);
  if (!v) return;
  const len = g.b(0x11de50) !== 0 ? n & ~3 : n & ~1;
  for (let i = 0; i < len; i++) v.write8(pic + i, g.m.u8(src + i));
}
function picFill(g, pic, n, dl) { // FUN_00021b93
  const v = vgaOf(g);
  if (!v) return;
  const len = g.b(0x11de50) !== 0 ? n & ~3 : n & ~1;
  for (let i = 0; i < len; i++) v.write8(pic + i, dl);
}
function picDecode(g, pic, src) { // FUN_00021bd8 (EBX = [0x11de38], ECX = [0x11de3c])
  const v = vgaOf(g);
  if (!v) return;
  decodeBlocks(g.m, src, (o, b) => v.write8(pic + o, b), g.d(0x11de38), g.d(0x11de3c));
}

// FUN_00020fa3: read the next frame; false = error/end
function nextFrame(g) {
  if (g.d(0x11de40) === 0) { g.setd(0x11de48, 4); return false; }
  if (g.d(0x1e0f84) !== 0) return true;
  if (!refill(g, g.d(0x1e0f70))) { close(g); return false; }
  const size = g.m.u32((g.d(0x1e0f94) + (g.d(0x1e0f98) << 4)) >>> 0);
  const p = take(g, size);
  if (p === 0) { close(g); return false; }
  parseFrame(g, p);
  g.setd(0x1e0f98, g.d(0x1e0f98) + 1);
  if (!((g.d(0x1e0652) >> 16) > (g.d(0x1e0f98) | 0))) g.setd(0x1e0f84, 1);
  return true;
}

// FUN_00020c9b: free the buffers, close the file
function close(g) {
  for (const a of [0x1e0fb4, 0x1e0f74, 0x1e0f88, 0x1e0f94]) if (g.d(a) !== 0) snd.free(g, g.d(a));
  if (g.d(0x11de40) !== 0) sys.closeWatcom(g, g.d(0x11de40));
  for (const a of [0x1e0fb4, 0x1e0f74, 0x1e0f88, 0x1e0f94, 0x11de40]) g.setd(a, 0);
  return 1;
}

// FUN_00020954: open the JV file `name`, `edx` = ring part size, `ebx` = picture address
function jvOpen(g, name, edx, ebx) {
  const m = g.m;
  g.setd(0x1e0f9c, 0);
  const h = sys.openWatcom(g, name); // FUN_0009defe(name, 0x200)
  g.setd(0x11de40, h >>> 0);
  if (h === -1) { g.setd(0x11de48, 2); return false; }
  if (!readBytes(g, S(0x1e0600), 0x68) || g.b(0x1e0600) !== 0x4a || g.b(0x1e0601) !== 0x56) {
    close(g); g.setd(0x11de48, 3); return false;
  }
  const frames = g.d(0x1e0652) >> 16;
  g.setd(0x1e0f7c, frames << 4);
  const idx = snd.alloc(g, frames << 4);
  g.setd(0x1e0f94, idx);
  if (idx === 0) { close(g); g.setd(0x11de48, 7); return false; }
  if (!readBytes(g, idx, frames << 4)) { close(g); g.setd(0x11de48, 5); return false; }
  g.setd(0x1e0f70, edx);
  g.setd(0x1e0f6c, 0);
  let acc = 0;
  g.setd(0x1e0f78, 0);
  for (let i = 0; frames > i; i++) {
    const sz = m.u32((idx + (i << 4)) >>> 0);
    g.setd(0x1e0f6c, (g.d(0x1e0f6c) + sz) >>> 0);
    acc = (acc - sz) | 0;
    if ((g.d(0x1e0f78) | 0) > 0 && ((g.d(0x1e0f78) - acc) | 0) > (g.d(0x1e0f70) | 0)) acc = (acc + g.d(0x1e0f70)) | 0;
    while (acc < 0) {
      acc = (acc + g.d(0x1e0f70)) | 0;
      g.setd(0x1e0f78, (g.d(0x1e0f78) + g.d(0x1e0f70)) >>> 0);
    }
  }
  g.setd(0x1e0f78, (g.d(0x1e0f78) + 2 * g.d(0x1e0f70)) >>> 0);
  g.setd(0x1e0f7c, (g.d(0x1e0f7c) + g.d(0x1e0f78)) >>> 0);
  const ring = snd.alloc(g, g.d(0x1e0f78));
  g.setd(0x1e0f88, ring);
  if (ring === 0) { close(g); g.setd(0x11de48, 7); return false; }
  // FUN_00020753
  g.setd(0x1e0f68, ring);
  g.setd(0x1e0f8c, ring);
  g.setd(0x1e0f80, 0);
  g.setw(0x1e0f7e, g.w(0x1e0f7e) + 4);
  const audio = snd.alloc(g, 0x40000);
  g.setd(0x1e0fb4, audio);
  if (audio === 0) { close(g); g.setd(0x11de48, 7); return false; }
  g.setd(0x1e0fa4, (audio + 0x40000) >>> 0);
  g.setd(0x1e0fac, audio);
  g.setd(0x1e0fb0, audio);
  g.setd(0x1e0f7c, (g.d(0x1e0f7c) + g.d(0x1e0658)) >>> 0);
  const fb = snd.alloc(g, g.d(0x1e0658));
  g.setd(0x1e0f74, fb);
  if (fb === 0) { close(g); g.setd(0x11de48, 7); return false; }
  let n = g.d(0x1e0f78);
  if ((n | 0) > (g.d(0x1e0f6c) | 0)) n = g.d(0x1e0f6c);
  if (!refill(g, n)) { close(g); return false; }
  g.setd(0x1e0f98, 0);
  g.setd(0x1e0f84, 0);
  g.setd(0x11de44, ebx);
  if (g.d(0x11de40) !== 0 && g.d(0x11de44) !== 0) {
    const v = vgaOf(g);
    if (v) { // FUN_00021b65: dword 0x12345678 written to 0xa0000 and compared, then two zero words
      const w = [0x78, 0x56, 0x34, 0x12];
      w.forEach((b, i) => v.write8(0xa0000 + i, b));
      g.setb(0x11de50, w.every((b, i) => v.read8(0xa0000 + i) === b) ? 1 : 0);
      for (let i = 0; i < 4; i++) v.write8(0xa0000 + i, 0);
    } else g.setb(0x11de50, g.env.videoMemory === false ? 0 : 1); // environment: writable
    // FUN_00021b93: clear the picture (width * height of the header, colour 0)
    picFill(g, g.d(0x11de44), Math.imul(g.d(0x1e064e) >> 16, g.d(0x1e0650) >> 16) >>> 0, 0);
  }
  return true;
}

// FUN_0001feb6: open, gamma for `ebx`, the player settings from the header
function open(g, name, edx, ebx, ecx) {
  if (!jvOpen(g, name, edx, 0xa0000)) return false;
  sys.gammaTable(g, ebx);
  g.setd(0x1e02c8, g.d(0x1e0654) >> 16); // frame time
  g.setd(0x1e02f4, g.d(0x1e065c)); // audio rate
  if (g.d(0x1e02f4) === 0) g.setd(0x1e02f4, 0x2b11);
  g.setd(0x1e02dc, g.b(0x1e0660) & 1);
  if (ecx === 0xffffffff) {
    let v = (g.b(0x1e0660) >> 1) & 0x7f;
    if (v === 0) v = 0x7f;
    g.setd(0x1e02cc, v);
  } else g.setd(0x1e02cc, ecx);
  // FUN_00020f1d: fade settings from header byte 0x1e0667, colours from 0x1e0602/0x1e0603
  const f = g.b(0x1e0667);
  g.setd(0x1e02d8, f & 7);
  g.setd(0x1e02ec, (f >> 3) & 7);
  g.setd(0x1e02d0, (f >> 6) & 1);
  g.setd(0x1e02e8, (f >> 7) & 1);
  g.setd(0x1e02f8, g.b(0x1e0602));
  g.setd(0x1e02f0, g.b(0x1e0603));
  return true;
}

// FUN_0002042a: palette fade over `eax` frames (0 = set the palette now)
function paletteFade(g, eax) {
  if (eax === 0) {
    g.m.copy(S(0x1e0668), S(0x1e0c68), 0x300);
    g.setd(0x1e0f90, 0);
    return;
  }
  g.m.copy(S(0x1e0300), S(0x1e0668), 0x300);
  g.m.copy(S(0x1e0968), S(0x1e0c68), 0x300);
  g.setd(0x1e0fa0, 0);
  g.setd(0x1e0f90, eax);
}

// FUN_000210f8: DAC from `esi` after a retrace (ports): the environment's frame; then the
// overscan colour (attribute register 0x11) 0
function setDac(g, esi) {
  screen.envFrame(g);
  const dac = screen.videoEnv(g).dac;
  for (let i = 0; i < 0x300; i++) dac[i] = g.m.u8(esi + i);
  screen.vgaIn(g, 0x3da);
  screen.vgaOut(g, 0x3c0, 0x31);
  screen.vgaOut(g, 0x3c0, 0);
}

// FUN_000204a4: one step of the palette fade
function paletteStep(g) {
  const f = g.d(0x1e0f90);
  if (f === 0xffffffff) return;
  if (f === 0) {
    setDac(g, S(0x1e0668));
    g.setd(0x1e0f90, 0xffffffff);
    return;
  }
  for (let i = 0; i < 0x300; i++) {
    const a = g.b(0x1e0300 + i);
    const d = Math.imul(g.b(0x1e0968 + i) - a, g.d(0x1e0fa0) | 0);
    g.setb(0x1e0668 + i, (Math.trunc(d / (f | 0)) + a) & 0xff);
  }
  setDac(g, S(0x1e0668));
  g.setd(0x1e0fa0, g.d(0x1e0fa0) + 1);
  if ((g.d(0x1e0fa0) | 0) > (f | 0)) g.setd(0x1e0f90, 0xffffffff);
}

// FUN_0001fe81 clock in ms: the audio position (FUN_0001fdd2) or the 70 Hz ticks (FUN_0001fe2d)
function clock(g) {
  if (g.d(0x1e02fc) !== 0) {
    const pos = snd.streamPosition(g); // FUN_00022f7b
    let rate = g.d(0x1e02f4) | 0;
    if (g.d(0x1e02dc) !== 0) rate = (rate << 1) | 0;
    const ms = Math.trunc(Number(BigInt(pos) * BigInt(rate) / 1000n));
    return Math.trunc(ms / 0x1e6) | 0;
  }
  const t = Math.trunc(Math.imul(g.d(0xf3f13) - g.d(0x1e02e0), 0x3e8) / 0x46);
  return Math.trunc(Math.imul(t, g.d(0x1e02e4)) / 0x3e8) | 0;
}
// a busy wait on the clock: the environment's time advances per poll
function waitClock(g, until) { while (clock(g) < (until | 0)) screen.envFrame(g); }

// FUN_0001ff75 (EAX = flags 0, EDX = 1000): the Esc key ends the playback with a fade
function* playback(g, flags, edx) {
  let first = 1, firstPal = 1, quit = 0;
  g.setd(0x1e02e4, edx);
  g.setd(0x1e02fc, g.d(0x11de54) !== 0 && g.d(0x1e065c) !== 0 ? 1 : 0); // FUN_00023a46, FUN_00020e25
  snd.digitalVolumeOf(g, g.d(0x1e02cc)); // FUN_00022c1c
  g.setd(0x1e02d4, 0);
  g.m.fill(S(0x1e0c68), 0x300, g.d(0x1e02f8) === 0x57 ? 0x3f : 0);
  paletteFade(g, 0);
  snd.streamSetup(g, g.d(0x1e02f4), g.d(0x1e02dc)); // FUN_00022ccb
  g.setd(0x1e02e0, g.d(0xf3f13));
  let next = g.d(0x1e02c8) | 0;
  for (;;) {
    paletteStep(g);
    if (!nextFrame(g)) return g.d(0x11de48) ? (g.setd(0x11de48, 0), 0) : 0; // FUN_00021070
    const fl = g.d(0x11de4c); g.setd(0x11de4c, 0); // FUN_000210a2
    if (fl & 4) {
      const n = g.d(0x1e0fa8);
      if ((g.d(0x1e0fb0) + n) >>> 0 <= g.d(0x1e0fa4)) {
        g.m.copy(g.d(0x1e0fb0), g.d(0x1e0fb8), n);
        g.setd(0x1e0fb0, (g.d(0x1e0fb0) + n) >>> 0);
        if (g.d(0x1e0fb0) === g.d(0x1e0fa4)) g.setd(0x1e0fb0, g.d(0x1e0fb4));
      } else {
        const a = (g.d(0x1e0fa4) - g.d(0x1e0fb0)) >>> 0;
        const b = (n - a) >>> 0;
        g.m.copy(g.d(0x1e0fb0), g.d(0x1e0fb8), a);
        g.m.copy(g.d(0x1e0fb4), (g.d(0x1e0fb8) + a) >>> 0, b);
        g.setd(0x1e0fb0, (g.d(0x1e0fb4) + b) >>> 0);
      }
      if (first) snd.streamStart(g, g.d(0x1e0fb4), g.d(0x1e0fa4)); // FUN_00022d21
    }
    if (fl & 2) {
      screen.fn24921(g, S(0x1e0c68), S(0x1e0c68), 0x100);
      if (firstPal) { paletteFade(g, g.d(0x1e02d8)); firstPal = 0; } else paletteFade(g, 0);
    }
    if (g.d(0x1e02d0) !== 0 && g.d(0x1e02ec) !== 0) {
      // the fade-out at the end of the film: [0x1e02ec] frames before the last one
      const left = ((g.d(0x1e0652) >> 16) - g.d(0x1e0f98)) | 0; // FUN_00020db9 - FUN_00020d97
      if (left === (g.d(0x1e02ec) | 0)) {
        g.m.fill(S(0x1e0c68), 0x300, g.d(0x1e02f0) === 0x57 ? 0x3f : 0);
        paletteFade(g, g.d(0x1e02ec));
      }
      if (g.d(0x1e02e8) !== 0 && left < (g.d(0x1e02ec) | 0)) {
        snd.digitalVolumeOf(g, Math.trunc(Math.imul(g.d(0x1e02cc), left) / (g.d(0x1e02ec) | 0)));
      }
    }
    const k = inkeyRaw(g) & 0xff; // FUN_0006ebed
    if (k === 0x1b) {
      g.setd(0x1e02d4, k);
      quit = 1;
      g.setd(0x1e02e8, 1); g.setd(0x1e02d8, 7); g.setd(0x1e02ec, 7); g.setd(0x1e02d0, 1);
      g.setd(0x1e02f0, 0x30); g.setd(0x1e02f8, 0x30);
    }
    if (flags & 1) { g.unsupported(0x20266, 'JV flag 1'); return 0; }
    if (!(fl & 2) || !(flags & 4)) {
      yield 'film';
      waitClock(g, next);
      next = (next + g.d(0x1e02c8)) | 0;
    }
    first = 0;
    if (g.d(0x1e0f84) !== 0 || quit) break;
  }
  // end of the film or Esc: fade out over [0x1e02ec] frames with the volume going down
  if (g.d(0x1e02ec) === 0) {
    g.unsupported(0x202c5, 'JV end without fade');
    return 0;
  }
  if (g.d(0x1e02d0) !== 0) {
    g.m.fill(S(0x1e0c68), 0x300, g.d(0x1e02f0) === 0x57 ? 0x3f : 0);
    paletteFade(g, g.d(0x1e02ec));
    for (let i = (g.d(0x1e02ec) | 0) - 1; i >= 0; i--) {
      paletteStep(g);
      if (g.d(0x1e02e8) !== 0) snd.digitalVolumeOf(g, Math.trunc(Math.imul(g.d(0x1e02cc), i) / (g.d(0x1e02ec) | 0)));
      if (flags & 1) { g.unsupported(0x20398, 'JV flag 1'); return 0; }
      yield 'film';
      waitClock(g, next);
      next = (next + g.d(0x1e02c8)) | 0;
    }
  }
  snd.streamStop(g); // FUN_00022e61
  screen.fn82682(g);
  for (let i = 0; i < 0x14; i++) { // FUN_000203e7: 20 ticks
    const t = g.d(0xf3f13);
    yield 'tick';
    while (g.d(0xf3f13) === t) screen.envFrame(g);
  }
  close(g); // FUN_00020c9b
  return 0;
}

// FUN_0006ebed: the last key word, consumed
function inkeyRaw(g) {
  const a = (g.d(0xf4158) + S(0xc00f0)) >>> 0;
  const v = g.m.u16(a);
  g.m.w16(a, 0);
  return v;
}
