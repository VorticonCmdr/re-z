// VGA 6-bit palette helpers. DOSBox expands 6-bit DAC values with round(v*255/63)
// (observed: DAC 0x0f -> 61); we use the same so captures compare exactly.
export function vga6ToRgba(pal6) {
  const out = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const r = Math.floor(((pal6[i * 3] & 63) * 255 + 31) / 63);
    const g = Math.floor(((pal6[i * 3 + 1] & 63) * 255 + 31) / 63);
    const b = Math.floor(((pal6[i * 3 + 2] & 63) * 255 + 31) / 63);
    out[i] = (0xff << 24) | (b << 16) | (g << 8) | r; // little-endian RGBA bytes
  }
  return out;
}

// Gamma table built by ZED.EXE FUN_00024856 into 0x1e509c (64 entries), applied to every
// palette byte before upload (FUN_00024921). Exponents from the float table at 0x24842.
// v = clamp(float32(pow(i/63.0, e)), 0, 1) * 63.0f, converted with the FPU in chop mode.
// float32 * 63 is exact in double precision, so trunc() reproduces the x87 result.
const GAMMA_EXP = [1.5, 1.25, 1.0, 0.75, 0.5];

export function gammaTable(level) {
  const e = GAMMA_EXP[Math.max(0, Math.min(4, level | 0))];
  const t = new Uint8Array(256);
  for (let i = 0; i < 64; i++) {
    let v = Math.fround(Math.pow(i / 63.0, e));
    if (v < 0) v = 0;
    if (v > 1) v = 1;
    t[i] = Math.trunc(v * 63);
  }
  return t;
}

export function applyGamma(pal6, table) {
  const out = new Uint8Array(pal6.length);
  for (let i = 0; i < pal6.length; i++) out[i] = table[pal6[i]];
  return out;
}

// Palette fader: ZED.EXE FUN_0009cb2a (setup) / FUN_0009cdf7 (step), buffer 0x1fb7dc.
// Per colour component: 16-bit current value in 9.7 fixed point and a 16-bit delta.
// Mode 1 (fade to `target`): delta = trunc((target<<7 - cur) / steps) (signed IDIV),
// then after `wait` (2) idle steps, `steps` steps of cur += delta (16-bit wrap).
// The DAC receives cur >> 7 (FUN_00082640, SHR AX,7) after every step.
// FUN_0008259c starts mode 1 with steps = 15 on gamma(palette).
export class PaletteFader {
  constructor() {
    this.cur = new Uint16Array(768);
    this.delta = new Int16Array(768);
    this.count = 0;
    this.wait = 0;
  }
  fadeTo(target6, steps = 15) {
    this.wait = 2;
    this.count = steps;
    for (let i = 0; i < 768; i++) {
      const diff = (((target6[i] << 7) - this.cur[i]) << 16) >> 16; // SUB AX,[cur]; MOVSX
      this.delta[i] = Math.trunc(diff / steps);
    }
  }
  // returns true while active (the original returns 1 and uploads the DAC)
  step() {
    if (this.count === 0) return false;
    if (this.wait > 0) {
      this.wait--;
      return true;
    }
    this.count--;
    for (let i = 0; i < 768; i++) this.cur[i] = (this.cur[i] + this.delta[i]) & 0xffff;
    return true;
  }
  dac() {
    const out = new Uint8Array(768);
    for (let i = 0; i < 768; i++) out[i] = (this.cur[i] >> 7) & 0xff;
    return out;
  }
}
