// Indexed 8-bit framebuffer, like the original's 640x400 VESA screen (mode 0x100).
export class Framebuffer {
  constructor(width = 640, height = 400) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height);
    this.palette6 = new Uint8Array(768);
  }
  setPalette6(p) {
    this.palette6.set(p.subarray(0, 768));
  }
}
