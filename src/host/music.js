// Music output: the reference setup's .MDI driver (SBPRO2.MDI, translated in ./sbpro2.js) on an
// OPL3 (./opl3.js). Host output only: it receives the MIDI stream and the TIMB lists the
// game's Miles library sends the driver (src/host/sound.js) and renders PCM.
//
// The chip runs at its native 49716 Hz; the host rate is reached by linear interpolation
// between chip samples [approx: output stage]. Level: chip output / 32768 (full scale like the
// digital samples' 8-bit output) [approx: the SB Pro mixer's FM / voice balance is not known].
import { Opl3, OPL_RATE } from './opl3.js';
import { Sbpro2Driver } from './sbpro2.js';

export class OplMusic {
  constructor(mdiBytes, gtlBytes) {
    this.chip = new Opl3();
    this.driver = new Sbpro2Driver(mdiBytes, gtlBytes, this.chip);
    this.frac = 0; // position between the previous and the next chip sample
    this.prev = new Int32Array(2);
    this.next = new Int32Array(2);
    this.tmp = new Int32Array(2);
    this.chip.generate(this.next);
    this.stats = { messages: 0, timbreLists: 0, chipSamples: 1 };
  }

  message(status, d1, d2) {
    this.stats.messages++;
    this.driver.message(status, d1, d2);
  }

  // driver function 0x503
  installTimbres(list) {
    this.stats.timbreLists++;
    return this.driver.installTimbreList(list);
  }

  // add n frames at `rate` to the interleaved stereo buffer
  render(buf, offset, n, rate) {
    const step = OPL_RATE / rate;
    for (let i = 0; i < n; i++) {
      this.frac += step;
      while (this.frac >= 1) {
        this.frac -= 1;
        this.prev[0] = this.next[0];
        this.prev[1] = this.next[1];
        this.chip.generate(this.next);
        this.stats.chipSamples++;
      }
      const t = this.frac;
      const o = (offset + i) * 2;
      buf[o] += (this.prev[0] + (this.next[0] - this.prev[0]) * t) / 32768;
      buf[o + 1] += (this.prev[1] + (this.next[1] - this.prev[1]) * t) / 32768;
    }
  }
}
