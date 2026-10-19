// Asset-level JV playback, sharing the game's verified picture decoder. This exposes
// source frames/palettes directly; the game's entrance/exit palette fades are not baked in.
import { decodeBlocks } from '../game/jvdec.js';
import { jvInfo, waveFile } from './formats.js';

export class JvClip {
  constructor(bytes) {
    this.bytes = bytes;
    this.info = jvInfo(bytes);
    const { width, height, frames, frameMs, audioRate } = this.info;
    if (width !== 320 || height !== 200) throw new Error('JV block decoding supports 320 × 200 pictures.');
    if (!frames || !frameMs || 104 + frames * 16 > bytes.length) throw new Error('Truncated or invalid JV frame index');
    if (audioRate > 192000) throw new Error('Unsupported JV audio rate');
    this.channels = (bytes[0x60] & 1) ? 2 : 1;
    this.duration = frames * frameMs / 1000;
    this.entries = [];
    this.audioBytes = 0;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 104 + frames * 16;
    for (let i = 0; i < frames; i++) {
      const p = 104 + i * 16;
      const size = v.getUint32(p, true), audio = v.getUint32(p + 4, true), video = v.getUint32(p + 8, true);
      const palette = !!bytes[p + 12], type = bytes[p + 14];
      if (offset + size > bytes.length) throw new Error(`Truncated JV frame ${i + 1}`);
      if (audio && bytes[p + 13] !== 0) throw new Error('Compressed JV audio is not supported');
      if (video && type > 2) throw new Error(`Unsupported JV picture type ${type}`);
      const picture = offset + audio + (palette ? 768 : 0);
      const pictureBytes = !video ? 0 : type === 2 ? 1 : video + (type === 0 ? width * height : 0);
      if (picture + pictureBytes > offset + size) throw new Error(`Invalid JV frame ${i + 1} layout`);
      this.entries.push({ offset, audio, video, palette, type, picture });
      this.audioBytes += audio;
      offset += size;
    }
    this.pixels = new Uint8Array(width * height);
    this.palette6 = new Uint8Array(768);
    this.palette = new Uint8Array(768);
    this.frame = -1;
    this.checkpoints = new Map();
  }

  seek(frame) {
    frame = Math.max(0, Math.min(this.info.frames - 1, Math.floor(frame)));
    if (!Number.isFinite(frame)) throw new Error('Invalid JV frame number');
    if (frame < this.frame) {
      let nearest = -1;
      for (const index of this.checkpoints.keys()) if (index <= frame && index > nearest) nearest = index;
      this.frame = nearest;
      if (nearest < 0) { this.pixels.fill(0); this.palette6.fill(0); }
      else { const snapshot = this.checkpoints.get(nearest); this.pixels.set(snapshot.pixels); this.palette6.set(snapshot.palette); }
    }
    while (this.frame < frame) {
      const index = ++this.frame, e = this.entries[index];
      if (e.palette) this.palette6.set(this.bytes.subarray(e.offset + e.audio, e.offset + e.audio + 768));
      if (e.video) {
        let p = e.picture;
        if (e.type === 2) this.pixels.fill(this.bytes[p]);
        else {
          if (e.type === 0) { this.pixels.set(this.bytes.subarray(p, p + this.pixels.length)); p += this.pixels.length; }
          // The original bit reader reads one lookahead byte even at a byte-aligned
          // boundary. Supply a zero sentinel there, but reject reads beyond that.
          const end = p + e.video;
          const memory = { u8: pos => {
            if (pos === end) return 0;
            if (pos < p || pos > end) throw new Error(`Truncated JV block stream at frame ${index + 1}`);
            return this.bytes[pos];
          } };
          decodeBlocks(memory, p, (o, value) => { this.pixels[o] = value; }, this.info.width, this.info.height);
        }
      }
      if (index % 60 === 0 && !this.checkpoints.has(index)) {
        // Bounded snapshots make backwards scrubbing quick without retaining every frame.
        if (this.checkpoints.size >= 24) this.checkpoints.delete(this.checkpoints.keys().next().value);
        this.checkpoints.set(index, { pixels: this.pixels.slice(), palette: this.palette6.slice() });
      }
    }
    for (let i = 0; i < 768; i++) this.palette[i] = Math.round((this.palette6[i] & 63) * 255 / 63);
    return { width: this.info.width, height: this.info.height, pixels: this.pixels, palette: this.palette };
  }

  audioWav() {
    // JV front-loads audio to fill its streaming ring. Concatenate samples in file
    // order, then trim/pad to the picture timeline (not one audio chunk per picture).
    const rate = this.info.audioRate || 11025;
    const length = Math.ceil(this.duration * rate) * this.channels;
    if (length > 128 * 1024 * 1024) throw new Error('JV audio exceeds the preview memory limit');
    const pcm = new Uint8Array(length).fill(128);
    let offset = 0;
    for (const e of this.entries) {
      const count = Math.min(e.audio, pcm.length - offset);
      if (count <= 0) { if (offset >= pcm.length) break; else continue; }
      pcm.set(this.bytes.subarray(e.offset, e.offset + count), offset);
      offset += count;
    }
    return waveFile(pcm, rate, this.channels);
  }
}
