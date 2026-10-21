// Dev aid: write a 640x400 index frame (an oracle .svga_*.bin or a port .frame.bin) as a PNG with
// the palette of a run dump's fade state; with a second frame, differing pixels are drawn in
// colour 255 = magenta and the rest dimmed.
//   node tools/dev/frame_png.mjs FRAME.bin DUMP.bin OUT.png [OTHER.bin] [x0,y0,x1,y1 crop]
import fs from 'node:fs';
import zlib from 'node:zlib';

const [framePath, dumpPath, out, other, crop] = process.argv.slice(2);
const LO = 0x21f000;
const dump = new Uint8Array(fs.readFileSync(dumpPath));
const fade = 0x1fb7dc + 0x1fe000 - LO;
const pal = new Uint8Array(768);
for (let i = 0; i < 256; i++) {
  for (let c = 0; c < 3; c++) {
    const v = ((dump[fade + i * 12 + c * 2] | (dump[fade + i * 12 + c * 2 + 1] << 8)) >> 7) & 0x3f;
    pal[i * 3 + c] = Math.round((v * 255) / 63);
  }
}
const a = new Uint8Array(fs.readFileSync(framePath));
const b = other ? new Uint8Array(fs.readFileSync(other)) : null;
let [x0, y0, x1, y1] = crop ? crop.split(',').map(Number) : [0, 0, 640, 400];
const w = x1 - x0, h = y1 - y0;
const raw = Buffer.alloc((w * 3 + 1) * h);
for (let y = 0; y < h; y++) {
  raw[y * (w * 3 + 1)] = 0;
  for (let x = 0; x < w; x++) {
    const i = (y + y0) * 640 + x + x0;
    let r = pal[a[i] * 3], g = pal[a[i] * 3 + 1], bl = pal[a[i] * 3 + 2];
    if (b) {
      if (a[i] !== b[i]) { r = 255; g = 0; bl = 255; } else { r >>= 2; g >>= 2; bl >>= 2; }
    }
    const o = y * (w * 3 + 1) + 1 + x * 3;
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = bl;
  }
}
const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (buf) => { let c = -1; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
