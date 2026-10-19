// YMF262 (OPL3) FM synthesis, as the Sound Blaster Pro 2 / 16 chip the reference setup's
// SBPRO2.MDI driver programs. Host output only (src/host/sound.js); written for this port
// after the published descriptions of the chip's logic (log-sine / exponent tables, the
// envelope generator's rate/shift scheme, phase generator with vibrato, feedback, 2-op
// connections, per-channel A/B output), [approx]: not verified against a real chip or a
// register-exact recording; the tables are computed by formula. Not modelled: rhythm mode and
// 4-op channels (the driver's 4-op path is unreachable with the install's timbre bank: every
// timbre in SAMPLE.AD is a 2-op timbre), timers, the status register.
//
// Native rate 49716 Hz (14.31818 MHz / 288). write(reg, value) with reg 0x000..0x1ff (array 1 =
// 0x100 + register). generate() returns one stereo frame [left, right] as int16 sums.
export const OPL_RATE = 49716;

const LOGSIN = new Uint16Array(256);
const EXP = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  LOGSIN[i] = Math.round(-Math.log2(Math.sin(((i + 0.5) * Math.PI) / 512)) * 256);
  EXP[i] = Math.round(1024 * 2 ** ((255 - i) / 256));
}
const MULT = [1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 20, 24, 24, 30, 30];
const KSLROM = [0, 32, 40, 45, 48, 51, 53, 55, 56, 58, 59, 60, 61, 62, 63, 64];
const KSLSHIFT = [8, 1, 2, 0];
const EG_INCSTEP = [[0, 0, 0, 0], [1, 0, 0, 0], [1, 0, 1, 0], [1, 1, 1, 0]];
const ATTACK = 0;
const DECAY = 1;
const SUSTAIN = 2;
const RELEASE = 3;

function calcExp(level) {
  if (level > 0x1fff) level = 0x1fff;
  return (EXP[level & 0xff] << 1) >> (level >> 8);
}

// the 8 waveforms: phase (10 bits), envelope attenuation (9 bits) -> signed output
function wave(wf, phase, env) {
  let out;
  let neg = 0;
  const e = env << 3;
  phase &= 0x3ff;
  switch (wf) {
    case 0:
      if (phase & 0x200) neg = 0xffff;
      out = phase & 0x100 ? LOGSIN[(phase & 0xff) ^ 0xff] : LOGSIN[phase & 0xff];
      break;
    case 1:
      if (phase & 0x200) out = 0x1000;
      else out = phase & 0x100 ? LOGSIN[(phase & 0xff) ^ 0xff] : LOGSIN[phase & 0xff];
      break;
    case 2:
      out = phase & 0x100 ? LOGSIN[(phase & 0xff) ^ 0xff] : LOGSIN[phase & 0xff];
      break;
    case 3:
      out = phase & 0x100 ? 0x1000 : LOGSIN[phase & 0xff];
      break;
    case 4:
      if ((phase & 0x300) === 0x100) neg = 0xffff;
      if (phase & 0x200) out = 0x1000;
      else if (phase & 0x80) out = LOGSIN[((phase ^ 0xff) << 1) & 0xff];
      else out = LOGSIN[(phase << 1) & 0xff];
      break;
    case 5:
      if (phase & 0x200) out = 0x1000;
      else if (phase & 0x80) out = LOGSIN[((phase ^ 0xff) << 1) & 0xff];
      else out = LOGSIN[(phase << 1) & 0xff];
      break;
    case 6:
      if (phase & 0x200) neg = 0xffff;
      out = 0;
      break;
    default: // 7
      if (phase & 0x200) {
        neg = 0xffff;
        phase = (phase & 0x1ff) ^ 0x1ff;
      }
      out = phase << 3;
      break;
  }
  const v = calcExp(out + e) ^ neg;
  return (v << 16) >> 16;
}

class Slot {
  constructor(chip) {
    this.chip = chip;
    this.channel = null;
    this.out = 0;
    this.fbmod = 0;
    this.prout = 0;
    this.mod = 0; // modulation input (set per sample)
    this.egRout = 0x1ff;
    this.egOut = 0x1ff;
    this.egGen = RELEASE;
    this.egKsl = 0;
    this.key = 0;
    this.pgPhase = 0;
    this.pgPhaseOut = 0;
    this.pgReset = 0;
    this.am = 0; this.vib = 0; this.type = 0; this.ksr = 0; this.mult = 0;
    this.ksl = 0; this.tl = 0; this.ar = 0; this.dr = 0; this.sl = 0; this.rr = 0; this.wf = 0;
  }

  envelope() {
    const c = this.chip;
    let out = this.egRout + (this.tl << 2) + (this.egKsl >> KSLSHIFT[this.ksl]) + (this.am ? c.tremolo : 0);
    if (out > 0x1ff) out = 0x1ff;
    this.egOut = out;
    let reset = 0;
    let regRate = 0;
    if (this.key && this.egGen === RELEASE) {
      reset = 1;
      regRate = this.ar;
    } else {
      switch (this.egGen) {
        case ATTACK: regRate = this.ar; break;
        case DECAY: regRate = this.dr; break;
        case SUSTAIN: if (!this.type) regRate = this.rr; break;
        default: regRate = this.rr; break;
      }
    }
    this.pgReset = reset;
    const ks = this.channel.ksv >> ((this.ksr ^ 1) << 1);
    const nonzero = regRate !== 0;
    const rate = ks + (regRate << 2);
    let rateHi = rate >> 2;
    const rateLo = rate & 3;
    if (rateHi & 0x10) rateHi = 0x0f;
    const egShift = rateHi + c.egAdd;
    let shift = 0;
    if (nonzero) {
      if (rateHi < 12) {
        if (c.egState) {
          if (egShift === 12) shift = 1;
          else if (egShift === 13) shift = (rateLo >> 1) & 1;
          else if (egShift === 14) shift = rateLo & 1;
        }
      } else {
        shift = (rateHi & 3) + EG_INCSTEP[rateLo][c.timer & 3];
        if (shift & 4) shift = 3;
        if (!shift) shift = c.egState;
      }
    }
    let egRout = this.egRout;
    let inc = 0;
    let off = 0;
    if (reset && rateHi === 0x0f) egRout = 0;
    if ((this.egRout & 0x1f8) === 0x1f8) off = 1;
    if (this.egGen !== ATTACK && !reset && off) egRout = 0x1ff;
    switch (this.egGen) {
      case ATTACK:
        if (this.egRout === 0) this.egGen = DECAY;
        else if (this.key && shift > 0 && rateHi !== 0x0f) inc = (~this.egRout) >> (4 - shift);
        break;
      case DECAY:
        if ((this.egRout >> 4) === this.sl) this.egGen = SUSTAIN;
        else if (!off && !reset && shift > 0) inc = 1 << (shift - 1);
        break;
      default:
        if (!off && !reset && shift > 0) inc = 1 << (shift - 1);
        break;
    }
    this.egRout = (egRout + inc) & 0x1ff;
    if (reset) this.egGen = ATTACK;
    if (!this.key) this.egGen = RELEASE;
  }

  phase() {
    const ch = this.channel;
    let fnum = ch.fnum;
    if (this.vib) {
      let range = (fnum >> 7) & 7;
      const vp = this.chip.vibpos;
      if (!(vp & 3)) range = 0;
      else if (vp & 1) range >>= 1;
      range >>= this.chip.vibshift;
      if (vp & 4) range = -range;
      fnum += range;
    }
    const base = (fnum << ch.block) >> 1;
    const ph = (this.pgPhase >>> 9) & 0x3ff;
    if (this.pgReset) this.pgPhase = 0;
    this.pgPhase = (this.pgPhase + ((base * MULT[this.mult]) >>> 1)) >>> 0;
    this.pgPhaseOut = ph;
  }

  generate() {
    this.out = wave(this.wf, (this.pgPhaseOut + this.mod) & 0xffff, this.egOut);
  }

  updateKsl() {
    const ch = this.channel;
    let ksl = (KSLROM[ch.fnum >> 6] << 2) - ((8 - ch.block) << 5);
    if (ksl < 0) ksl = 0;
    this.egKsl = ksl;
  }
}

class Channel {
  constructor(chip, slots) {
    this.chip = chip;
    this.slots = slots;
    for (const s of slots) s.channel = this;
    this.fnum = 0; this.block = 0; this.ksv = 0; this.fb = 0; this.con = 0;
    this.cha = 0; this.chb = 0;
  }

  updateFreq() {
    this.ksv = (this.block << 1) | ((this.fnum >> (9 - this.chip.nts)) & 1);
    for (const s of this.slots) s.updateKsl();
  }
}

// operator slot of a register offset (low 5 bits of 0x20.., 0x40.., ...): -1 for the gaps
const SLOT_OF = [0, 1, 2, 3, 4, 5, -1, -1, 6, 7, 8, 9, 10, 11, -1, -1, 12, 13, 14, 15, 16, 17, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
// channel and operator (0/1) of the 18 slots of one array
const CH_OF_SLOT = [0, 1, 2, 0, 1, 2, 3, 4, 5, 3, 4, 5, 6, 7, 8, 6, 7, 8];
const OP_OF_SLOT = [0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1];

export class Opl3 {
  constructor() {
    this.slots = Array.from({ length: 36 }, () => new Slot(this));
    this.channels = [];
    for (let a = 0; a < 2; a++) {
      for (let c = 0; c < 9; c++) {
        const ss = [0, 1].map((op) => this.slots[a * 18 + CH_OF_SLOT.findIndex((x, i) => x === c && OP_OF_SLOT[i] === op)]);
        this.channels.push(new Channel(this, ss));
      }
    }
    this.timer = 0; this.egTimer = 0; this.egTimerRem = 0; this.egState = 0; this.egAdd = 0;
    this.tremolopos = 0; this.tremolo = 0; this.tremoloshift = 4; this.vibpos = 0; this.vibshift = 1;
    this.nts = 0; this.newm = 0;
    this.regs = new Uint8Array(0x200);
    this.writes = 0;
  }

  write(reg, v) {
    reg &= 0x1ff;
    v &= 0xff;
    this.regs[reg] = v;
    this.writes++;
    const hi = reg >> 8;
    const r = reg & 0xff;
    if (hi && r === 0x05) { this.newm = v & 1; return; }
    if (hi && r === 0x04) return; // 4-op connections: not modelled (see header)
    if (!hi && r === 0x08) { this.nts = (v >> 6) & 1; return; }
    if (!hi && r === 0xbd) {
      this.tremoloshift = (((v >> 7) ^ 1) << 1) + 2;
      this.vibshift = ((v >> 6) & 1) ^ 1;
      return; // rhythm mode bits: not modelled
    }
    const g = r & 0xe0;
    if (g >= 0x20 && g <= 0x80 || g === 0xe0) {
      const so = SLOT_OF[r & 0x1f];
      if (so < 0) return;
      const s = this.slots[hi * 18 + so];
      switch (g) {
        case 0x20:
          s.am = (v >> 7) & 1; s.vib = (v >> 6) & 1; s.type = (v >> 5) & 1; s.ksr = (v >> 4) & 1; s.mult = v & 0xf;
          break;
        case 0x40:
          s.ksl = v >> 6; s.tl = v & 0x3f;
          break;
        case 0x60:
          s.ar = v >> 4; s.dr = v & 0xf;
          break;
        case 0x80:
          s.sl = v >> 4; if (s.sl === 0xf) s.sl = 0x1f; s.rr = v & 0xf;
          break;
        default: // 0xe0
          s.wf = v & (this.newm ? 7 : 3);
          break;
      }
      return;
    }
    const cn = r & 0x0f;
    if (cn > 8) return;
    const ch = this.channels[hi * 9 + cn];
    switch (r & 0xf0) {
      case 0xa0:
        ch.fnum = (ch.fnum & 0x300) | v;
        ch.updateFreq();
        break;
      case 0xb0: {
        ch.fnum = (ch.fnum & 0xff) | ((v & 3) << 8);
        ch.block = (v >> 2) & 7;
        ch.updateFreq();
        const key = (v >> 5) & 1;
        for (const s of ch.slots) s.key = key;
        break;
      }
      case 0xc0:
        ch.fb = (v >> 1) & 7;
        ch.con = v & 1;
        ch.cha = this.newm ? (v >> 4) & 1 : 1;
        ch.chb = this.newm ? (v >> 5) & 1 : 1;
        break;
      default:
        break;
    }
  }

  // one sample at 49716 Hz: [left, right]
  generate(out) {
    let l = 0;
    let r = 0;
    for (let i = 0; i < 18; i++) {
      const ch = this.channels[i];
      const s0 = ch.slots[0];
      const s1 = ch.slots[1];
      // a channel whose operators are keyed off and fully decayed stays silent until a key-on
      // (which resets the phase): skipped [approx: the chip outputs 0 / -1 there]
      if (!s0.key && !s1.key && s0.egRout === 0x1ff && s1.egRout === 0x1ff && s0.egGen === RELEASE && s1.egGen === RELEASE) continue;
      // operator 1 (modulator) with feedback
      s0.mod = s0.fbmod;
      s0.envelope();
      s0.phase();
      s0.generate();
      s0.fbmod = ch.fb ? (s0.prout + s0.out) >> (9 - ch.fb) : 0;
      s0.prout = s0.out;
      s1.mod = ch.con ? 0 : s0.out;
      s1.envelope();
      s1.phase();
      s1.generate();
      const o = ch.con ? s0.out + s1.out : s1.out;
      if (ch.cha) l += o;
      if (ch.chb) r += o;
    }
    out[0] = l > 32767 ? 32767 : l < -32768 ? -32768 : l;
    out[1] = r > 32767 ? 32767 : r < -32768 ? -32768 : r;
    this.tick();
  }

  tick() {
    if ((this.timer & 0x3f) === 0x3f) this.tremolopos = (this.tremolopos + 1) % 210;
    this.tremolo = this.tremolopos < 105 ? this.tremolopos >> this.tremoloshift : (210 - this.tremolopos) >> this.tremoloshift;
    if ((this.timer & 0x3ff) === 0x3ff) this.vibpos = (this.vibpos + 1) & 7;
    this.timer = (this.timer + 1) & 0xffff;
    this.egAdd = 0;
    // number of trailing zero bits of the 36-bit envelope timer + 1, 0 when more than 12
    const low = this.egTimer & 0x1fff; // (the timer stays below 2^36, exact in a double)
    if (low) this.egAdd = 32 - Math.clz32(low & -low);
    if (this.egTimerRem || this.egState) {
      if (this.egTimer === 0xfffffffff) {
        this.egTimer = 0;
        this.egTimerRem = 1;
      } else {
        this.egTimer++;
        this.egTimerRem = 0;
      }
    }
    this.egState ^= 1;
  }
}
