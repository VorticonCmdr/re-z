// Sound output of a session: what the original's sound card would play, rendered from the
// simulation's audio outputs. DOM-free (the browser layer src/ui/audio.js plays the PCM).
//
// Strictly an output: the provider below forwards every Miles environment call to the
// reference provider (src/game/ail.js referenceAudio: the DMA clock model, the XMIDI answers)
// unchanged and only observes. Nothing here returns a value to the game or changes the DMA
// clock; tests/unit/replay.test.js checks that a run with this output equals one without.
//
// Time is simulated time: the Miles PIT interrupts (audio.pitInterrupt(us), 5000 us each) the
// simulation delivers. Per PIT interval the output renders round(us * rate / 1e6) frames at the
// host rate:
//   - digital: the sound card plays the DMA buffer (two halves of [dig+0x48] = 1024 frames,
//     8-bit unsigned stereo at 11025 Hz) that the mixer's copy FUN_000bd3eb fills
//     (audio.dmaWrite(half, bytes), src/game/miles.js), at the position the reference DMA
//     clock gives (audio.dmaPosition(): the half playing and the time into it; 1024 frames per
//     half period), silent while the DMA is stopped. Each host frame takes the card frame
//     playing at its midpoint (zero-order hold) [approx: output stage only; the card's DAC
//     filter is not modelled];
//   - music: the MIDI channel messages the XMIDI sequencer sends to the .MDI driver
//     (audio.midiMessage / audio.midiSysex) go to a synthesizer (this.music, see
//     src/host/opl.js), applied at the PIT interrupt in which the sequencer sent them.
// The rendered frames queue as interleaved stereo Float32 chunks; take() hands them to the
// player. Without a rate (sound not enabled) nothing is rendered.
export class SoundOutput {
  constructor({ rate = null, maxQueuedSeconds = 2 } = {}) {
    this.rate = rate;
    this.maxQueuedSeconds = maxQueuedSeconds;
    this.dma = new Uint8Array(2 * 1024 * 2).fill(0x80); // the DMA buffer as the card sees it
    this.halfFrames = 1024;
    this.stereo = true;
    this.music = null; // { message(status, d1, d2), sysex(bytes), render(buf, offset, n, rate) }
    this.frac = 0;
    this.queue = [];
    this.queued = 0;
    this.stats = { dmaWrites: 0, midiMessages: 0, frames: 0 };
  }

  setRate(rate) {
    this.rate = rate;
    this.frac = 0;
    this.queue = [];
    this.queued = 0;
  }

  // An environment audio provider: `base` with the output hooks added.
  provider(base) {
    const out = { ...base };
    out.pitInterrupt = (us) => {
      const pos = typeof base.dmaPosition === 'function' ? base.dmaPosition() : null;
      base.pitInterrupt(us);
      this.advance(us, pos);
    };
    out.dmaWrite = (half, bytes) => {
      if (typeof base.dmaWrite === 'function') base.dmaWrite(half, bytes);
      this.dmaWrite(half, bytes);
    };
    out.midiMessage = (status, d1, d2) => {
      const r = base.midiMessage(status, d1, d2);
      this.stats.midiMessages++;
      if (this.music) this.music.message(status & 0xff, d1 & 0xff, d2 & 0xff);
      return r;
    };
    // .MDI driver function 0x503 (install a TIMB list): the game gets the reference answer;
    // the music driver model installs the timbres (a different answer is noted in stats)
    out.mdiDriver = (fn, data) => {
      const r = typeof base.mdiDriver === 'function' ? base.mdiDriver(fn, data) : 0;
      if (fn === 0x503 && this.music && this.music.installTimbres) {
        const own = this.music.installTimbres(data);
        const ref = r && typeof r === 'object' ? r.status : r;
        if (own.status !== ref) this.stats.driverDisagreements = (this.stats.driverDisagreements || 0) + 1;
      }
      return r;
    };
    if (typeof base.midiSysex === 'function') {
      out.midiSysex = (...args) => {
        const r = base.midiSysex(...args);
        if (this.music && this.music.sysex) this.music.sysex(...args);
        return r;
      };
    }
    return out;
  }

  dmaWrite(half, bytes) {
    this.stats.dmaWrites++;
    const h = half & 1;
    if (bytes.length === this.halfFrames * 2) {
      this.stereo = true;
      this.dma.set(bytes, h * this.halfFrames * 2);
    } else if (bytes.length === this.halfFrames) { // mono output format: duplicate
      this.stereo = false;
      for (let i = 0; i < bytes.length; i++) {
        this.dma[(h * this.halfFrames + i) * 2] = bytes[i];
        this.dma[(h * this.halfFrames + i) * 2 + 1] = bytes[i];
      }
    }
  }

  // render one PIT interval of `us` microseconds; pos = the DMA clock at its start
  advance(us, pos) {
    if (!this.rate) return;
    this.frac += (us * this.rate) / 1e6;
    const n = Math.floor(this.frac);
    this.frac -= n;
    if (n <= 0) return;
    // a backlog nobody takes (e.g. one pass catching up minutes of ticks after the tab was
    // hidden): stop rendering; the device would drop it anyway
    if (this.queued >= this.maxQueuedSeconds * this.rate) {
      this.stats.skipped = (this.stats.skipped || 0) + n;
      return;
    }
    const buf = new Float32Array(n * 2);
    if (pos && pos.running) {
      const cycle = 2 * pos.halfUs;
      const t0 = pos.half * pos.halfUs + pos.us;
      const fpu = this.halfFrames / pos.halfUs; // card frames per microsecond
      const total = 2 * this.halfFrames;
      for (let i = 0; i < n; i++) {
        const t = (t0 + ((i + 0.5) * us) / n) % cycle;
        const f = Math.floor(t * fpu) % total;
        buf[i * 2] = (this.dma[f * 2] - 128) / 128;
        buf[i * 2 + 1] = (this.dma[f * 2 + 1] - 128) / 128;
      }
    }
    if (this.music) this.music.render(buf, 0, n, this.rate);
    this.stats.frames += n;
    this.queue.push(buf);
    this.queued += n;
    const max = this.maxQueuedSeconds * this.rate;
    while (this.queued > max && this.queue.length > 1) this.queued -= this.queue.shift().length / 2;
  }

  // the frames rendered since the last call, interleaved stereo (or null)
  take() {
    if (this.queue.length === 0) return null;
    const out = new Float32Array(this.queued * 2);
    let o = 0;
    for (const c of this.queue) {
      out.set(c, o);
      o += c.length;
    }
    this.queue = [];
    this.queued = 0;
    return out;
  }
}
