// Present an indexed framebuffer on a 2D canvas.
import { vga6ToRgba } from '../formats/palette.js';

export class Presenter {
  constructor(canvas, fb) {
    this.canvas = canvas;
    this.fb = fb;
    canvas.width = fb.width;
    canvas.height = fb.height;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = this.ctx.createImageData(fb.width, fb.height);
    this.rgba = new Uint32Array(this.image.data.buffer);
  }
  present() {
    const lut = vga6ToRgba(this.fb.palette6);
    const src = this.fb.pixels;
    const dst = this.rgba;
    for (let i = 0; i < src.length; i++) dst[i] = lut[src[i]];
    this.ctx.putImageData(this.image, 0, 0);
  }
}
