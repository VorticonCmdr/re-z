// SVGA hardware model (environment, not game memory): VESA mode 0x100 (640x400, 256 colours)
// as the reference DOSBox's VBE answers it (ModeInfoBlock of the level_start capture: window A
// only, granularity and size 64 KB, 640 bytes per line). The game draws through the 64 KB
// window at 0xa0000; the window position is the bank (FUN_00037bb1, chipset 0x1b: INT 10h
// 4F05), and every translated drawer already computes its bank and window offset, so the model
// keeps linear video memory: byte (bank << 16) + (window offset). The page the drawing code
// targets is [0x131365] (a bank number); swap_wait's flip (FUN_0003c416 + FUN_00038d53, 4F07)
// makes the other one the display start. Same contract as the oracle's model
// (tools/oracle/emu_m2.py --svga, validated on DOSBox frames: docs/evidence/playfield.md).
//
// The translated video code writes into it only when the environment provides one
// (g.env.video.svga); without it the drawing code reproduces the game-memory effects only, as
// before (every headless memory comparison).
export const VRAM_SIZE = 0x200000;

export class Svga {
  constructor() {
    this.vram = new Uint8Array(VRAM_SIZE);
    this.start = 0; // display start (linear byte offset)
    this.writes = 0; // drawing calls that targeted video memory (tests)
  }

  // the framebuffer view of the page at bank `bank` (the drawers index it y * 640 + x; rows
  // past 400 stay inside video memory)
  page(bank) {
    const o = ((bank & 0xffff) << 16) >>> 0;
    if (o + 0x40000 > VRAM_SIZE) throw new Error(`SVGA model: page at bank ${bank} outside video memory`);
    this.writes++;
    return { pixels: this.vram.subarray(o, o + 0x40000), width: 640, height: 0x40000 / 640 | 0 };
  }

  // the picture on the screen: 640x400 indices into the DAC
  display(out = new Uint8Array(256000)) {
    out.set(this.vram.subarray(this.start, this.start + 256000));
    return out;
  }

  // seed a page (bank) with a 640x400 picture (sessions that start from a loop-head snapshot)
  fill(bank, pixels) {
    this.vram.set(pixels.subarray(0, 256000), ((bank & 0xffff) << 16) >>> 0);
  }
}

// the model of the environment, or null (then video memory is not modelled)
export const svgaOf = (g) => (g.env && g.env.video && g.env.video.svga) || null;

// the framebuffer the drawing code writes to: the draw page [0x131365] of the model, or a
// scratch buffer whose pixels are discarded
const SCRATCH = { pixels: new Uint8Array(0x40000), width: 640, height: 0x40000 / 640 | 0 };
export function drawPage(g) {
  const s = svgaOf(g);
  return s ? s.page(g.d(0x131365)) : SCRATCH;
}
