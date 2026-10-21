// Drawing half of swap_wait (SVGA [0xf4348] = FUN_000816a4, 0x816a4..0x816db): page flip,
// display start, the mouse pointer's save-under and the pointer itself. The tick wait after
// it (0x816dd..) is in the step module (src/game/subsys/frame.js).
//
// Pixel input: the save-under copies 16 x 16 screen pixels into the buffer [0x1a4200] + 0x12
// (FUN_0005b4d4). These bytes are game memory, so they are an explicit input:
// g.env.video.framePixels(x, y, w, h) -> Uint8Array(w*h), the frame being presented (all of
// the screen: viewport and panels) before the pointer is drawn. Without it the path stops.
import { S } from '../memory.js';
import { Draw, s16, codeTarget } from './draw.js';
import { svgaOf, drawPage } from '../svga.js';

// FUN_000816a4 0x816a4..0x816db. ecx: ECX at the call of [0xf4348]; its high word reaches
// 0x1d59eb on the pointer shapes that load CX only (0x80e20, 0x80e30, 0x80f41).
export function presentFrame(g, ecx = 0) {
  const saved = g.b(0xfe974);
  g.setb(0xfe974, 0);
  const switched = { bank: false };
  swapPages(g); // 0x3c416
  g.setb(0xfe974, saved);
  if (codeTarget(g, 0xf433c) !== 0x812b7) g.unsupported(0xf433c, 'pointer save-under entry');
  // the second save (0x80f5c) overwrites the buffer completely unless it is skipped or clipped;
  // only then would the pixels of this first save (old page at (0, 0)) remain
  // EAX = 0, EBX = 0xfffffd44: the 16 x 16 pixels at (0, 0) of the new draw page (the frame
  // displayed until now); they stay in the buffer where the second save (0x80f5c) does not
  // write them (the pointer clipped or not saved) [approx, environment: the host's last frame
  // stands for that page, the pointer drawn on it included]
  const full = secondSaveIsFull(g);
  saveUnder(g, 0, 0xfd44, switched, svgaOf(g) ? pagePixels(g) : full ? () => new Uint8Array(256) : framePixelsOf(g));
  g.setb(0xfe976, 0);
  if (codeTarget(g, 0xf4360) !== 0x80f5c) g.unsupported(0xf4360, 'pointer draw entry');
  drawPointer(g, ecx, switched);
  if (!switched.bank) g.unsupported(0x390a2, 'no bank switch after 4F07: its BIOS output EAX is not known');
}

// FUN_0003c416 + FUN_00038d53 (VESA chipset 0x1b): swap the draw/display pages 0x131365 /
// 0x131369 and set the display start (INT 10h/4F07 through the REGS struct 0x1e6490:
// window/BX 0x1e6494 = 0, pixel 0x1e6498 = start % 640, line 0x1e649c = start / 640).
// The vertical-retrace loops (0x3c439, 0x3c43e) only read port 0x3da.
function swapPages(g) {
  const a = g.d(0x131365);
  const b = g.d(0x131369);
  g.setd(0x131365, b);
  g.setd(0x131369, a);
  const eax = (a << 16) | 0;
  const sv = svgaOf(g);
  if (sv) sv.start = eax >>> 0; // 4F07 (the model's display start)
  if (g.b(0x1e6896) !== 0x1b) {
    g.unsupported(0x38d6d, `display start for SVGA chipset ${g.b(0x1e6896)}`);
    return;
  }
  g.setw(0x1e6494, 0);
  g.setw(0x1e6498, eax % 0x280);
  g.setw(0x1e649c, Math.trunc(eax / 0x280));
  g.setw(0x1e6490, 0x4f07); // 0x37887; the BIOS output EAX is overwritten by a later 4F05
}

function pointerPos(g) {
  let ax = g.w(0xf3cdb);
  let bx = g.w(0xf3cdd);
  if (g.b(0xfe97b) !== 0) {
    ax = g.w(0xf3d51);
    bx = g.w(0xf3d53);
  }
  ax = (ax + g.w(0xf3d5f)) & 0xffff;
  bx = (bx + g.w(0xf3d61)) & 0xffff;
  if (ax & 0x8000) ax = 0;
  if (bx & 0x8000) bx = 0;
  return [ax, bx];
}

// clip window of 0x80f5c's save and draw: 320 x 200, or 640 x [0xf412c] in SVGA mode
function pointerClip(g) {
  if (g.b(0x1c51b9) !== 1 && g.b(0xff20e) !== 0 && g.b(0xff352) !== 0) return [0x280, g.w(0xf412c)];
  return [0x140, 0xc8];
}

function secondSaveIsFull(g) {
  if (g.b(0x10d361) !== 0 || g.b(0xfe974) === 0) return false;
  const [x, y] = pointerPos(g);
  const [w, h] = pointerClip(g);
  return x + 16 <= w && y + 16 <= h && (g.d(0xf40fc) | 0) <= x && (g.d(0xf4100) | 0) <= y;
}

function withWord(g, a, v, f) {
  const old = g.w(a);
  g.setw(a, v);
  try {
    return f();
  } finally {
    g.setw(a, old);
  }
}

// FUN_000812b7 (AX, BX): restore the old save-under at (0xf3da1, 0xf3da3) on page
// [0x1d59ca] (sprite 0x1d26, the cache count 0x19cd66 raised to 0x1d2a for it), then save
// the 16 x 16 pixels at (AX, BX) (negative -> 0) into the buffer; 0xfe976 = saved
function saveUnder(g, ax, bx, switched, pixels) {
  if (g.b(0x10d361) !== 0) return;
  const f4104 = g.d(0xf4104);
  const f4108 = g.d(0xf4108);
  g.setw(0xf4104, 0x280);
  g.setw(0xf4108, g.d(0xf412c) & 0xffff);
  try {
    if (g.b(0xfe976) !== 0 && (ax !== g.w(0xf3da1) || bx !== g.w(0xf3da3))) {
      withWord(g, 0x19cd66, 0x1d2a, () => {
        const page = g.d(0x131365);
        g.setd(0x131365, g.d(0x1d59ca));
        const d = new Draw(g);
        d.sprite(0xf42ec, g.w(0xf3da1), g.w(0xf3da3), 0x1d26);
        commit(d, switched);
        g.setd(0x131365, page);
      });
      g.setb(0xfe976, 0);
    }
    if (g.b(0xfe976) !== 0 && ax === g.w(0xf3da1) && bx === g.w(0xf3da3)) return;
    if (g.b(0xfe974) === 0) return;
    if (ax & 0x8000) ax = 0;
    if (bx & 0x8000) bx = 0;
    g.setw(0xf3da1, ax);
    g.setw(0xf3da3, bx);
    const buf = (g.d(0x1a4200) + 0x12) >>> 0;
    copyScreen(g, ax, bx, buf, switched, pixels);
    g.setb(0xfe976, 1);
    g.setd(0x1d59ca, g.d(0x131365));
  } finally {
    g.setd(0xf4104, f4104);
    g.setd(0xf4108, f4108);
  }
}

// the screen pixels of the draw page [0x131365] in the SVGA model (FUN_0005b4d4's source)
function pagePixels(g) {
  return (x, y, w, h) => {
    const fb = drawPage(g);
    const out = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) out.set(fb.pixels.subarray((y + j) * 640 + x, (y + j) * 640 + x + w), j * w);
    return out;
  };
}

function framePixelsOf(g) {
  return (x, y, w, h) => {
    const px = g.env && g.env.video && g.env.video.framePixels;
    if (!px) {
      g.unsupported(0x5b4d4, 'pointer save-under needs g.env.video.framePixels');
      return new Uint8Array(w * h);
    }
    return px(x, y, w, h);
  };
}

// CALL [0xf433c] (= 0x812b7) on its own with AX, BX (the dialogs and the level teardown)
export function pointerSaveUnder(g, ax, bx) {
  if (svgaOf(g)) { saveUnder(g, ax & 0xffff, bx & 0xffff, { bank: false }, pagePixels(g)); return; }
  saveUnder(g, ax & 0xffff, bx & 0xffff, { bank: false }, (x, y, w, h) => {
    const px = g.env && g.env.video && g.env.video.framePixels;
    if (!px) {
      g.unsupported(0x5b4d4, 'pointer save-under needs g.env.video.framePixels');
      return new Uint8Array(w * h);
    }
    return px(x, y, w, h);
  });
}

function commit(d, switched) {
  if (d.pf.st.bankWritten) switched.bank = true;
  d.done();
}

// FUN_0005b4d4: 16 rows of 16 pixels at (x, y) of page [0x131365] into the buffer EDI (stride
// 16), clipped to [0xf40fc]..[0xf4104] x [0xf4100]..[0xf4108]: only the visible part is
// copied, to its place in the buffer (the rest keeps what was there). A top clip sets the row
// to 0 (not [0xf4100]: MOV [0x138dbc],0). Bank: the first row's, +1 when the window pointer
// passes 0xb0000 after a row group (0x5b759 / 0x5b7d2) or inside a straddling row (0x5b786,
// row table 0x131af1 = 0). The globals 0x138db8..0x138dc8 are saved and restored by 0x812b7.
function copyScreen(g, x, y, edi, switched, pixels) {
  let db8 = x | 0, dbc = y | 0;
  let dc4 = 0x10, dc0 = 0x10;
  if (!(dbc < (g.d(0xf4108) | 0)) || dbc + dc4 <= 0) return;
  if (!(db8 < (g.d(0xf4104) | 0)) || db8 + dc0 <= 0) return;
  let esi = edi; // the buffer (ESI until the XCHG of the row copies)
  let srcY = dbc, srcX = db8;
  const top = (dbc - (g.d(0xf4100) | 0)) | 0;
  if (top < 0) {
    dc4 += top;
    esi += -top * dc0;
    srcY -= top;
    dbc = 0;
  }
  if (dbc + dc4 > (g.d(0xf4108) | 0)) dc4 = ((g.d(0xf4108) | 0) - dbc) | 0;
  if ((db8 - (g.d(0xf40fc) | 0)) < 0) {
    const n = ((g.d(0xf40fc) | 0) - db8) | 0;
    dc0 -= n;
    esi += n;
    srcX += n;
    db8 = 0;
  } else {
    const over = (db8 + dc0 - (g.d(0xf4104) | 0)) | 0;
    if (over > 0) dc0 -= over;
  }
  if (dc4 <= 0 || dc0 <= 0) { g.unsupported(0x5b5f7, 'pointer save-under with an empty clipped area'); return; }
  // the pixels: the visible dc0 x dc4 part, written row by row at stride 16
  const src = pixels(srcX, srcY, dc0, dc4);
  for (let r = 0; r < dc4; r++) g.m.set(esi + r * 0x10, src.subarray(r * dc0, r * dc0 + dc0));
  // the bank effects of the screen side
  const d = new Draw(g);
  const pf = d.pf;
  db8 = (db8 + (g.d(0x131349) | 0)) | 0;
  dbc = (dbc + (g.d(0x13134d) | 0)) | 0;
  const lin = (Math.imul(dbc, 0x280) + db8) >>> 0;
  pf.selectBank(((lin >>> 16) + g.d(0x131365)) & 0xffff);
  let p = 0xa0000 + (lin & 0xffff);
  const bump = () => pf.selectBank((pf.st.bank + 1) & 0xffff);
  const groupEnd = () => { if (p >= 0xb0000) { bump(); p -= 0x10000; } };
  while (dc4 > 0) {
    const n = g.b(0x131af1 + dbc);
    if (n === 0) { // 0x5b786: byte by byte, SI wrapping
      for (let i = 0; i < dc0; i++) {
        p = (p & 0xffff0000) | ((p + 1) & 0xffff);
        if ((p & 0xffff) === 0) bump();
      }
      p += 0x280 - dc0;
      groupEnd();
      dbc++;
      dc4--;
      continue;
    }
    // 0x5b759 / 0x5b7d2: DL rows; each moves its bytes and adds 0x280 - width
    const k = dc4 < n ? dc4 : n;
    p += k * 0x280;
    groupEnd();
    if (dc4 < n) break;
    dbc += k;
    dc4 -= k;
  }
  commit(d, switched);
}

// FUN_00080f5c: advance the pointer animation 0x1d59ea, choose the shape (0x80dbb -> 0x1d59eb),
// save the remap slots 0x10..0x1f (0x5f385 -> 0x138eb2), select colour slot [0xfe948] & 3, then
// on the displayed page (0x131365 := [0x131369], 0xf3d89/0xf4114 from 0xf3d85) save the
// pixels under the pointer and draw it; the remap slots are restored (0x5f39e)
function drawPointer(g, ecx, switched) {
  const m = g.m;
  if (g.b(0x10d361) !== 0 || g.b(0xfe974) === 0) return;
  g.setb(0x1d59ea, (g.b(0x1d59ea) + 1) & 7);
  const [ax, bx] = pointerPos(g);
  m.copy(S(0x138eb2), S(0xd0018), 16); // 0x5f385
  const anim = g.b(0x1d59ea) >> 1;
  let c = g.w(0xf3db7);
  const animated = { 4: 0xadb, 0x2d: 0xabf, 3: 0xab7, 0x2b: 0xac7, 0x2c: 0xacf, 0xa: 0xb15, 0xae4: 0xae4, 0xae8: 0xae8, 0xaec: 0xaec, 6: 0xb0d };
  let e;
  if (c === 0) e = ((ecx & 0xffff0000) | 0xad7) >>> 0;
  else if (c === 0xad8) e = ((ecx & 0xffff0000) | 0xad8) >>> 0;
  else if (animated[c] !== undefined) e = animated[c] + anim;
  else e = ((ecx & 0xffff0000) | (c === 0x824 ? 0 : c)) >>> 0;
  g.setd(0x1d59eb, e);
  const d0 = new Draw(g);
  d0.colour(g.b(0xfe948) & 3);
  commit(d0, switched);
  const keep = [g.w(0xf3d89), g.d(0x131365), g.d(0xf4114), g.w(0xf4104), g.w(0xf4108)];
  g.setw(0xf3d89, g.w(0xf3d85));
  g.setd(0xf4114, (g.w(0xf3d85) << 4) >>> 0);
  g.setd(0x131365, g.d(0x131369));
  const [w, h] = pointerClip(g);
  g.setw(0xf4104, w);
  g.setw(0xf4108, h);
  try {
    const px = g.env && g.env.video && g.env.video.framePixels;
    saveUnder(g, ax, bx, switched, svgaOf(g) ? pagePixels(g) : (x, y, ww, hh) => {
      if (!px) {
        g.unsupported(0x5b4d4, 'pointer save-under needs g.env.video.framePixels');
        return new Uint8Array(ww * hh);
      }
      return px(x, y, ww, hh);
    });
    const d = new Draw(g);
    d.sprite(0xf42ec, ax, bx, e & 0xffff);
    commit(d, switched);
  } finally {
    g.setw(0xf4108, keep[4]);
    g.setw(0xf4104, keep[3]);
    g.setd(0xf4114, keep[2]);
    g.setd(0x131365, keep[1]);
    g.setw(0xf3d89, keep[0]);
  }
  m.copy(S(0xd0018), S(0x138eb2), 16); // 0x5f39e
}

export { s16 };
