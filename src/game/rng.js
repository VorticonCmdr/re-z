// Random number generator of ZED.EXE FUN_0006f215 (state word at 0xf3cdf).
// Exact translation of the RCR/XOR/RCL sequence at 0x6f282-0x6f2af, carry flag included.
// FUN_0006f178 is a second stream: it swaps in the state word at 0xf3ec1 for one call.
export function rngStep(state) {
  let dl = state & 0xff;
  let cl = (state >> 8) & 0xff;
  let al = cl;
  let cf = 0; // CLC
  const rcr = () => {
    const out = al & 1;
    al = (cf << 7) | (al >> 1);
    cf = out;
  };
  rcr(); // RCR AL,1
  cl ^= al; cf = 0; // XOR CL,AL
  rcr(); rcr();
  cl ^= al; cf = 0;
  rcr();
  dl ^= al; cf = 0; // XOR DL,AL
  rcr(); rcr();
  al &= 1; cf = 0; // AND AL,1
  cf = dl >> 7; dl = (dl << 1) & 0xff; // SHL DL,1
  const ncf = cl >> 7; cl = ((cl << 1) | cf) & 0xff; cf = ncf; // RCL CL,1
  al = (al + dl) & 0xff; // ADD AL,DL
  return (cl << 8) | al;
}

export class Rng {
  constructor(state = 0, alt = 0) {
    this.state = state & 0xffff; // 0xf3cdf
    this.alt = alt & 0xffff; // 0xf3ec1
    this.calls = 0;
  }
  next() { // FUN_0006f215: returns AX (16 bits)
    this.state = rngStep(this.state);
    this.calls++;
    return this.state;
  }
  nextAlt() { // FUN_0006f178
    this.alt = rngStep(this.alt);
    return this.alt;
  }
}
