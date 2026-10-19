// Standalone inspection helpers. Game simulation continues to use its original loaders.
const text = (b, a, n) => String.fromCharCode(...b.subarray(a, a + n));

export function iffChunks(bytes, start = 0, end = bytes.length) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  for (let p = start; p + 8 <= end;) {
    const id = text(bytes, p, 4), size = view.getUint32(p + 4);
    if (p + 8 + size > end) throw new Error(`Truncated ${id} chunk`);
    out.push({ id, start: p, data: bytes.subarray(p + 8, p + 8 + size), size });
    p += 8 + size + (size & 1);
  }
  return out;
}

export function decodeLbm(bytes) {
  if (text(bytes, 0, 4) !== 'FORM') throw new Error('Not an IFF image');
  const type = text(bytes, 8, 4);
  if (!['PBM ', 'ILBM'].includes(type)) throw new Error(`Unsupported IFF type: ${type}`);
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4);
  if (length + 8 > bytes.length) throw new Error('Truncated IFF image');
  const chunks = iffChunks(bytes, 12, length + 8);
  const header = chunks.find(c => c.id === 'BMHD')?.data;
  const body = chunks.find(c => c.id === 'BODY')?.data;
  const palette = chunks.find(c => c.id === 'CMAP')?.data;
  if (!header || header.length < 20 || !body || !palette) throw new Error('Missing image header, palette or pixels');
  const h = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = h.getUint16(0), height = h.getUint16(2), planes = header[8], mask = header[9], compression = header[10];
  if (!width || !height || width * height > 16777216 || planes > 8 || mask > 2 || compression > 1) throw new Error('Unsupported image layout');
  const pixels = new Uint8Array(width * height), alpha = new Uint8Array(width * height).fill(255);
  let p = 0;
  function row(n) {
    const out = new Uint8Array(n);
    for (let j = 0; j < n;) {
      if (p >= body.length) throw new Error('Truncated image row');
      if (!compression) {
        if (p + n > body.length) throw new Error('Truncated image row');
        out.set(body.subarray(p, p + n)); p += n; return out;
      }
      const control = body[p++];
      if (control === 128) continue;
      const count = control < 128 ? control + 1 : 257 - control;
      if (j + count > n) throw new Error('Image run crosses a row boundary');
      if (control < 128) {
        if (p + count > body.length) throw new Error('Truncated image literal');
        out.set(body.subarray(p, p + count), j); p += count;
      } else {
        if (p >= body.length) throw new Error('Truncated image run');
        out.fill(body[p++], j, j + count);
      }
      j += count;
    }
    return out;
  }
  for (let y = 0; y < height; y++) {
    if (type === 'PBM ') pixels.set(row((width + 1) & ~1).subarray(0, width), y * width);
    else {
      const stride = ((width + 15) >> 4) * 2;
      for (let plane = 0; plane < planes + (mask === 1 ? 1 : 0); plane++) {
        const data = row(stride);
        for (let x = 0; x < width; x++) {
          const bit = (data[x >> 3] >> (7 - (x & 7))) & 1;
          if (plane === planes) alpha[y * width + x] = bit * 255;
          else pixels[y * width + x] |= bit << plane;
        }
      }
    }
  }
  if (mask === 2) for (let i = 0; i < pixels.length; i++) if (pixels[i] === h.getUint16(12)) alpha[i] = 0;
  return { width, height, pixels, palette, alpha, type: type.trim() };
}

export function jvInfo(bytes) {
  if (bytes.length < 0x68 || text(bytes, 0, 2) !== 'JV') throw new Error('Invalid JV header');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint16(0x50, true), height: v.getUint16(0x52, true), frames: v.getUint16(0x54, true), frameMs: v.getUint16(0x56, true), audioRate: v.getUint32(0x5c, true) };
}

// A bounded, single traversal audition of an XMIDI sequence. Interactive Miles branches
// and FOR/NEXT loops are intentionally not followed; the viewer labels that distinction.
export function inspectXmi(bytes) {
  const sequences = [];
  function walk(start, end) {
    for (const c of iffChunks(bytes, start, end)) {
      if (['FORM', 'CAT ', 'LIST'].includes(c.id)) {
        const type = text(c.data, 0, 4);
        if (c.id === 'FORM' && type === 'XMID') {
          const chunks = iffChunks(bytes, c.start + 12, c.start + 8 + c.size);
          const evnt = chunks.find(k => k.id === 'EVNT');
          const timb = chunks.find(k => k.id === 'TIMB');
          if (evnt) sequences.push({ data: evnt.data, timbres: timb ? bytes.slice(timb.start, timb.start + 8 + timb.size) : null });
        } else walk(c.start + 12, c.start + 8 + c.size);
      }
    }
  }
  walk(0, bytes.length);
  if (!sequences.length) throw new Error('No XMIDI sequence found');
  return sequences;
}

export function xmiEvents(sequence) {
  const data = sequence.data, events = [];
  let p = 0, tick = 0, advanced = false;
  const take = () => { if (p >= data.length) throw new Error('Truncated XMIDI event'); return data[p++]; };
  const varlen = () => { let n = 0; for (let i = 0; i < 4; i++) { const b = take(); n = n * 128 + (b & 127); if (!(b & 128)) return n; } throw new Error('Invalid XMIDI variable length'); };
  while (p < data.length) {
    const status = take();
    if (status < 128) { tick += status; continue; }
    if (status === 255 || status === 240 || status === 247) {
      const type = status === 255 ? take() : 0;
      const len = varlen(); if (p + len > data.length) throw new Error('Truncated XMIDI payload');
      p += len; if (status === 255 && type === 47) break;
      continue;
    }
    const kind = status & 240;
    if (kind < 128 || kind > 224) throw new Error('Unsupported XMIDI event');
    const d1 = take(), d2 = kind === 192 || kind === 208 ? 0 : take();
    if (d1 > 127 || d2 > 127) throw new Error('Invalid MIDI data');
    if (kind === 176 && d1 >= 116 && d1 <= 119) { advanced = true; continue; }
    events.push({ tick, status, d1, d2 });
    if (kind === 144) events.push({ tick: tick + varlen(), status: 128 | (status & 15), d1, d2: 0 });
  }
  events.sort((a, b) => a.tick - b.tick);
  return { events, seconds: Math.max(tick, events.at(-1)?.tick || 0) / 120, advanced };
}

export function waveFile(samples, rate, channels = 1, bits = 8) {
  const bytes = samples.byteLength, out = new Uint8Array(44 + bytes), v = new DataView(out.buffer);
  const put = (offset, s) => { for (let i = 0; i < s.length; i++) out[offset + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, channels, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * bits / 8, true); v.setUint16(32, channels * bits / 8, true); v.setUint16(34, bits, true);
  put(36, 'data'); v.setUint32(40, bytes, true); out.set(new Uint8Array(samples.buffer, samples.byteOffset, bytes), 44);
  return out;
}

export function soundList(bytes) {
  const entries = [];
  for (const line of new TextDecoder().decode(bytes).split(/\r?\n/)) {
    const m = /^\s*\d+\s+(\S+\.raw)\s+\d+\s+([MS])\s+(-?\d+)\s+(\d+)\s+(\d+)/i.exec(line);
    if (m) entries.push({ name: m[1].toUpperCase(), channels: m[2].toUpperCase() === 'S' ? 2 : 1, loops: +m[3], rate: +m[4], volume: +m[5] });
  }
  return entries;
}
