#!/usr/bin/env python3
"""Flatten a DOS/4GW LE executable into a raw image with internal fixups applied.

Usage: le_flatten.py ZED.EXE OUTDIR

Writes OUTDIR/<name>.flat (memory image starting at the lowest object base,
objects placed at their preferred LE bases, fixups resolved against those bases)
and OUTDIR/<name>.le.json (header, objects, fixup sites). Never modifies input.
"""
import json, os, struct, sys

def u8(d, o): return d[o]
def u16(d, o): return struct.unpack_from('<H', d, o)[0]
def u32(d, o): return struct.unpack_from('<I', d, o)[0]

def parse(path):
    d = open(path, 'rb').read()
    le = u32(d, 0x3c)
    assert d[le:le+2] == b'LE', 'not an LE executable'
    h = lambda o: u32(d, le + o)
    hdr = dict(le_offset=le, pages=h(0x14), eip_obj=h(0x18), eip=h(0x1c), esp_obj=h(0x20), esp=h(0x24),
               page_size=h(0x28), last_page=h(0x2c), obj_tab=h(0x40), nobj=h(0x44), page_tab=h(0x48),
               fixpage_tab=h(0x68), fixrec_tab=h(0x6c), data_pages=h(0x80))
    objs = []
    for i in range(hdr['nobj']):
        vs, base, fl, pti, npg, _ = struct.unpack_from('<6I', d, le + hdr['obj_tab'] + i*24)
        objs.append(dict(index=i+1, vsize=vs, base=base, flags=fl, page_index=pti, npages=npg))
    # page table: LE uses 3-byte page number (big endian-ish) + flags
    pages = []
    for p in range(hdr['pages']):
        o = le + hdr['page_tab'] + p*4
        num = (d[o] << 16) | (d[o+1] << 8) | d[o+2]
        pages.append(dict(num=num, flags=d[o+3]))
    fixpage = [u32(d, le + hdr['fixpage_tab'] + 4*i) for i in range(hdr['pages']+1)]
    return d, hdr, objs, pages, fixpage

def flatten(path):
    d, hdr, objs, pages, fixpage = parse(path)
    ps = hdr['page_size']
    lo = min(o['base'] for o in objs)
    hi = max(o['base'] + max(o['vsize'], o['npages']*ps) for o in objs)
    img = bytearray(hi - lo)
    # load pages
    page_obj = {}
    for o in objs:
        for k in range(o['npages']):
            pidx = o['page_index'] + k   # 1-based
            pg = pages[pidx-1]
            assert pg['flags'] == 0, 'unsupported page flags %x' % pg['flags']
            size = hdr['last_page'] if pidx == hdr['pages'] else ps
            src = hdr['data_pages'] + (pg['num']-1)*ps
            dst = o['base'] - lo + k*ps
            img[dst:dst+size] = d[src:src+size]
            page_obj[pidx] = (o, k)
    fixups = []
    unsupported = []
    rec_base = hdr['le_offset'] + hdr['fixrec_tab']
    for pidx in range(1, hdr['pages']+1):
        o, k = page_obj[pidx]
        page_va = o['base'] + k*ps
        p, end = rec_base + fixpage[pidx-1], rec_base + fixpage[pidx]
        while p < end:
            src = d[p]; flg = d[p+1]; p += 2
            stype = src & 0x0f
            if src & 0x20:
                cnt = d[p]; p += 1; offs = None
            else:
                offs = [struct.unpack_from('<h', d, p)[0]]; p += 2
            ttype = flg & 3
            if ttype != 0:
                raise SystemExit('non-internal fixup type %d at page %d' % (ttype, pidx))
            if flg & 0x40: tobj = u16(d, p); p += 2
            else: tobj = d[p]; p += 1
            if stype == 2:
                toff = 0
            elif flg & 0x10:
                toff = u32(d, p); p += 4
            else:
                toff = u16(d, p); p += 2
            if flg & 0x04:
                raise SystemExit('additive fixups unsupported')
            if offs is None:
                offs = [struct.unpack_from('<h', d, p+2*i)[0] for i in range(cnt)]; p += 2*cnt
            tgt = objs[tobj-1]['base'] + toff
            for so in offs:
                site = page_va + so
                rel = site - lo
                rec = dict(site=site, type=stype, alias=bool(src & 0x10), tobj=tobj, toff=toff)
                if stype == 7:           # 32-bit offset
                    if 0 <= rel and rel + 4 <= len(img):
                        # fixups crossing page boundaries appear in both pages; same value
                        struct.pack_into('<I', img, rel, tgt & 0xffffffff)
                elif stype == 8:         # 32-bit self-relative
                    if 0 <= rel and rel + 4 <= len(img):
                        struct.pack_into('<i', img, rel, tgt - (site + 4))
                elif stype == 5:         # 16-bit offset
                    if 0 <= rel and rel + 2 <= len(img):
                        struct.pack_into('<H', img, rel, toff & 0xffff)
                elif stype == 2:         # 16-bit selector: leave as object number marker
                    if 0 <= rel and rel + 2 <= len(img):
                        struct.pack_into('<H', img, rel, tobj)
                elif stype == 3:         # 16:16 pointer
                    if 0 <= rel and rel + 4 <= len(img):
                        struct.pack_into('<HH', img, rel, toff & 0xffff, tobj)
                elif stype == 6:         # 16:32 pointer
                    if 0 <= rel and rel + 6 <= len(img):
                        struct.pack_into('<IH', img, rel, tgt, tobj)
                else:
                    unsupported.append(rec)
                fixups.append(rec)
    return d, hdr, objs, lo, img, fixups, unsupported

def main():
    path, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    d, hdr, objs, lo, img, fixups, unsupported = flatten(path)
    name = os.path.splitext(os.path.basename(path))[0]
    open(os.path.join(out, name + '.flat'), 'wb').write(img)
    types = {}
    for f in fixups: types[f['type']] = types.get(f['type'], 0) + 1
    meta = dict(source=os.path.abspath(path), header=hdr, objects=objs, image_base=lo, image_size=len(img),
                entry=objs[hdr['eip_obj']-1]['base'] + hdr['eip'], fixup_counts=types,
                unsupported=len(unsupported))
    json.dump(meta, open(os.path.join(out, name + '.le.json'), 'w'), indent=1)
    json.dump([[f['site'], f['type'], f['tobj'], f['toff']] for f in fixups], open(os.path.join(out, name + '.fixups.json'), 'w'))
    print(json.dumps({k: meta[k] for k in ('image_base', 'image_size', 'entry', 'fixup_counts', 'unsupported')}))
    for o in objs: print('obj', o['index'], hex(o['base']), hex(o['vsize']), hex(o['flags']))

if __name__ == '__main__':
    main()
