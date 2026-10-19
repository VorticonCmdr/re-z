// Minimal PNG reader for the DOSBox screenshots in local/captures (8-bit RGB or RGBA,
// non-interlaced): returns { width, height, rgb } with 3 bytes per pixel.
import fs from 'node:fs';
import zlib from 'node:zlib';

export function readPng(path) {
  const d = fs.readFileSync(path);
  if (d.readUInt32BE(0) !== 0x89504e47) throw new Error(`${path}: not a PNG`);
  let pos = 8;
  let width = 0, height = 0, type = 2;
  const idat = [];
  while (pos < d.length) {
    const n = d.readUInt32BE(pos);
    const t = d.toString('latin1', pos + 4, pos + 8);
    const c = d.subarray(pos + 8, pos + 8 + n);
    if (t === 'IHDR') {
      width = c.readUInt32BE(0); height = c.readUInt32BE(4);
      if (c[8] !== 8 || c[12] !== 0 || (c[9] !== 2 && c[9] !== 6)) throw new Error(`${path}: unsupported PNG format`);
      type = c[9];
    }
    if (t === 'IDAT') idat.push(c);
    pos += 12 + n;
  }
  const bpp = type === 2 ? 3 : 4;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rgb = new Uint8Array(width * height * 3);
  let prev = new Uint8Array(width * bpp);
  let i = 0;
  for (let y = 0; y < height; y++) {
    const f = raw[i++];
    const line = new Uint8Array(raw.subarray(i, i + width * bpp));
    i += width * bpp;
    for (let x = 0; x < line.length; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      if (f === 1) line[x] = (line[x] + a) & 255;
      else if (f === 2) line[x] = (line[x] + b) & 255;
      else if (f === 3) line[x] = (line[x] + ((a + b) >> 1)) & 255;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        line[x] = (line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    }
    prev = line;
    for (let x = 0; x < width; x++) rgb.set(line.subarray(x * bpp, x * bpp + 3), (y * width + x) * 3);
  }
  return { width, height, rgb };
}

// DOSBox's DAC to RGB: round(v * 255 / 63) [obs]
export function indexedToRgb(pixels, dac) {
  const out = new Uint8Array(pixels.length * 3);
  for (let i = 0; i < pixels.length; i++) {
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round((dac[pixels[i] * 3 + c] & 0x3f) * 255 / 63);
  }
  return out;
}
