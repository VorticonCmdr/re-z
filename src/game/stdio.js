// Watcom C stdio as the game's C code sees it (fopen 0x9e8a5, fgets 0x9f61e, fread 0x9f30b,
// fseek 0x9f08a, ftell 0x9f186, fclose 0x9f1c8, sscanf 0x9f6db), over the DOS environment of
// dos.js. Only the game-visible results are reproduced: the DOS handle each stream holds, the
// bytes fread stores and the values returned. The runtime's FILE structures, buffers and heap
// (live 0x402000..0x40a000, DPMI block 0x19f000) are not modelled; a stream is a JS object.
import { dos } from './dos.js';

const EOF_CHAR = 0x1a; // text mode: Ctrl-Z ends the file

class Stream {
  constructor(h, text) {
    this.h = h;
    this.text = text;
  }
}

// fopen(name, mode): a Stream, or 0 when DOS cannot open the file. Read modes only.
export function fopen(g, name, mode) {
  if (/[wa+]/.test(mode)) {
    g.unsupported(0x9e8a5, `fopen mode "${mode}"`);
    return 0;
  }
  const h = dos(g).open(name);
  if (h === -1) return 0;
  return new Stream(h, !mode.includes('b'));
}

export function fclose(g, f) {
  dos(g).close(f.h);
  return 0;
}

// fseek(f, off, whence); binary streams (the game seeks only those)
export function fseek(g, f, off, whence) {
  dos(g).seek(f.h, off | 0, whence);
  return 0;
}

export function ftell(g, f) {
  return dos(g).seek(f.h, 0, 1);
}

// fread(buf, size, n, f): stores the bytes read at live `buf`, returns the complete elements
export function fread(g, buf, size, n, f) {
  if (f.text) {
    g.unsupported(0x9f30b, 'fread on a text stream');
    return 0;
  }
  const bytes = dos(g).read(f.h, size * n);
  g.m.set(buf, bytes);
  return size ? Math.floor(bytes.length / size) : 0;
}

// next character of a text stream: CR is dropped, Ctrl-Z is end of file; -1 = EOF
function getc(g, f) {
  const d = dos(g);
  for (;;) {
    const b = d.read(f.h, 1);
    if (b.length === 0) return -1;
    const c = b[0];
    if (f.text) {
      if (c === 0x0d) continue;
      if (c === EOF_CHAR) {
        d.seek(f.h, -1, 1);
        return -1;
      }
    }
    return c;
  }
}

// fgets(buf, n, f): the line (at most n-1 characters, including the '\n') as a string, or null
// at end of file. With `buf` (live address) the string is also stored there with its NUL.
export function fgets(g, f, n, buf = 0) {
  let s = '';
  while (s.length < n - 1) {
    const c = getc(g, f);
    if (c < 0) break;
    s += String.fromCharCode(c);
    if (c === 0x0a) break;
  }
  if (s === '') return null;
  if (buf) {
    for (let i = 0; i < s.length; i++) g.m.w8(buf + i, s.charCodeAt(i));
    g.m.w8(buf + s.length, 0);
  }
  return s;
}

const isSpace = (c) => c === ' ' || (c >= '\t' && c <= '\r');

// sscanf(str, fmt) for the conversions %d %s %c and white space / literal characters. Returns
// { n, v }: n = number of assigned fields, or -1 (EOF) when the input ends before the first
// conversion; v = the assigned values in order.
export function sscanf(str, fmt) {
  const v = [];
  let i = 0;
  const end = () => (v.length === 0 ? -1 : v.length);
  for (let k = 0; k < fmt.length; k++) {
    const fc = fmt[k];
    if (isSpace(fc)) {
      while (i < str.length && isSpace(str[i])) i++;
      continue;
    }
    if (fc !== '%') {
      if (i >= str.length) return { n: end(), v };
      if (str[i] !== fc) return { n: v.length, v };
      i++;
      continue;
    }
    const conv = fmt[++k];
    if (conv === 'c') {
      if (i >= str.length) return { n: end(), v };
      v.push(str.charCodeAt(i++));
      continue;
    }
    while (i < str.length && isSpace(str[i])) i++;
    if (i >= str.length) return { n: end(), v };
    if (conv === 'd') {
      let j = i;
      let neg = false;
      if (str[j] === '+' || str[j] === '-') { neg = str[j] === '-'; j++; }
      if (!(str[j] >= '0' && str[j] <= '9')) return { n: v.length, v };
      let x = 0;
      while (str[j] >= '0' && str[j] <= '9') x = (Math.imul(x, 10) + (str.charCodeAt(j++) - 48)) | 0;
      v.push(neg ? -x | 0 : x);
      i = j;
    } else if (conv === 's') {
      let j = i;
      while (j < str.length && !isSpace(str[j])) j++;
      v.push(str.slice(i, j));
      i = j;
    } else {
      throw new Error(`sscanf: conversion %${conv} not translated`);
    }
  }
  return { n: v.length, v };
}
