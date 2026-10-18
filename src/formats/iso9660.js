// Minimal ISO9660 reader over an async byte source (works on a .bin/.cue MODE1/2352 track
// or a plain 2048-byte .iso). `source.read(offset, length) -> Promise<Uint8Array>`.

export class Iso9660 {
  static async open(source, size) {
    const iso = new Iso9660(source, size);
    await iso.init();
    return iso;
  }
  constructor(source, size) {
    this.source = source;
    // raw 2352-byte sectors (MODE1) when the size is not a multiple of 2048
    this.raw = size % 2048 !== 0 && size % 2352 === 0;
    this.files = new Map(); // upper-case path -> {lba, size}
  }
  async sectors(lba, count) {
    if (!this.raw) return this.source.read(lba * 2048, count * 2048);
    const buf = await this.source.read(lba * 2352, count * 2352);
    const out = new Uint8Array(count * 2048);
    for (let i = 0; i < count; i++) out.set(buf.subarray(i * 2352 + 16, i * 2352 + 16 + 2048), i * 2048);
    return out;
  }
  async init() {
    const pvd = await this.sectors(16, 1);
    if (String.fromCharCode(...pvd.subarray(1, 6)) !== 'CD001') throw new Error('not an ISO9660 image');
    const dv = new DataView(pvd.buffer, pvd.byteOffset);
    this.volumeId = String.fromCharCode(...pvd.subarray(40, 72)).trim();
    await this.walk(dv.getUint32(156 + 2, true), dv.getUint32(156 + 10, true), '');
  }
  async walk(lba, size, prefix) {
    const data = await this.sectors(lba, Math.ceil(size / 2048));
    const dv = new DataView(data.buffer, data.byteOffset);
    let i = 0;
    while (i < data.length) {
      const len = data[i];
      if (len === 0) {
        i = (Math.floor(i / 2048) + 1) * 2048;
        continue;
      }
      const elba = dv.getUint32(i + 2, true);
      const esize = dv.getUint32(i + 10, true);
      const flags = data[i + 25];
      const nl = data[i + 32];
      const raw = String.fromCharCode(...data.subarray(i + 33, i + 33 + nl));
      i += len;
      if (raw === '\0' || raw === '\x01') continue;
      const name = raw.split(';')[0].toUpperCase();
      const path = prefix ? prefix + '/' + name : name;
      if (flags & 2) await this.walk(elba, esize, path);
      else this.files.set(path, { lba: elba, size: esize });
    }
  }
  has(path) {
    return this.files.has(path.toUpperCase());
  }
  list() {
    return [...this.files.keys()];
  }
  async read(path) {
    const f = this.files.get(path.toUpperCase());
    if (!f) throw new Error('ISO: no file ' + path);
    const data = await this.sectors(f.lba, Math.ceil(f.size / 2048));
    return data.slice(0, f.size);
  }
  size(path) {
    const f = this.files.get(path.toUpperCase());
    return f ? f.size : -1;
  }
  // the first `len` bytes of a file (whole sectors read)
  async readPrefix(path, len) {
    const f = this.files.get(path.toUpperCase());
    if (!f) throw new Error('ISO: no file ' + path);
    const n = Math.min(len, f.size);
    const data = await this.sectors(f.lba, Math.ceil(n / 2048));
    return data.slice(0, n);
  }
}
