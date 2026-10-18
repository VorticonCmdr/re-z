// Sprite cache: ZED.EXE reads sprites on demand from SPRITES.RSC (DOS handle [0xf3d93], open
// since boot) into the game heap at [0xf400c]. Pointer table 0x19cd68 (one live dword per
// sprite, -1 = not loaded; count word [0x19cd66]), group byte per sprite at [0xf4058], group
// "loaded" flags at 0x162d54, conversion state per sprite at 0x1dccf0 (0 = to convert,
// 1 = converted, 0xff = never). Every loaded sprite goes through the display-mode converter
// CALL [0xf4370]. SPRITES.RSC: word, then dword file offsets (sprite i at offset i*4+2).
import { S } from './memory.js';
import { allocTemp, freeTemp, selectSpriteFile, readSprites } from './files.js';
import { dos } from './dos.js';

const TABLE = 0x19cd68;
const ptr = (g, i) => g.d(TABLE + i * 4);

// FUN_00043a3b: lseek (AL = 0) the handle in [0xf3d8f] to CX:DX
function seek(g, cx, dx) {
  dos(g).seek(g.w(0xf3d8f), (((cx & 0xffff) << 16) | (dx & 0xffff)) >>> 0, 0);
}

// CALL [0xf4370]: the display-mode sprite converter, ESI = sprite
export function convert(g, esi) {
  const f = g.d(0xf4370);
  if (f === S(0x69ae2)) return; // FUN_00069ae2: RET
  if (f === S(0x3c5e1)) { convertPlanar(g, esi); return; }
  g.unsupported(0xf4370, `sprite converter 0x${(f - S(0)).toString(16)}`);
}

// FUN_0003c5e1: de-interleave the 4 planes of sprite [f3e53] in place (once)
export function convertPlanar(g, esi) {
  const m = g.m;
  const idx = g.w(0xf3e53);
  if (g.b(0x1dccf0 + idx) !== 0) return;
  g.setb(0x1dccf0 + idx, 1);
  const w = m.u8(esi);
  const h = m.u8(esi + 1);
  esi += 2;
  const n = (Math.imul(w, h << 3) >>> 2) >>> 0;
  esi = ((esi + w + 3) & ~3) >>> 0;
  const dst = esi;
  const tmp = S(0x1e6898);
  for (let p = 0; p < 4; p++) {
    let edi = tmp + p;
    for (let i = 0; i < n; i++, edi += 4) m.w8(edi, m.u8(esi++));
  }
  m.copy(dst, tmp, n * 4);
}

// FUN_00081c54: mark every sprite unloaded
function clearTable(g) {
  const n = g.w(0x19cd66);
  for (let i = 0; i < n; i++) {
    g.setd(TABLE + i * 4, 0xffffffff);
    if (g.b(0x1dccf0 + i) !== 0xff) g.setb(0x1dccf0 + i, 0);
  }
}

// FUN_00043b46: empty the sprite cache
export function resetSpriteCache(g) {
  if (g.b(0x10d360) === 1) return;
  clearTable(g);
  for (let i = 0; i < 0x1d25; i++) g.setd(TABLE + i * 4, 0xffffffff);
  g.setd(0xf400c, g.d(0xf4014));
}

// FUN_00069f8c
function resetSprites(g) {
  resetSpriteCache(g);
  for (let i = 0; i < 0x32; i++) g.setb(0x162d54 + i, 0);
}

// FUN_00069ee0: load the sprite groups of level `eax`
export function loadLevelSprites(g, eax) {
  g.setb(0x10d4cc, 1);
  eax = ((eax & 0xffff0000) | (((eax & 0xff) * 0xf0) & 0xffff)) >>> 0; // MUL BL
  const t = g.m.u8((S(0xd2402) + eax) >>> 0);
  g.setb(0x115e4b, g.b(0x11577c + t));
  const saved = g.b(0xfe974);
  g.setb(0xfe974, 0);
  resetSprites(g);
  loadGroupList(g, S(0x115e2e));
  g.setb(0x10d4cc, 0);
  g.setb(0xfe974, saved);
}

// FUN_0006a2f3: load the groups listed at `esi` (0xff-terminated)
export function loadGroupList(g, esi) {
  for (;;) {
    const al = g.m.u8(esi++);
    if (al === 0xff) return;
    loadSpriteGroup(g, al);
  }
}

// FUN_0006a0b6: load every not-yet-loaded sprite of group `al`
export function loadSpriteGroup(g, al) {
  al &= 0xff;
  if (g.b(0x10d4cc) === 0 && al !== 0) {
    const s = g.sb(0x10d360);
    if (s > 0) return;
  }
  let esi = g.d(0xf4058);
  let ecx = 0;
  do {
    const b = g.m.u8(esi++);
    if (b === al) {
      g.setd(0x1ef178, esi);
      g.setb(0x1ef17c, al);
      loadRun(g, ecx);
      ecx = (ecx + g.d(0x1ef170) - 1) >>> 0;
      esi = (esi + g.d(0x1ef170) - 1) >>> 0;
    }
    ecx = (ecx + 1) >>> 0;
  } while (((ecx << 16) >> 16) < g.sw(0xf3db9));
  g.setb(0x162d54 + al, 1);
}

// FUN_0006a118: load sprite `ecx` and the following unloaded sprites of the same group (group
// byte pointer [0x1ef178], group [0x1ef17c]) with one read; count to [0x1ef170]
export function loadRun(g, ecx) {
  const m = g.m;
  ecx &= 0xffff;
  if (ptr(g, ecx) !== 0xffffffff) { g.setd(0x1ef170, 1); return; }
  if (g.b(0x10d4cb) !== 0) { g.unsupported(0x6a13c, 'sprite load with [0x10d4cb] set (JMP 0x6492c)'); return; }
  const first = ecx;
  g.setb(0xff310, 0);
  g.setw(0xf3e53, ecx);
  allocTemp(g, 0x140);
  // 0x6a16f
  g.setd(0x1ef170, 1);
  {
    let esi = g.d(0x1ef178);
    const ah = g.b(0x1ef17c);
    let c = ecx;
    for (;;) {
      c = (c + 1) >>> 0;
      const al = m.u8(esi++);
      if (al !== ah) break;
      if (ptr(g, c) !== 0xffffffff) break;
      g.setd(0x1ef170, g.d(0x1ef170) + 1);
      if ((g.d(0x1ef170) | 0) >= 0x1c2a) break;
      if (((c << 16) >> 16) >= g.sw(0xf3db9)) break;
    }
  }
  selectSpriteFile(g);
  const slot = (S(TABLE) + ecx * 4) >>> 0;
  g.setd(0x1ef174, slot);
  seek(g, 0, ecx * 4 + 2);
  const buf = g.d(0xf4024);
  let n = g.d(0x1ef170);
  readSprites(g, buf, n * 4 + 4);
  g.setb(0x1c542d, 3);
  if (((n * 4 + 4) >>> 0) !== g.d(0xf3ff0)) { g.unsupported(0x6a1fc, 'short read of SPRITES.RSC offsets (fatal error)'); return; }
  g.setb(0x1c542d, 0);
  let eax = g.d(0xf400c);
  for (let i = 0, edi = slot, esi = buf; i < n; i++, edi += 4, esi += 4) {
    m.w32(edi, eax);
    eax = (eax + m.u32(esi + 4) - m.u32(esi)) >>> 0;
  }
  const size = (eax - g.d(0xf400c)) >>> 0;
  const used = (eax - g.d(0xf4014)) >>> 0;
  if (used >= ((g.d(0xf405c) << 10) >>> 0)) {
    g.unsupported(0x6a248, 'sprite heap full (purge via FUN_0006a333)');
    return;
  }
  // 0x6a284
  seek(g, m.u16(buf + 2), m.u16(buf));
  const dest = g.d(0xf400c);
  g.setd(0xf400c, g.d(0xf400c) + size);
  readSprites(g, dest, size);
  let edx = first;
  for (let i = 0, esi = g.d(0x1ef174); i < n; i++, esi += 4, edx++) {
    const p = m.u32(esi);
    if (p === 0xffffffff) continue;
    g.setw(0xf3e53, edx);
    if (g.b(0x1dccf0 + edx) !== 0xff) g.setb(0x1dccf0 + edx, 0);
    convert(g, p);
  }
  freeTemp(g);
}

// FUN_000438ed: load the single sprite `cx` if it is not loaded
export function loadSprite(g, cx) {
  cx &= 0xffff;
  if (ptr(g, cx) !== 0xffffffff) return;
  if (g.b(0x10d4cb) !== 0) { g.setb(0x10d4cb, 0); g.unsupported(0x43907, 'sprite load with [0x10d4cb] set (JMP 0x6492c)'); return; }
  g.setb(0xff310, 0);
  g.setw(0xf3e53, cx);
  const c = g.w(0xf3e53);
  selectSpriteFile(g);
  seek(g, 0, c * 4 + 2);
  readSprites(g, S(0xf4004), 8);
  g.setb(0x1c542d, 2);
  if (g.d(0xf3ff0) !== 8) { g.unsupported(0x4396b, 'short read of SPRITES.RSC offsets (fatal error)'); return; }
  g.setb(0x1c542d, 0);
  const size = (g.d(0xf4008) - g.d(0xf4004)) >>> 0;
  seek(g, g.w(0xf4006), g.w(0xf4004));
  const dest = g.d(0xf400c);
  const used = (((dest - g.d(0xf4014)) >>> 0) + size) >>> 0;
  if ((used >>> 10) >= g.d(0xf405c)) { g.unsupported(0x439b8, 'sprite heap full (purge via FUN_0006a333)'); return; }
  readSprites(g, dest, size);
  g.setd(TABLE + cx * 4, g.d(0xf400c));
  g.setd(0xf400c, g.d(0xf400c) + size);
  const i = g.w(0xf3e53);
  if (g.b(0x1dccf0 + i) !== 0xff) g.setb(0x1dccf0 + i, 0);
  convert(g, ptr(g, i));
}

// FUN_00081b25: run the converter over every loaded sprite (after a display-mode change)
export function convertAllSprites(g) {
  if (g.b(0x11576b) === 0 && g.sb(0x10d360) > 0) return;
  g.setb(0x10d566, 1);
  const n = g.w(0x19cd66);
  if (n === 0) return;
  for (let i = 0; i < n; i++) {
    const p = ptr(g, i);
    if (p === 0xffffffff) continue;
    g.setw(0xf3e53, i);
    convert(g, p);
  }
  g.setb(0xff354, 1);
}
