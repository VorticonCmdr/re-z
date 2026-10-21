// VGA hardware model (environment, not game memory): the 256 KB of video memory as four 64 KB
// planes, the registers the game programs (sequencer map mask and memory mode, graphics
// controller read map / write mode / bit mask, latches, CRTC start address and offset, attribute
// pel panning) and the display. The translated video code (src/game/screen.js, jv.js, timer.js)
// performs its port writes and video memory accesses through this model when the environment
// provides one (g.env.video.vga); without it they only reproduce the game-memory effects, as
// before.
//
// Modes used by ZED.EXE in VGA (the menus, the loading pictures, the films):
//   - mode 13h (INT 10h AX=0013h): chain-4, linear 320x200 at 0xa0000 (the JV films);
//   - "mode X" after FUN_00082737: chain-4 off, byte addressing, CRTC offset 0x29 (FUN_0008226a:
//     a row is 82 bytes = 328 pixels), two pages at 0xa0010 and 0xa4020 (the menus).
// Only the register combinations the game uses are modelled; anything else throws, so a missing
// case is visible instead of drawing wrong pixels.
export class Vga {
  constructor() {
    this.planes = [0, 1, 2, 3].map(() => new Uint8Array(0x10000));
    this.latch = new Uint8Array(4);
    this.seq = new Uint8Array(8);
    this.gc = new Uint8Array(9);
    this.crtc = new Uint8Array(0x19);
    this.attr = new Uint8Array(0x15);
    this.seqIndex = 0;
    this.gcIndex = 0;
    this.crtcIndex = 0;
    this.attrIndex = 0;
    this.attrFlip = false; // attribute controller index/data flip-flop (reset by reading 0x3da)
    this.mode = 3;
    this.writes = 0; // video memory writes (tests: something was drawn)
    this.setMode(3);
    this.active = false; // the hardware shows this model: set by an INT 10h mode set, cleared by the VESA mode set (screen-vesa.js int10ax)
  }

  // INT 10h AH=0: set a video mode; the BIOS clears video memory (bit 7 clear) and programs the
  // registers. Only mode 13h is used by the game in VGA (FUN_00082737, FUN_0006dc26).
  setMode(al) {
    this.active = true;
    const clear = !(al & 0x80);
    this.mode = al & 0x7f;
    if (clear) for (const p of this.planes) p.fill(0);
    this.seq.fill(0);
    this.gc.fill(0);
    this.crtc.fill(0);
    this.attr.fill(0);
    this.seq[2] = 0x0f; // map mask
    this.gc[8] = 0xff; // bit mask
    if (this.mode === 0x13) {
      this.seq[4] = 0x0e; // chain-4, odd/even off, extended memory
      this.gc[5] = 0x40; // 256-colour shift mode, write mode 0, read mode 0
      this.gc[6] = 0x05;
      this.crtc[0x13] = 0x28; // offset: 80 bytes per row in doubleword mode
      this.crtc[0x14] = 0x40; // doubleword mode
      this.crtc[0x17] = 0xa3; // word mode off (bit 6 clear: word addressing in mode 13h)
    } else {
      this.seq[4] = 0x02;
      this.crtc[0x13] = 0x28;
    }
  }

  get chain4() { return (this.seq[4] & 8) !== 0; }

  // OUT DX,AL / OUT DX,AX (a word write = index then data)
  out(port, value, size = 1) {
    if (size === 2) {
      this.out(port, value & 0xff);
      this.out(port + 1, (value >> 8) & 0xff);
      return;
    }
    const v = value & 0xff;
    switch (port) {
      case 0x3c4: this.seqIndex = v & 7; return;
      case 0x3c5: this.seq[this.seqIndex] = v; return;
      case 0x3ce: this.gcIndex = v & 0xf; return;
      case 0x3cf: if (this.gcIndex <= 8) this.gc[this.gcIndex] = v; return;
      case 0x3d4: this.crtcIndex = v & 0x1f; return;
      case 0x3d5: if (this.crtcIndex < 0x19) this.crtc[this.crtcIndex] = v; return;
      case 0x3c0:
        if (!this.attrFlip) this.attrIndex = v & 0x3f;
        else if ((this.attrIndex & 0x1f) < 0x15) this.attr[this.attrIndex & 0x1f] = v;
        this.attrFlip = !this.attrFlip;
        return;
      default: throw new Error(`VGA model: OUT 0x${port.toString(16)} not modelled`);
    }
  }

  // IN AL,DX for the registers the game reads back (read-modify-write sequences)
  in(port) {
    switch (port) {
      case 0x3c5: return this.seq[this.seqIndex];
      case 0x3cf: return this.gcIndex <= 8 ? this.gc[this.gcIndex] : 0;
      case 0x3d5: return this.crtcIndex < 0x19 ? this.crtc[this.crtcIndex] : 0;
      case 0x3da: this.attrFlip = false; return 0;
      default: throw new Error(`VGA model: IN 0x${port.toString(16)} not modelled`);
    }
  }

  // a CPU byte write to linear address `a` (0xa0000..0xaffff)
  write8(a, v) {
    const off = a - 0xa0000;
    if (off < 0 || off >= 0x10000) throw new Error(`VGA model: write outside the window at 0x${a.toString(16)}`);
    this.writes++;
    if (this.chain4) { this.planes[off & 3][off & ~3] = v & 0xff; return; } // A1..A0 select the plane
    const mode = this.gc[5] & 3;
    const mask = this.seq[2] & 0xf;
    if (mode === 1) { // latch copy
      for (let p = 0; p < 4; p++) if (mask & (1 << p)) this.planes[p][off] = this.latch[p];
      return;
    }
    if (mode !== 0 || this.gc[1] !== 0 || (this.gc[3] & 0x1f) !== 0) {
      throw new Error(`VGA model: write mode ${mode}, set/reset enable ${this.gc[1]}, rotate/function ${this.gc[3]} not modelled`);
    }
    const bm = this.gc[8];
    for (let p = 0; p < 4; p++) {
      if (!(mask & (1 << p))) continue;
      this.planes[p][off] = bm === 0xff ? v & 0xff : ((v & bm) | (this.latch[p] & ~bm)) & 0xff;
    }
  }

  // a CPU byte read: loads the latches, returns the byte of the read map (read mode 0)
  read8(a) {
    const off = a - 0xa0000;
    if (off < 0 || off >= 0x10000) throw new Error(`VGA model: read outside the window at 0x${a.toString(16)}`);
    if (this.chain4) return this.planes[off & 3][off & ~3];
    for (let p = 0; p < 4; p++) this.latch[p] = this.planes[p][off];
    if (this.gc[5] & 8) throw new Error('VGA model: read mode 1 not modelled');
    return this.planes[this.gc[4] & 3][off];
  }

  // the picture on the screen: 320x200 indices into the DAC
  display(out = new Uint8Array(320 * 200)) {
    const start = (this.crtc[0xc] << 8) | this.crtc[0xd];
    if (this.chain4) {
      // mode 13h: doubleword addressing; pixel n of the screen is at plane n&3, offset n&~3
      for (let i = 0; i < 64000; i++) {
        const a = (start * 4 + i) & 0xffff;
        out[i] = this.planes[a & 3][a & ~3];
      }
      return out;
    }
    const stride = this.crtc[0x13] * 2;
    const pan = this.attr[0x13] & 3; // pixel panning in units of one pixel (256-colour: /2)
    for (let y = 0; y < 200; y++) {
      const row = start + y * stride;
      for (let x = 0; x < 320; x++) {
        const px = x + (pan >> 1);
        out[y * 320 + x] = this.planes[px & 3][(row + (px >> 2)) & 0xffff];
      }
    }
    return out;
  }
}

// the model of the environment, or null (then video memory is not modelled)
export const vgaOf = (g) => (g.env && g.env.video && g.env.video.vga) || null;
