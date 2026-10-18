// Watcom C run-time string routines as the original executes them on game memory (live
// addresses). Only the memory-visible behaviour is reproduced.

export function cstr(m, a, max = 256) {
  let s = '';
  for (let i = 0; i < max; i++) {
    const c = m.u8(a + i);
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
}

export function writeStr(m, a, s) {
  for (let i = 0; i < s.length; i++) m.w8(a + i, s.charCodeAt(i) & 0xff);
  m.w8(a + s.length, 0);
}

// FUN_0009e30e strcpy (the third argument the game passes in EBX is ignored)
export function strcpy(m, dst, src) {
  let i = 0;
  for (;;) {
    const c = m.u8(src + i);
    m.w8(dst + i, c);
    if (!c) return dst;
    i++;
  }
}

// FUN_0009e32d strncat: append at most n characters, then a terminating NUL
export function strncat(m, dst, src, n) {
  let e = dst;
  while (m.u8(e)) e++;
  let i = 0;
  while (n > 0) {
    const c = m.u8(src + i);
    m.w8(e, c);
    if (!c) break;
    e++; i++; n--;
  }
  m.w8(e, 0);
  return dst;
}

// FUN_0009e3ae toupper
export const toupper = (c) => (c >= 0x61 && c <= 0x7a ? c - 0x20 : c);

// FUN_0009dece sprintf, for the conversions the translated callers use (%s %d %0Nd %c %x)
export function sprintf(m, dst, fmtAddr, args) {
  const fmt = cstr(m, fmtAddr);
  let out = '';
  let k = 0;
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch !== '%') { out += ch; continue; }
    let spec = '';
    i++;
    while ('0123456789-'.includes(fmt[i])) spec += fmt[i++];
    const conv = fmt[i];
    const width = parseInt(spec || '0', 10);
    const zero = spec.startsWith('0');
    let s;
    const a = args[k++];
    if (conv === 's') s = cstr(m, a, 4096);
    else if (conv === 'd') s = String(a | 0);
    else if (conv === 'x') s = (a >>> 0).toString(16);
    else if (conv === 'c') s = String.fromCharCode(a & 0xff);
    else if (conv === '%') { s = '%'; k--; }
    else throw new Error(`sprintf: conversion %${conv} not translated`);
    while (s.length < width) s = (zero ? '0' : ' ') + s;
    out += s;
  }
  writeStr(m, dst, out);
  return out.length;
}
