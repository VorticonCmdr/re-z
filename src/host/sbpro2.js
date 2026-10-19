// The reference setup's music driver SBPRO2.MDI (Miles AIL 3 .MDI driver, "Creative Labs Sound
// Blaster Pro (new version)", OPL3 FM), translated from its 16-bit code: what the driver does
// with the MIDI stream and the timbre lists the Miles library sends it, down to the OPL3
// register writes. Host output only (src/host/sound.js); the game never sees the driver.
//
// The driver is not part of ZED.EXE: the user's install provides it (SBPRO2.MDI) and its timbre
// bank (SAMPLE.AD / SAMPLE.OPL, identical files, Miles Global Timbre Library). Nothing of either
// file is copied into the port: the driver's tables and initial state are read from the user's
// SBPRO2.MDI at run time, into a 64 KB image of its segment at the file's own offsets, and the
// translated code below works on that image like the original on its code segment. Offsets in
// the comments are offsets into the driver file (= its CS). Evidence: docs/re/NOTES.md "Sound
// output: the SBPRO2.MDI driver" [static: disassembly of the driver file].
//
// Driver functions used by the library (INT 66h, dispatch 0x132): 0x305 init (0x3e67: port
// set-up, chip reset 0x2c47, state reset 0x2fe1), 0x501 open the GTL file, 0x502 transmit MIDI
// messages (0x3ed8 -> 0x3b54 per message), 0x503 install a TIMB list (0x3f54), 0x504 timbre
// status, 0x505 timbre protection. The 4-op timbre path (timbre size 0x19, 0x381d) is gated:
// SAMPLE.AD holds only 2-op timbres (size 0x0e), so it is unreachable in the reference setup.

const SLOTS = 0x14; // 20 voice slots
const VOICES = 0x12; // 18 OPL3 2-op channels
const TIMBRES = 0xc0; // timbre cache entries

export class Sbpro2Driver {
  // mdi: bytes of SBPRO2.MDI; gtl: bytes of SAMPLE.AD; chip: { write(reg, value) }
  constructor(mdi, gtl, chip) {
    if (mdi.length < 0x409d || String.fromCharCode(...mdi.subarray(0, 7)) !== 'AIL3MDI') throw new Error('SBPRO2.MDI: not the supported driver file');
    this.m = new Uint8Array(0x10000);
    this.m.set(mdi.subarray(0, Math.min(mdi.length, 0x10000)));
    this.gtl = gtl;
    this.chip = chip;
    this.unsupported = []; // gated paths reached (host diagnostics)
    this.gtlOpen = !!gtl; // function 0x501: the handle at 0x5a0 (-1 when the file did not open)
    this.chipReset(); // 0x2c47
    this.stateReset(); // 0x2fe1
  }

  b(o) { return this.m[o & 0xffff]; }
  sb(o) { return (this.m[o & 0xffff] << 24) >> 24; }
  w(o) { return this.m[o & 0xffff] | (this.m[(o + 1) & 0xffff] << 8); }
  setb(o, v) { this.m[o & 0xffff] = v; }
  setw(o, v) { this.m[o & 0xffff] = v; this.m[(o + 1) & 0xffff] = v >> 8; }
  gate(where, what) { this.unsupported.push(`SBPRO2.MDI 0x${where.toString(16)}: ${what}`); }

  // 0x2ad7: register BL of array BH (index port base + 2*BH), value CL
  out(reg, v) { this.chip.write(reg & 0x1ff, v & 0xff); }
  // 0x2aa4: operator register: array [0xc7f + op], register [0xc5b + op] + reg
  opWrite(op, reg, v) {
    op &= 0xff;
    this.out((this.b(0xc7f + op) << 8) | ((this.b(0xc5b + op) + reg) & 0xff), v);
  }
  // 0x2abe: channel register: array [0xcb5 + ch], register [0xca3 + ch] + reg
  chWrite(ch, reg, v) {
    this.out((this.b(0xcb5 + ch) << 8) | ((this.b(0xca3 + ch) + reg) & 0xff), v);
  }

  // 0x2c47: OPL3 mode, no 4-op channels, then every register from the tables 0xa3d (array 0,
  // registers 1..0xf5) and 0xb32 (array 1)
  chipReset() {
    this.out(0x105, 1);
    this.out(0x104, 0);
    this.setb(0x140c, 0);
    for (let r = 1; r <= 0xf5; r++) this.out(r, this.b(0xa3c + r));
    for (let r = 0x101; r <= 0x1f5; r++) this.out(r, this.b(0xa31 + r));
  }

  // 0x2fe1: timbre memory 0x1a83 (0x1000 bytes), empty cache, channels without timbre, free
  // slots and voices, percussion map 0xff
  stateReset() {
    this.setw(0x13fb, 0x1a83);
    this.setw(0x13ff, 0x1000);
    this.setw(0x1401, 0);
    this.setw(0xd37, 0);
    this.setw(0xd39, 0);
    for (let i = 0; i < TIMBRES; i++) this.setb(0x133b + i, 0);
    for (let c = 0; c < 16; c++) {
      this.setb(0x1989 + c, 0xff);
      this.setb(0x1a39 + c, 0);
      this.setb(0x19a9 + c, 0xff);
      this.setb(0x1999 + c, 0);
    }
    for (let s = 0; s < SLOTS; s++) this.setb(0x1485 + s, 0);
    for (let v = 0; v < VOICES; v++) this.setb(0x1a49 + v, 0xff);
    for (let k = 0; k < 0x80; k++) this.setb(0x19b9 + k, 0xff);
    this.setw(0x1403, 0);
    this.setw(0x1405, 0);
    this.setb(0x1407, 0);
    this.setw(0x1408, 0xffff);
    this.setw(0x140a, 0xffff);
  }

  // 0x2ca6: cache index of timbre (bank << 8 | patch), or 0xffff
  findTimbre(ax) {
    for (let i = 0; i < TIMBRES; i++) {
      if ((this.b(0x133b + i) & 0x80) && this.b(0x11bb + i) === (ax >> 8) && this.b(0x127b + i) === (ax & 0xff)) return i;
    }
    return 0xffff;
  }

  // 0x2de3: evict the least recently used unprotected timbre (32-bit stamps 0xd3b / 0xebb)
  evict() {
    let lo = 0xffff;
    let hi = 0xffff;
    let victim = 0xffff;
    for (let i = 0; i < TIMBRES; i++) {
      const f = this.b(0x133b + i);
      if (!(f & 0x80) || (f & 0x40)) continue;
      const h = this.w(0xebb + i * 2);
      const l = this.w(0xd3b + i * 2);
      if (h > hi) continue;
      if (h === hi && l > lo) continue;
      lo = l;
      hi = h;
      victim = i;
    }
    if (victim === 0xffff) return false;
    const off = this.w(0x103b + victim * 2); // -0x6
    const base = this.w(0x13fb);
    const size = this.w(base + off); // -0x4
    // compact the timbre memory over the victim
    const src = base + off + size;
    const n = (base + this.w(0x1401) - src) & 0xffff;
    this.m.copyWithin(base + off, src, src + n);
    this.setb(0x133b + victim, 0);
    this.setw(0x1401, this.w(0x1401) - size);
    for (let c = 0; c < 16; c++) if (this.b(0x1989 + c) !== 0xff && this.b(0x1989 + c) === victim) this.setb(0x1989 + c, 0xff);
    for (let k = 0; k < 0x80; k++) if (this.b(0x19b9 + k) === victim) this.setb(0x19b9 + k, 0xff);
    for (let i = 0; i < TIMBRES; i++) {
      if (!(this.b(0x133b + i) & 0x80)) continue;
      const o = this.w(0x103b + i * 2);
      if (o > off) this.setw(0x103b + i * 2, o - size);
    }
    const abs = (off + base) & 0xffff;
    for (let s = 0; s < SLOTS; s++) {
      if (this.b(0x1485 + s) === 0) continue;
      const p = this.w(0x140d + s * 2);
      if (p < abs) continue;
      if (p === abs) {
        this.releaseVoice(s);
        this.setb(0x1485 + s, 0);
      } else this.setw(0x140d + s * 2, p - size);
    }
    return true;
  }

  // 0x2f15: install timbre (bank << 8 | patch) from `data` (its first word is its size)
  install(ax, data) {
    let idx = this.findTimbre(ax);
    if (idx === 0xffff) {
      if (!data) return;
      for (;;) {
        let di = 0;
        while (di < TIMBRES && (this.b(0x133b + di) & 0x80)) di++;
        if (di < TIMBRES) {
          const size = data[0] | (data[1] << 8);
          const end = (size + this.w(0x1401)) & 0xffff;
          if (end <= this.w(0x13ff)) {
            const off = this.w(0x1401);
            this.setw(0x1401, end);
            idx = di;
            this.setb(0x127b + di, ax & 0xff);
            this.setb(0x11bb + di, ax >> 8);
            this.setb(0x133b + di, 0x80);
            const lo = this.w(0xd37);
            const hi = this.w(0xd39);
            this.setw(0xd37, lo + 1);
            this.setw(0xd39, hi + (lo === 0xffff ? 1 : 0));
            this.setw(0xd3b + di * 2, lo);
            this.setw(0xebb + di * 2, hi);
            this.setw(0x103b + di * 2, off);
            const base = this.w(0x13fb);
            for (let i = 0; i < size; i++) this.setb(base + off + i, data[i] ?? 0);
            break;
          }
        }
        if (!this.evict()) { // the original loops forever here (every cached timbre protected)
          this.gate(0x2f63, 'timbre cache full of protected timbres');
          return;
        }
      }
    }
    for (let c = 0; c < 16; c++) {
      if (this.b(0x19a9 + c) === (ax & 0xff) && this.b(0x1999 + c) === (ax >> 8)) this.setb(0x1989 + c, idx & 0xff);
    }
  }

  // 0x2d8b: the first entry of the TIMB list (copied to 0x370) not in the cache, or 0xffff
  nextUninstalled() {
    if (this.w(0x370) !== 0x4954 || this.w(0x372) !== 0x424d) return 0xffff; // 'TIMB'
    let si = 0x378;
    let n = this.w(si);
    for (;;) {
      si += 2;
      const ax = this.w(si);
      if (this.findTimbre(ax) === 0xffff) return ax;
      n = (n - 1) & 0xffff;
      if (n === 0) return 0xffff;
    }
  }

  // function 0x503 (0x3f54): install the timbres of a TIMB list (0x200 bytes from the library);
  // returns the status (1 all installed, 0 a timbre is missing or the GTL file is not open) and
  // the timbre word the driver leaves in BX
  installTimbreList(list) {
    this.m.set(list.subarray(0, 0x200), 0x370);
    for (;;) {
      const ax = this.nextUninstalled();
      if (ax === 0xffff) return { status: 1, timbre: this.w(0x128) };
      this.setw(0x128, ax);
      if (!this.gtlOpen) return { status: 0, timbre: ax };
      // the GTL directory: 6-byte records (patch, bank, dword offset) up to bank 0xff
      let off = -1;
      for (let p = 0; p + 6 <= this.gtl.length; p += 6) {
        const pb = this.gtl[p] | (this.gtl[p + 1] << 8);
        if (this.gtl[p + 1] === 0xff) break;
        if (pb === ax) {
          off = (this.gtl[p + 2] | (this.gtl[p + 3] << 8) | (this.gtl[p + 4] << 16) | (this.gtl[p + 5] << 24)) >>> 0;
          break;
        }
      }
      if (off < 0) return { status: 0, timbre: ax };
      const buf = new Uint8Array(0x200);
      buf.set(this.gtl.subarray(off, Math.min(off + 0x200, this.gtl.length)));
      this.m.set(buf, 0x5a2);
      this.install(ax, buf);
    }
  }

  // --- voices -------------------------------------------------------------------------------

  // 0x3085: give slot si a free OPL3 channel (round robin from [0x1408]) or steal one (0x36f6)
  assignVoice(si) {
    if (this.b(0x1499 + si) === 3) {
      this.gate(0x30e1, '4-op voice');
      return;
    }
    let bx = this.w(0x1408);
    for (let dx = 0; dx < VOICES; dx++) {
      bx = (bx + 1) & 0xffff;
      if (bx === VOICES) bx = 0;
      this.setw(0x1408, bx);
      if (this.b(0x1a49 + bx) !== 0xff) continue;
      this.setb(0x14ad + si, bx);
      const ch = this.b(0x14c1 + si);
      this.setb(0x1a39 + ch, this.b(0x1a39 + ch) + 1);
      this.setb(0x1a49 + bx, ch);
      this.setb(0x1539 + si, 0xf9);
      this.update(si);
      return;
    }
    this.steal();
  }

  // 0x3127: key off and free the OPL3 channel of slot si
  releaseVoice(si) {
    if (this.b(0x14ad + si) === 0xff) return;
    this.setb(0x1561 + si, this.b(0x1561 + si) & ~0x20);
    this.setb(0x1539 + si, this.b(0x1539 + si) | 1);
    this.update(si);
    const ch = this.b(0x14c1 + si);
    this.setb(0x1a39 + ch, this.b(0x1a39 + ch) - 1);
    const v = this.b(0x14ad + si);
    if (this.b(0x1499 + si) === 3) this.setb(0x1a4c + v, 0xff);
    this.setb(0x1a49 + v, 0xff);
    this.setb(0x14ad + si, 0xff);
    const t = this.b(0x1499 + si);
    if (t === 3 || t === 0) this.setb(0x1485 + si, 0);
  }

  // 0x36f6: priorities (0x16dd minus the channel's voice count, 0xffff with controller 0x70 >=
  // 64): while a waiting slot outranks the lowest voiced one, it takes that slot's voice
  steal() {
    let active = 0;
    for (let si = 0; si < SLOTS; si++) {
      if (this.b(0x1485 + si) === 0) continue;
      active++;
      const ch = this.b(0x14c1 + si) & 0xf;
      let ax = this.sb(0x1979 + ch) >= 0x40 ? 0xffff : this.w(0x16dd + si * 2);
      ax -= this.b(0x1a39 + ch);
      if (ax < 0) ax = 0;
      this.setw(0x1a5b + si * 2, ax);
    }
    for (;;) {
      let ax = 0;
      let dx = 0xffff;
      let cx = 0xffff;
      let waiting = 0;
      let victim = 0;
      let victim4 = 0;
      for (let si = 0; si < SLOTS; si++) {
        if (this.b(0x1485 + si) === 0) continue;
        const di = this.w(0x1a5b + si * 2);
        const v = this.b(0x14ad + si);
        if (v === 0xff) {
          if (di >= ax) {
            ax = di;
            waiting = si;
          }
          continue;
        }
        if (this.b(0xcc7 + v) !== 0 && di <= cx) {
          cx = di;
          victim4 = si;
        }
        if (di <= dx) {
          dx = di;
          victim = si;
        }
      }
      if (ax < dx || ax === 0) return;
      let si = victim;
      if (this.b(0x1499 + waiting) === 3) {
        si = victim4;
        if (this.b(0x1499 + si) !== 3) this.gate(0x37b2, '4-op voice stealing');
      }
      const v = this.b(0x14ad + si);
      this.releaseVoice(si);
      this.setb(0x14ad + waiting, v);
      const ch = this.b(0x14c1 + waiting);
      this.setb(0x1a39 + ch, this.b(0x1a39 + ch) + 1);
      this.setb(0x1a49 + v, ch);
      if (this.b(0x1499 + waiting) === 3) this.setb(0x1a4c + v, ch);
      this.setb(0x1539 + waiting, 0xf9);
      this.update(waiting);
      if (--active === 0) return;
    }
  }

  // 0x38f1: unpack a 2-op timbre (slot si's timbre pointer) into the slot's register images
  init2op(si) {
    const t = this.w(0x140d + si * 2);
    const tb = (o) => this.b(t + o);
    const sw = (o, v) => this.setw(o + si * 2, v);
    this.setb(0x1561 + si, 0x20); // key on
    this.setb(0x1499 + si, 0);
    sw(0x145d, 0xffff);
    sw(0x16dd, 0x7fff);
    this.setb(0x1575 + si, tb(8) & 1); // connection
    sw(0x16b5, (tb(8) << 12) & 0xffff); // feedback / connection
    this.setb(0x1589 + si, tb(4) & 0xc0); // modulator KSL
    sw(0x172d, ((~tb(4) & 0x3f) << 10) & 0xffff); // modulator output level
    this.setb(0x159d + si, tb(0xa) & 0xc0); // carrier KSL
    sw(0x1705, ((~tb(0xa) & 0x3f) << 10) & 0xffff);
    this.setb(0x15b1 + si, tb(3) & 0xf0); // modulator AM/VIB/EG/KSR
    sw(0x168d, (tb(3) << 12) & 0xffff); // modulator multiple
    this.setb(0x15c5 + si, tb(9) & 0xf0);
    sw(0x1665, (tb(9) << 12) & 0xffff);
    this.setb(0x15d9 + si, tb(5)); // modulator AR/DR
    this.setb(0x1601 + si, tb(6)); // modulator SL/RR
    this.setb(0x15ed + si, tb(0xb)); // carrier AR/DR
    this.setb(0x1615 + si, tb(0xc)); // carrier SL/RR
    sw(0x163d, tb(0xd) | (tb(7) << 8)); // waveforms (carrier, modulator)
    this.setb(0x1629 + si, this.b(0x1575 + si) | 2); // which operators follow the volume
    this.setb(0x1539 + si, 0xf9);
  }

  // 0x3184: write the OPL3 registers of slot si's voice that its update flags 0x1539 name:
  // 0x80 AM/VIB/EG/KSR/MULT (vibrato forced on with modulation >= 64), 0x40 output levels
  // (scaled by volume x expression x velocity), 0x20 envelopes, 0x10 waveforms, 0x08
  // feedback/connection and the A/B outputs by pan, 0x01 frequency and key
  update(si) {
    const voice = this.b(0x14ad + si);
    if (voice === 0xff) return;
    let vol = 0;
    if (this.b(0x1539 + si) & 0x40) {
      const ch = this.b(0x14c1 + si) & 0xf;
      let a = ((this.b(0x1909 + ch) * this.b(0x1949 + ch)) << 1) >> 8 & 0xff;
      if (a !== 0) a = (a + 1) & 0xff;
      a = ((a * this.b(0x1511 + si)) << 1) >> 8 & 0xff;
      if (a !== 0) a = (a + 1) & 0xff;
      vol = a;
    }
    if (this.b(0x1499 + si) === 3) {
      this.gate(0x31eb, '4-op voice update');
      return;
    }
    // a 2-op voice: its 4-op enable bit off; when that changes, silence the paired operators
    let cl = this.b(0x140c);
    const dl = this.b(0xd0f + voice);
    cl &= ~dl & 0xff;
    if (cl !== this.b(0x140c)) {
      this.setb(0x140c, cl);
      this.out(0x104, cl);
      this.opWrite(this.b(0xceb + voice), 0x80, 0x0f);
      this.opWrite(this.b(0xcfd + voice), 0x80, 0x0f);
      this.chWrite(this.b(0xcd9 + voice), 0xb0, 0);
    }
    // first operator pair (0x3364)
    const L = {
      ch: voice, mod: this.b(0xc37 + voice), car: this.b(0xc49 + voice),
      w16: this.w(0x168d + si * 2), w18: this.w(0x1665 + si * 2), b1a: this.b(0x15b1 + si), b1c: this.b(0x15c5 + si),
      w1e: this.w(0x172d + si * 2), w20: this.w(0x1705 + si * 2), b22: this.b(0x1589 + si), b24: this.b(0x159d + si),
      b26: this.b(0x15d9 + si), b28: this.b(0x15ed + si), b2a: this.b(0x1601 + si), b2c: this.b(0x1615 + si),
      w30: this.w(0x16b5 + si * 2), w2e: this.w(0x163d + si * 2), b32: this.b(0x1575 + si), b14: this.b(0x1629 + si),
    };
    const flags = () => this.b(0x1539 + si);
    const clear = (bit) => this.setb(0x1539 + si, this.b(0x1539 + si) & ~bit);
    const ch = this.b(0x14c1 + si) & 0xf;
    if (flags() & 0x80) { // 0x3409
      const vib = this.sb(0x1959 + ch) >= 0x40 ? 0x40 : 0;
      this.opWrite(L.mod, 0x20, ((L.w16 >> 12) & 0xff) | vib | L.b1a);
      this.opWrite(L.car, 0x20, ((L.w18 >> 12) & 0xff) | vib | L.b1c);
      clear(0x80);
    }
    if (flags() & 0x40) { // 0x346a
      let bl = (L.w1e >> 2) >> 8 & 0xff;
      if (L.b14 & 1) bl = Math.floor((bl * vol) / 0x7f) & 0xff;
      this.opWrite(L.mod, 0x40, (~bl & 0x3f) | L.b22);
      bl = (L.w20 >> 2) >> 8 & 0xff;
      if (L.b14 & 2) bl = Math.floor((bl * vol) / 0x7f) & 0xff;
      this.opWrite(L.car, 0x40, (~bl & 0x3f) | L.b24);
      clear(0x40);
    }
    if (flags() & 0x20) { // 0x34de
      this.opWrite(L.mod, 0x60, L.b26);
      this.opWrite(L.car, 0x60, L.b28);
      this.opWrite(L.mod, 0x80, L.b2a);
      this.opWrite(L.car, 0x80, L.b2c);
      clear(0x20);
    }
    if (flags() & 0x10) { // 0x3542
      this.opWrite(L.car, 0xe0, L.w2e & 0xff);
      this.opWrite(L.mod, 0xe0, L.w2e >> 8);
      clear(0x10);
    }
    if (flags() & 0x08) { // 0x3578
      let al = (L.b32 & 1) | ((L.w30 >> 4) >> 8 & 0x0e) | 0x30;
      const pan = this.b(0x1919 + ch);
      if (pan <= 0x1b) al &= ~0x10;
      else if (pan >= 0x64) al &= ~0x20;
      this.chWrite(L.ch, 0xc0, al);
      clear(0x08);
    }
    if (flags() & 0x01) { // 0x35c2
      if (this.b(0x1499 + si) === 2) this.gate(0x36ab, 'fixed-frequency slot type 2');
      else if (!(this.b(0x1561 + si) & 0x20)) {
        this.chWrite(L.ch, 0xb0, this.b(0x154d + si) & ~0x20);
      } else {
        const fr = this.frequency(si);
        this.chWrite(L.ch, 0xa0, fr & 0xff);
        const b0 = ((fr >> 8) | this.b(0x1561 + si)) & 0xff;
        this.setb(0x154d + si, b0);
        this.chWrite(L.ch, 0xb0, b0);
      }
      clear(0x01);
    }
  }

  // 0x35fa: F-number and block of slot si: pitch (1/16 semitones) from the note, the
  // timbre's transposition and the pitch bend times the bend range (controller 6), folded
  // into the 8 octaves; F-number table 0x7fd (12 notes x 16 steps), octave 0x97d, note 0x9dd
  frequency(si) {
    const ch = this.b(0x14c1 + si);
    let ax = (((this.b(0x1939 + ch) << 7) & 0xffff) | this.b(0x1929 + ch)) & 0xffff;
    ax = (ax - 0x2000) & 0xffff;
    ax = ((ax << 16) >> 16) >> 5; // SAR 5
    ax = Math.imul(ax, this.b(0x18f9 + ch)) & 0xffff; // IMUL CX: AX = low word
    let bx = this.b(0x14d5 + si) + this.sb(0x14fd + si); // note + transposition (CBW)
    bx -= 0x18;
    do bx += 0xc; while (bx < 0);
    bx += 0xc;
    do bx -= 0xc; while (bx > 0x5f);
    ax = (ax & 0xff) | ((((ax >> 8) + bx) & 0xff) << 8); // ADD AH,BL
    ax = (ax + 8) & 0xffff;
    let p = ((ax << 16) >> 16) >> 4; // SAR 4
    p -= 0xc0;
    do p += 0xc0; while (p < 0);
    p += 0xc0;
    do p -= 0xc0; while (p > 0x5ff);
    const semi = p >> 4; // 0..95
    const note = this.b(0x9dd + semi);
    let f = this.w(0x7fd + note * 32 + ((p << 1) & 0x1f));
    let bl = (this.b(0x97d + semi) - 1) & 0xff;
    if (f & 0x8000) bl = (bl + 1) & 0xff;
    if (bl & 0x80) {
      bl = (bl + 1) & 0xff;
      f = ((f << 16) >> 16) >> 1; // SAR AX,1
      f &= 0xffff;
    }
    bl = (bl << 2) & 0xff;
    const ah = (((f >> 8) & 3) | bl) & 0xff;
    return (ah << 8) | (f & 0xff);
  }

  // --- MIDI ---------------------------------------------------------------------------------

  // 0x39cc: note off: every playing slot of the channel with that key releases its voice, or
  // is marked sustained (controller 64 >= 64)
  noteOff(ch, key) {
    for (let si = 0; si < SLOTS; si++) {
      if (this.b(0x1485 + si) !== 1 || this.b(0x14e9 + si) !== key || this.b(0x14c1 + si) !== ch) continue;
      if (this.sb(0x1969 + ch) >= 0x40) {
        this.setb(0x1525 + si, 1);
        continue;
      }
      const t = this.b(0x1499 + si);
      if (t === 3 || t === 0) {
        this.releaseVoice(si);
        this.setb(0x1485 + si, 0);
      } else this.setw(0x145d + si * 2, 1);
    }
  }

  // 0x3a2f: note on: the channel's timbre (channel 10: the bank-127 timbre of the key, a
  // fixed note), a free slot, the timbre unpacked, a voice assigned
  noteOn(ch, key, vel) {
    let bl = this.b(0x1989 + ch);
    if (ch === 9) {
      bl = this.b(0x19b9 + key);
      if (bl === 0xff) {
        bl = this.findTimbre(0x7f00 | key) & 0xff;
        this.setb(0x19b9 + key, bl);
      }
    }
    if (bl === 0xff) return;
    const t = (this.w(0x13fb) + this.w(0x103b + bl * 2)) & 0xffff;
    const lo = this.w(0xd37);
    this.setw(0xd37, lo + 1);
    if (lo === 0xffff) this.setw(0xd39, this.w(0xd39) + 1);
    this.setw(0xd3b + bl * 2, this.w(0xd37));
    this.setw(0xebb + bl * 2, this.w(0xd39));
    let si = 0;
    while (si < SLOTS && this.b(0x1485 + si) !== 0) si++;
    if (si === SLOTS) return;
    this.setb(0x14c1 + si, ch);
    this.setb(0x14e9 + si, key);
    let al = 0;
    let cl = this.b(t + 2);
    if (ch !== 9) {
      al = cl;
      cl = key;
    }
    this.setb(0x14d5 + si, cl); // note
    this.setb(0x14fd + si, al); // transposition
    this.setb(0x1511 + si, this.b(0xc27 + ((vel & 0xff) >> 3))); // velocity scale
    this.setw(0x140d + si * 2, t);
    this.setb(0x1485 + si, 1);
    this.setb(0x1525 + si, 0);
    const size = this.w(t);
    if (size === 0x19) {
      this.gate(0x3b03, '4-op timbre');
      return;
    }
    if (size !== 0x0e) return;
    this.init2op(si);
    this.setb(0x14ad + si, 0xff);
    this.assignVoice(si);
  }

  // 0x3b1e: controller 64 off: the sustained slots of the channel get their note off (with
  // the slot's note 0x14d5 as key, as the original does)
  releaseSustain(ch) {
    for (let si = 0; si < SLOTS; si++) {
      if (this.b(0x1485 + si) !== 0 && this.b(0x14c1 + si) === ch && this.b(0x1525 + si) !== 0) {
        this.noteOff(ch, this.b(0x14d5 + si));
      }
    }
  }

  // flag the channel's active slots and write their registers (0x3c53)
  touch(ch, flags) {
    for (let si = 0; si < SLOTS; si++) {
      if (this.b(0x1485 + si) === 0 || this.b(0x14c1 + si) !== ch) continue;
      this.setb(0x1539 + si, this.b(0x1539 + si) | flags);
      this.update(si);
    }
  }

  // 0x3b54: one MIDI channel message
  message(status, d1, d2) {
    const ch = status & 0xf;
    const st = status & 0xf0;
    d1 &= 0xff;
    d2 &= 0xff;
    switch (st) {
      case 0x90:
        if (d2 !== 0) this.noteOn(ch, d1, d2);
        else this.noteOff(ch, d1);
        return;
      case 0x80:
        this.noteOff(ch, d1);
        return;
      case 0xe0:
        this.setb(0x1929 + ch, d1);
        this.setb(0x1939 + ch, d2);
        this.touch(ch, 0x01);
        return;
      case 0xc0: {
        this.setb(0x19a9 + ch, d1);
        this.setb(0x1989 + ch, this.findTimbre((this.b(0x1999 + ch) << 8) | d1) & 0xff);
        return;
      }
      case 0xb0:
        break;
      default:
        return;
    }
    switch (d1) {
      case 0x72: this.setb(0x1999 + ch, d2); return; // timbre bank
      case 0x70: this.setb(0x1979 + ch, d2); return; // voice protection
      case 0x71: { // timbre protection
        const t = this.b(0x1989 + ch);
        if (t === 0xff) return;
        let f = this.b(0x133b + t) & ~0x40;
        if ((d2 << 24) >> 24 >= 0x40) f |= 0x40;
        this.setb(0x133b + t, f);
        return;
      }
      case 0x01: this.setb(0x1959 + ch, d2); this.touch(ch, 0x80); return;
      case 0x07: this.setb(0x1909 + ch, d2); this.touch(ch, 0x40); return;
      case 0x0b: this.setb(0x1949 + ch, d2); this.touch(ch, 0x40); return;
      case 0x0a: this.setb(0x1919 + ch, d2); this.touch(ch, 0x08); return;
      case 0x40:
        this.setb(0x1969 + ch, d2);
        if ((d2 << 24) >> 24 < 0x40) this.releaseSustain(ch);
        return;
      case 0x79: // reset all controllers
        this.setb(0x1969 + ch, 0);
        this.releaseSustain(ch);
        this.setb(0x1959 + ch, 0);
        this.setb(0x1949 + ch, 0x7f);
        this.setb(0x1929 + ch, 0);
        this.setb(0x1939 + ch, 0x40);
        this.touch(ch, 0xc1);
        return;
      case 0x7b: // all notes off
        for (let si = 0; si < SLOTS; si++) {
          if (this.b(0x1485 + si) === 1 && this.b(0x14c1 + si) === ch) this.noteOff(ch, this.b(0x14d5 + si));
        }
        return;
      case 0x06: this.setb(0x18f9 + ch, d2); return; // data entry: pitch bend range
      default:
    }
  }
}
