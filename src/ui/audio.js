// Browser playback of the session's sound output (src/host/sound.js). The AudioContext is
// created on a user gesture (autoplay policy); the PCM goes to an AudioWorklet
// (src/ui/pcm-worklet.js) or, where that is missing, a ScriptProcessor with the same queue.
// Volume: the game's own volumes are already in the PCM (sample volume x digital master volume
// in the mixer's scale tables, the music's controller-7 values in the synthesizer); the only
// host gain is mute (user toggle, hidden tab). Nothing here reaches the simulation.
const MAX_SECONDS = 0.6;

export class AudioPlayer {
  constructor(sound) {
    this.sound = sound;
    this.ctx = null;
    this.gain = null;
    this.post = null;
    this.userMuted = false;
    this.enabled = false;
    this.mode = null;
    document.addEventListener('visibilitychange', () => this.applyGain());
  }

  // call from a user gesture
  async enable() {
    if (this.enabled) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    this.ctx = ctx;
    this.gain = ctx.createGain();
    this.gain.connect(ctx.destination);
    const maxFrames = Math.round(ctx.sampleRate * MAX_SECONDS);
    if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
      await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
      const node = new AudioWorkletNode(ctx, 'z-pcm', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { maxFrames } });
      node.connect(this.gain);
      this.post = (c) => node.port.postMessage(c, [c.buffer]);
      this.flush = () => node.port.postMessage('flush');
      this.mode = 'worklet';
    } else {
      this.post = scriptProcessor(ctx, this.gain, maxFrames);
      this.flush = () => {};
      this.mode = 'scriptprocessor';
    }
    if (ctx.state === 'suspended') await ctx.resume();
    this.sound.setRate(ctx.sampleRate);
    this.enabled = true;
    this.applyGain();
    return true;
  }

  setMuted(m) {
    this.userMuted = m;
    this.applyGain();
  }

  applyGain() {
    if (!this.gain) return;
    const on = !this.userMuted && document.visibilityState !== 'hidden';
    this.gain.gain.value = on ? 1 : 0;
    if (!on && this.flush) this.flush();
  }

  // after every simulation step: hand the rendered frames to the player
  pump() {
    const c = this.sound.take();
    if (c && this.post) this.post(c);
  }
}

// fallback without AudioWorklet: the same queue on the main thread
function scriptProcessor(ctx, dest, maxFrames) {
  const queue = [];
  let offset = 0;
  let queued = 0;
  let playing = false;
  const target = Math.round(ctx.sampleRate * 0.15);
  const node = ctx.createScriptProcessor(2048, 0, 2);
  node.onaudioprocess = (e) => {
    const l = e.outputBuffer.getChannelData(0);
    const r = e.outputBuffer.getChannelData(1);
    if (!playing && queued >= target) playing = true;
    for (let i = 0; i < l.length; i++) {
      const c = playing ? queue[0] : null;
      if (!c) {
        playing = false;
        l[i] = 0;
        r[i] = 0;
        continue;
      }
      l[i] = c[offset * 2];
      r[i] = c[offset * 2 + 1];
      offset++;
      queued--;
      if (offset * 2 >= c.length) {
        queue.shift();
        offset = 0;
      }
    }
  };
  node.connect(dest);
  return (c) => {
    queue.push(c);
    queued += c.length / 2;
    while (queued > maxFrames && queue.length > 1) {
      queued -= queue.shift().length / 2 - offset;
      offset = 0;
    }
  };
}
