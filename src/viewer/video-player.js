// The audio element supplies the playback clock, including pause, buffering and seeks.
// Pictures are decoded incrementally into the existing inspector canvas.
export class VideoPlayer {
  constructor(clip, { onFrame, onState, onError }) {
    this.clip = clip;
    this.onFrame = onFrame;
    this.onState = onState;
    this.onError = onError;
    this.url = URL.createObjectURL(new Blob([clip.audioWav()], { type: 'audio/wav' }));
    this.audio = new Audio(this.url);
    this.audio.preload = 'auto';
    this.audio.volume = 0.8;
    this.raf = 0;
    this.disposed = false;
    this.lastFrame = -1;
    this.audio.onplay = () => { this.update(); this.animate(); };
    this.audio.onpause = () => { cancelAnimationFrame(this.raf); this.update(); };
    this.audio.onseeking = () => this.update();
    this.audio.onseeked = () => this.update();
    this.audio.onended = () => this.update();
    this.audio.onerror = () => { if (!this.disposed) this.onError(new Error('The browser could not play this cutscene’s audio.')); };
    this.hidden = () => { if (document.hidden) this.pause(); };
    document.addEventListener('visibilitychange', this.hidden);
    this.update();
  }
  update() {
    if (this.disposed) return;
    try {
      const time = Math.min(this.clip.duration, this.audio.currentTime || 0);
      const frame = Math.min(this.clip.info.frames - 1, Math.floor(time * 1000 / this.clip.info.frameMs));
      if (frame !== this.lastFrame) { this.onFrame(this.clip.seek(frame)); this.lastFrame = frame; }
      this.onState({ time, duration: this.clip.duration, frame, playing: !this.audio.paused && !this.audio.ended, muted: this.audio.muted });
    } catch (e) { this.audio.pause(); this.onError(e); }
  }
  animate() {
    cancelAnimationFrame(this.raf);
    if (this.disposed || this.audio.paused) return;
    this.update();
    this.raf = requestAnimationFrame(() => this.animate());
  }
  async toggle() {
    if (!this.audio.paused) { this.pause(); return; }
    if (this.audio.ended || this.audio.currentTime >= this.clip.duration - .01) this.seek(0);
    try { await this.audio.play(); } catch (e) { if (!this.disposed) this.onError(e); }
  }
  pause() { this.audio.pause(); }
  seek(seconds) { this.audio.currentTime = Math.max(0, Math.min(this.clip.duration, seconds)); this.update(); }
  mute() { this.audio.muted = !this.audio.muted; this.update(); }
  dispose() {
    this.disposed = true; cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.hidden);
    this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load();
    URL.revokeObjectURL(this.url);
  }
}
