// JMP2 archive (*.PAC): [u32 0] [lzss streams...] [entries: name[16], u32 offset, u32 size] [u32 count] "JMP2"
// Source: ZED.EXE FUN_0006ce4d (reads trailer at EOF-8, then count*24 entries).
import { lzssDecode } from './lzss.js';

export function jmp2Directory(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = buf.length;
  if (dv.getUint32(n - 4, true) !== 0x32504d4a) throw new Error('not a JMP2 archive');
  const count = dv.getUint32(n - 8, true);
  const base = n - 8 - count * 24;
  const entries = [];
  for (let i = 0; i < count; i++) {
    const e = base + i * 24;
    let name = '';
    for (let k = 0; k < 16 && buf[e + k]; k++) name += String.fromCharCode(buf[e + k]);
    entries.push({ name, offset: dv.getUint32(e + 16, true), size: dv.getUint32(e + 20, true) });
  }
  return entries;
}

export class Jmp2 {
  constructor(buf) {
    this.buf = buf;
    this.entries = jmp2Directory(buf);
    this.byName = new Map(this.entries.map((e) => [e.name.toUpperCase(), e]));
  }
  has(name) {
    return this.byName.has(name.toUpperCase());
  }
  get(name, opts) {
    const e = this.byName.get(name.toUpperCase());
    if (!e) throw new Error('JMP2: no entry ' + name);
    const r = lzssDecode(this.buf, e.offset, e.size, opts);
    if (r.data.length !== e.size) throw new Error(`JMP2 ${name}: decoded ${r.data.length} != ${e.size}`);
    return opts ? r : r.data;
  }
}
