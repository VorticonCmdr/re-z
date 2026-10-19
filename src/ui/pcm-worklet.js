// AudioWorklet side of the sound output: plays the interleaved stereo Float32 chunks the main
// thread renders from the simulation (src/host/sound.js) at the context's rate. A queue with
// a cap: playback starts once a prebuffer has queued, an underrun plays silence until it has
// refilled, a backlog beyond the cap drops the oldest chunks (e.g. after
// the tab was hidden). Never talks back to the simulation.
class PcmPlayer extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.queue = [];
    this.offset = 0; // frames consumed of queue[0]
    this.queued = 0; // frames in the queue
    const o = (options && options.processorOptions) || {};
    this.max = o.maxFrames || sampleRate;
    this.target = o.startFrames || Math.round(sampleRate * 0.15); // prebuffer (passes arrive in bursts)
    this.playing = false;
    this.port.onmessage = (e) => {
      if (e.data === 'flush') {
        this.queue = [];
        this.offset = 0;
        this.queued = 0;
        return;
      }
      const c = e.data;
      this.queue.push(c);
      this.queued += c.length / 2;
      while (this.queued > this.max && this.queue.length > 1) {
        const d = this.queue.shift();
        this.queued -= d.length / 2 - this.offset;
        this.offset = 0;
      }
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const l = out[0];
    const r = out[1] || out[0];
    if (!this.playing && this.queued >= this.target) this.playing = true;
    for (let i = 0; i < l.length; i++) {
      const c = this.playing ? this.queue[0] : null;
      if (!c) {
        this.playing = false;
        l[i] = 0;
        r[i] = 0;
        continue;
      }
      l[i] = c[this.offset * 2];
      r[i] = c[this.offset * 2 + 1];
      this.offset++;
      this.queued--;
      if (this.offset * 2 >= c.length) {
        this.queue.shift();
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('z-pcm', PcmPlayer);
