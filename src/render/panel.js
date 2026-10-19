// Control panel (right, 96 x 400) and bottom bar (544 x 32) on the screen: the pixel output of
// the original's two panel transfers, FUN_0002e6d6 (main panel strips) and FUN_0002e746 (lower
// panel), both called from the panel copy FUN_0002e5df at the end of the panel step
// FUN_00036b19 (main loop 0x170a2). All addresses are static LE addresses.
//
// Everything the panel shows (buttons, counters and gun bars, the clock, the radar compose,
// the face/speech scope, the portrait, the selection panel and its bar) is composed by the
// ported simulation (src/game/subsys/panel.js) into two heap buffers, [0x129f10] (main panel,
// 0x60 bytes per row) and [0x129f14] (lower panel, 0x220 bytes per row). Nothing else in a
// pass draws outside the 544 x 368 viewport except the mouse pointer (swap_wait); the SVGA
// restore_barbit / restore_all_bar entries [0xf435c] / [0xf4368] are a bare RET.
//
// Loop-head contract. The original copies only the strips whose "copy" flag
// (0x12e9e6..0x12e9ee) is set; a flag is set to 3 together with every write into its strip and
// shifted right once per copy, so a changed strip is copied in that pass and the next one, i.e.
// onto both SVGA pages. Hence the page displayed at a loop head holds, in the panel area,
// exactly the loop-head buffers as the full copy (flag 0x12e9ee: strip 0 with [0xf412c] rows)
// and the lower-panel copy transfer them, provided every buffer write lies inside a strip that
// is copied in the same pass and nothing writes the buffers after the copy. That proviso is
// checked on the original (tests/unit/panel.test.js: segmented passes and consecutive loop
// heads) and statically (docs/evidence/playfield.md, "Panels"); the detectable exceptions are
// reported by src/render/loophead.js (flags left set after the copy, the post-copy face call),
// the untranslated or unanalysed paths stop strict rendering here.
//
// The transfers are reproduced instruction by instruction on the destination side: window
// offset from the row table 0x131cd1, bank from 0x131371 plus the carry of ADD DI, the bank
// step between rows (CMP DI,0 / ADD DI,stride / JAE). The bank is taken relative to the draw
// page [0x131365] of the copying pass, which swap_wait has made the displayed page, so the
// framebuffer index is bank * 0x10000 + (EDI - 0xa0000). A row that ran past the 64 KB window
// (EDI is 32-bit, MOVSD does not wrap) would write outside video memory: unsupported.
import { Game } from '../game/core.js';
import { S } from '../game/memory.js';

const RET_STUB = 0x69ae2; // SVGA [0xf436c]/[0xf435c]/[0xf4368]
const WINDOW = 0xa0000;
const codeTarget = (g, ptr) => (g.d(ptr) - S(0x10000) + 0x10000) >>> 0;

// Entry conditions of panel paths whose screen effect is not translated (or whose buffer
// writes were not analysed for strip coverage). Same conditions as the simulation's gates in
// src/game/subsys/panel.js, which stop a strict run before such a state can be reached. Not
// gated here although the simulation does not translate it: the radar line list 0xf41ec
// (FUN_000350d1 -> 0x34f8f lines between radar points, 0x35059 clipped dots), whose writes
// stay inside the radar of the always-copied strip 0x120 (static; frame select_move 205 shows
// such a line, drawn by the original in pass 204, rendered exactly).
export function panelGates(g) {
  const m = g.m;
  return {
    // FUN_0002dc69: the low-res panel copy (VGA mode)
    lowRes: () => g.b(0xff352) === 0,
    // FUN_00037bb1 bank switch for another SVGA chipset
    chipset: () => g.b(0x1e6896) !== 0x1b,
    // 0x2e75f: the multiplayer lower panel (source [0x129f18], always copied)
    multiplayer: () => g.b(0xfe91e) !== 0,
    // restore_barbit [0xf435c] (0x166de), restore_all_bar [0xf4368] (0x16746), [0xf436c]
    // (0x17032): RET in SVGA
    barRestore: () => [0xf435c, 0xf4368, 0xf436c].some((p) => codeTarget(g, p) !== RET_STUB),
    // FUN_0004cb0c -> 0x4cf6c: production rings of the player's type-8 buildings, drawn
    // straight to the screen over the radar (when [0xf3f68] = 0)
    productionRings: () => {
      if (g.d(0xf3f68) !== 0) return false;
      for (let i = 0; i < 0x23; i++) {
        const a = S(0x17c0d8) + i * 0x50;
        if (m.u8(a + 4) === 8 && m.u8(m.u32(a + 0x1e) + 8) === g.b(0xfe91d)) return true;
      }
      return false;
    },
    // radar renderers other than the compose 0x33c05 (0x33669, 0x34681, 0x33bcd)
    radarRenderer: () => ((((g.b(0x12e9f4) ^ 1) << 1) | g.b(0x12e9f6)) & 0xff) !== 1,
    // FUN_00035513 -> 0x35b51: the radar tooltip under the pointer
    radarTooltip: () => {
      if (g.b(0x12e9f5) !== 1) return false;
      let eax = (g.w(0xf3cdb) - 0x21e) | 0;
      if (eax < 0) return false;
      eax = (eax - g.d(0x12a968)) | 0;
      if (eax < 0) return false;
      const ebx = (g.w(0xf3cdd) - g.d(0x12a96c)) | 0;
      if (ebx < 0) return false;
      return eax < (g.d(0x12a970) | 0) && ebx < (g.d(0x12a974) | 0);
    },
    // FUN_0002e85a: selection panels other than "none" (0) and "one unit" (4)
    selectionKind: () => g.b(0xf3d6b) !== 0 && g.b(0xf3d6b) !== 4,
  };
}

export class Panels {
  constructor(g) {
    this.g = g;
    this.skip = new Set(); // 'main', 'lower' (negative controls only)
    this.noBankStep = false; // negative control: no bank switch between rows (0x2e732)
  }

  checkGates() {
    const gates = panelGates(this.g);
    for (const [n, f] of Object.entries(gates)) if (f()) this.g.unsupported(`panel:${n}`, 'untranslated panel path');
  }

  // write `n` bytes from `esi` (live) at EDI = edi in bank `bank` (relative to the page)
  movs(fb, edi, bank, esi, n) {
    const m = this.g.m;
    if (edi < WINDOW || edi + n > WINDOW + 0x10000) {
      this.g.unsupported(0x2e706, `panel row outside the 64 KB window (EDI 0x${edi.toString(16)})`);
      return;
    }
    const at = bank * 0x10000 + (edi - WINDOW);
    if (at < 0 || at + n > fb.width * fb.height) {
      this.g.unsupported(0x2e706, `panel row outside the page (offset 0x${at.toString(16)})`);
      return;
    }
    fb.pixels.set(m.u8a.subarray(esi, esi + n), at);
  }

  // the row loop of 0x2e706 / 0x2e7a8: rowBytes by MOVSD, then the 16-bit DI step; a row
  // ending on a bank start (DI = 0) or a carry out of ADD DI selects the next bank (0x37bb1)
  rows(fb, esi, edi, bank, rows, rowBytes, stride) {
    if (rows === 0) this.g.unsupported(0x2e741, 'panel copy with 0 rows (DEC ECX / JNZ wraps)');
    for (let r = 0; r < rows; r++) {
      this.movs(fb, edi, bank, esi, rowBytes);
      esi = (esi + rowBytes) >>> 0;
      edi = (edi + rowBytes) >>> 0;
      const di = edi & 0xffff;
      const sum = di + stride;
      edi = ((edi & 0xffff0000) | (sum & 0xffff)) >>> 0;
      if (!this.noBankStep && (di === 0 || sum > 0xffff)) bank++;
    }
  }

  // FUN_0002e6d6: main panel strip EBX of ECX rows
  mainStrip(fb, ebx, ecx) {
    const g = this.g;
    const esi = (g.d(0x129f10) + g.d(0x11fa80 + ebx * 4)) >>> 0;
    let edi = g.d(0x131cd1 + ebx * 4);
    const di = (edi & 0xffff) + 0x220; // ADD DI,0x220
    edi = ((edi & 0xffff0000) | (di & 0xffff)) >>> 0;
    const bank = g.b(0x131371 + ebx) + (di > 0xffff ? 1 : 0); // ADC EAX,[0x131365]
    this.rows(fb, esi, edi, bank, ecx, 0x60, 0x220);
  }

  // FUN_0002e746: the lower panel, 0x20 rows of 0x220 bytes from row [0x12ea0e] (ADD DI,0: no
  // carry)
  lowerPanel(fb) {
    const g = this.g;
    const ebx = g.d(0x12ea0e);
    this.rows(fb, g.d(0x129f14), g.d(0x131cd1 + ebx * 4), g.b(0x131371 + ebx), 0x20, 0x220, 0x60);
  }

  // the displayed panel area at a loop head (see the header): the full main-panel copy and
  // the lower-panel copy of the loop-head buffers
  render(fb) {
    this.checkGates();
    if (!this.skip.has('main')) this.mainStrip(fb, 0, this.g.d(0xf412c));
    if (!this.skip.has('lower')) this.lowerPanel(fb);
    return fb;
  }
}

// the panels alone (e.g. while untranslated viewport drawers stop the playfield renderer)
export function renderPanels(mem, fb, { strict = true } = {}) {
  const p = new Panels(new Game(mem, { strict }));
  p.render(fb);
  return p;
}
