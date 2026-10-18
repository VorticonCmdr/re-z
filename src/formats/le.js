// Linear Executable (DOS/4GW) loader: places objects at their preferred bases and applies
// internal fixups against those bases (same rules as tools/le_flatten.py). The result is a
// memory image indexed by *static* address (obj1 code 0x10000, obj3 data 0xD0000).
// Used at runtime to read the original's initialised data tables from the user's ZED.EXE.
export function loadLE(buf, relocBases = null) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const le = dv.getUint32(0x3c, true);
  if (buf[le] !== 0x4c || buf[le + 1] !== 0x45) throw new Error('not an LE executable');
  const h = (o) => dv.getUint32(le + o, true);
  const hdr = { pages: h(0x14), eipObj: h(0x18), eip: h(0x1c), pageSize: h(0x28), lastPage: h(0x2c),
    objTab: h(0x40), nobj: h(0x44), pageTab: h(0x48), fixPageTab: h(0x68), fixRecTab: h(0x6c), dataPages: h(0x80) };
  const objs = [];
  for (let i = 0; i < hdr.nobj; i++) {
    const o = le + hdr.objTab + i * 24;
    objs.push({ index: i + 1, vsize: dv.getUint32(o, true), base: dv.getUint32(o + 4, true),
      flags: dv.getUint32(o + 8, true), pageIndex: dv.getUint32(o + 12, true), npages: dv.getUint32(o + 16, true) });
  }
  const ps = hdr.pageSize;
  const lo = Math.min(...objs.map((o) => o.base));
  const hi = Math.max(...objs.map((o) => o.base + Math.max(o.vsize, o.npages * ps)));
  const img = new Uint8Array(hi - lo);
  const pageObj = new Map();
  for (const o of objs) {
    for (let k = 0; k < o.npages; k++) {
      const pidx = o.pageIndex + k;
      const pe = le + hdr.pageTab + (pidx - 1) * 4;
      const num = (buf[pe] << 16) | (buf[pe + 1] << 8) | buf[pe + 2];
      if (buf[pe + 3] !== 0) throw new Error('unsupported LE page flags');
      const size = pidx === hdr.pages ? hdr.lastPage : ps;
      const src = hdr.dataPages + (num - 1) * ps;
      img.set(buf.subarray(src, src + size), o.base - lo + k * ps);
      pageObj.set(pidx, [o, k]);
    }
  }
  const idv = new DataView(img.buffer);
  const recBase = le + hdr.fixRecTab;
  const fixPage = (i) => dv.getUint32(le + hdr.fixPageTab + 4 * i, true);
  let fixups = 0;
  for (let pidx = 1; pidx <= hdr.pages; pidx++) {
    const [o, k] = pageObj.get(pidx);
    const pageVa = o.base + k * ps;
    let p = recBase + fixPage(pidx - 1);
    const end = recBase + fixPage(pidx);
    while (p < end) {
      const src = buf[p];
      const flg = buf[p + 1];
      p += 2;
      const stype = src & 0x0f;
      let offs = null;
      let cnt = 0;
      if (src & 0x20) cnt = buf[p++];
      else { offs = [dv.getInt16(p, true)]; p += 2; }
      if ((flg & 3) !== 0) throw new Error('non-internal LE fixup');
      if (flg & 0x04) throw new Error('additive LE fixup');
      let tobj;
      if (flg & 0x40) { tobj = dv.getUint16(p, true); p += 2; } else tobj = buf[p++];
      let toff = 0;
      if (stype !== 2) {
        if (flg & 0x10) { toff = dv.getUint32(p, true); p += 4; } else { toff = dv.getUint16(p, true); p += 2; }
      }
      if (!offs) { offs = []; for (let i = 0; i < cnt; i++) offs.push(dv.getInt16(p + 2 * i, true)); p += 2 * cnt; }
      // relocation target: preferred base (static image) or caller-supplied runtime base
      const tgt = (relocBases ? relocBases[tobj] : objs[tobj - 1].base) + toff;
      for (const so of offs) {
        const rel = pageVa + so - lo;
        fixups++;
        if (stype === 7) { if (rel >= 0 && rel + 4 <= img.length) idv.setUint32(rel, tgt >>> 0, true); }
        else if (stype === 8) { if (rel >= 0 && rel + 4 <= img.length) idv.setInt32(rel, (tgt - (relocBases ? relocBases[o.index] - o.base : 0)) - (pageVa + so + 4), true); }
        else if (stype === 5) { if (rel >= 0 && rel + 2 <= img.length) idv.setUint16(rel, toff & 0xffff, true); }
        else if (stype === 2) { if (rel >= 0 && rel + 2 <= img.length) idv.setUint16(rel, tobj, true); }
        else if (stype === 3) { if (rel >= 0 && rel + 4 <= img.length) { idv.setUint16(rel, toff & 0xffff, true); idv.setUint16(rel + 2, tobj, true); } }
        else if (stype === 6) { if (rel >= 0 && rel + 6 <= img.length) { idv.setUint32(rel, tgt >>> 0, true); idv.setUint16(rel + 4, tobj, true); } }
        else throw new Error('unsupported LE fixup type ' + stype);
      }
    }
  }
  return { base: lo, image: img, objects: objs, entry: objs[hdr.eipObj - 1].base + hdr.eip, fixups };
}
