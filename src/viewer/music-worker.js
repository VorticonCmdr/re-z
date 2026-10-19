import { OplMusic } from '../host/music.js';
import { inspectXmi, xmiEvents, waveFile } from './formats.js';
self.onmessage = ({ data }) => {
  try {
    const seq = inspectXmi(data.bytes)[0];
    const { events, seconds, advanced } = xmiEvents(seq);
    const music = new OplMusic(data.driver, data.timbres);
    if (seq.timbres) music.installTimbres(seq.timbres);
    for (let c = 0; c < 16; c++) {
      music.message(0xb0 | c, 7, 100); music.message(0xb0 | c, 10, 64); music.message(0xb0 | c, 11, 127);
    }
    const rate = 22050, duration = Math.min(seconds + 1.5, 120);
    const frames = Math.max(1, Math.ceil(duration * rate)), pcm = new Int16Array(frames * 2);
    let cursor = 0, event = 0;
    while (cursor < frames) {
      while (event < events.length && Math.round(events[event].tick / 120 * rate) <= cursor) {
        const e = events[event++]; music.message(e.status, e.d1, e.d2);
      }
      const next = event < events.length ? Math.round(events[event].tick / 120 * rate) : frames;
      const n = Math.max(1, Math.min(4096, frames - cursor, next - cursor));
      const chunk = new Float32Array(n * 2);
      music.render(chunk, 0, n, rate);
      for (let i = 0; i < chunk.length; i++) pcm[cursor * 2 + i] = Math.round(Math.max(-1, Math.min(1, chunk[i])) * 32767);
      cursor += n;
    }
    const wav = waveFile(pcm, rate, 2, 16);
    self.postMessage({ wav, duration, limited: seconds + 1.5 > 120, advanced, unsupported: music.driver.unsupported.length }, [wav.buffer]);
  } catch (err) { self.postMessage({ error: err.message }); }
};
