// Ambient/looped sounds and unit speech: do_repeated_sounds, random_atmosphere,
// monitor_speech, monitor_box_speech and the speech request/start routines they use.
// Samples go through ./sound.js (Miles boundary ../ail.js). A speech file is defined as sample
// slot 0 with the level-init sample loader (../sound.js FUN_00022282: shared with an already
// loaded sample of the same name, or read through the synchronous file layer).
import { S } from '../memory.js';
import { timePoint } from '../timepoint.js';
import { cstr } from '../crt.js';
import { releaseSample, defineSample } from '../sound.js';
import { randAlt } from '../core.js';
import { register } from '../pass.js';
import { randAltRange } from './fxcommon.js';
import { playSample, stopChannel, panToScreenX } from './sound.js';

const tileset = (g) => g.b(0xd2402 + 0xf0 * g.b(0xf3d63));

// pan a looped sample from a screen-x word (FUN_000456fe after clamping to 0xff)
function panFrom(g, ch, xAddr) {
  let dx = g.w(xAddr);
  if (((dx << 16) >> 16) > 0xff) dx = 0xff;
  g.setw(0x13c96e, dx);
  panToScreenX(g, ch);
}

// FUN_00019f44 do_repeated_sounds: start/stop the looped ambient samples requested by flags
export function doRepeatedSounds(g) {
  // water (0xff35e) -> channel 0x11d731, playing flag 0x11d631
  if (g.b(0xff35e) === 0) {
    if (g.b(0x11d631) !== 0) {
      const ch = g.b(0x11d731);
      g.setb(0x10cc06 + ch, 1);
      stopChannel(g, ch);
      g.setb(0x11d631, 0);
    }
  } else if (g.b(0x11d631) === 0 && g.b(0x13446b) !== 0) {
    const al = playSample(g, tileset(g) === 3 ? 0x76 : 0x78) & 0xff;
    if (al !== 0xff) {
      g.setb(0x11d731, al);
      g.setb(0x11d631, 1);
    }
  }
  // 0x11d739 (1 or 2) -> channel 0x11d73a, playing 0x11d73b
  if (g.b(0x11d739) === 0) {
    if (g.b(0x11d73b) !== 0) {
      const ch = g.b(0x11d73a);
      g.setb(0x10cc06 + ch, 2);
      stopChannel(g, ch);
      g.setb(0x11d73b, 0);
    }
  } else if (g.b(0x11d73b) === 0 && g.b(0x13446b) !== 0) {
    const al = playSample(g, g.b(0x11d739) === 1 ? 0x2d : 0x2f) & 0xff;
    if (al !== 0xff) {
      g.setb(0x11d73a, al);
      g.setb(0x11d73b, g.b(0x11d739));
    }
  }
  // 0xff35d (sample table 0x11d84b) -> channel 0x11d730, playing 0x11d630, pan 0x11d732
  section3: {
    const want = g.b(0xff35d);
    if (want === 0) {
      if (g.b(0x11d630) !== 0) {
        const ch = g.b(0x11d730);
        g.setb(0x10cc06 + ch, 3);
        stopChannel(g, ch);
        g.setb(0x11d630, 0);
        g.setb(0x11d730, 0x2a);
      }
      break section3;
    }
    let playing = g.b(0x11d630) !== 0;
    if (playing && g.b(0x11d630) !== want) {
      const ch = g.b(0x11d730);
      g.setb(0x10cc06 + ch, 4);
      stopChannel(g, ch);
      g.setb(0x11d630, 0);
      g.setb(0x11d730, 0x2a);
      playing = false;
    }
    if (!playing) {
      if (g.b(0x13446b) === 0) break section3;
      const al = playSample(g, g.d(0x11d84b + want * 4)) & 0xff;
      if (al === 0xff) break section3;
      g.setb(0x11d730, al);
      g.setb(0x11d630, g.b(0xff35d));
    }
    const ch = g.b(0x11d730);
    if (ch !== 0x2a) panFrom(g, ch, 0x11d732);
  }
  // 0x11d736 (sample table 0x11d86f) -> channel 0x11d738, playing 0x11d737, pan 0x11d734
  for (;;) {
    const want = g.b(0x11d736);
    if (want === 0) {
      if (g.b(0x11d737) !== 0) {
        const ch = g.b(0x11d738);
        g.setb(0x10cc06 + ch, 5);
        stopChannel(g, ch);
        g.setb(0x11d737, 0);
      }
      return;
    }
    if (g.b(0x11d737) !== 0) {
      if (g.b(0x11d737) === want) return;
      const ch = g.b(0x11d738);
      g.setb(0x10cc06 + ch, 6);
      stopChannel(g, ch);
    }
    if (g.b(0x13446b) === 0) return;
    const al = playSample(g, g.d(0x11d86f + want * 4)) & 0xff;
    if (al === 0xff) return;
    g.setb(0x11d738, al);
    g.setb(0x11d737, g.b(0x11d736));
    if (al === 0x2a) continue; // JZ 0x1a10b: re-run this section
    panFrom(g, al, 0x11d734);
    return;
  }
}

// FUN_00046672 random_atmosphere: one random ambient sample when the loop head armed the
// flag byte 0x466a7 (a byte in the code object, see pass.js head)
export function randomAtmosphere(g) {
  if (g.b(0x134469) === 0) return;
  if (g.m.u8(S(0x466a7)) === 0) return;
  const r = randAltRange(g, 0, 0xa);
  playSample(g, (r & 0xf) + 0x5a);
  g.m.w8(S(0x466a7), 0);
}

// ---------------------------------------------------------------- speech

// FUN_0002cbd8: swap the 0x41-byte speech state blocks 0x129d90 and 0x129dd1
function swapSpeechState(g) {
  const m = g.m;
  const a = S(0x129d90), b = S(0x129dd1);
  for (let i = 0; i < 0x41; i++) {
    const t = m.u8(a + i);
    m.w8(a + i, m.u8(b + i));
    m.w8(b + i, t);
  }
}
const speechOff = (g) => { // FUN_0002cc10
  if (g.d(0x129d8c) !== 0) {
    g.setd(0x129d8c, 0);
    swapSpeechState(g);
  }
};
const speechOn = (g) => { // FUN_0002cbf7
  if (g.d(0x129d8c) !== 1) {
    g.setd(0x129d8c, 1);
    swapSpeechState(g);
  }
};

// %2.2i of the speech file name formats (the only conversion in 0x146908..0x14693c)
function speechFileName(g, fmt, n) {
  const f = cstr(g.m, S(fmt));
  const i = f.indexOf('%2.2i');
  if (i < 0 || f.indexOf('%', i + 1) >= 0) {
    g.unsupported(0x23807, `speech name format ${JSON.stringify(f)}`);
    return f;
  }
  n |= 0;
  const digits = String(Math.abs(n)).padStart(2, '0');
  return f.slice(0, i) + (n < 0 ? '-' : '') + digits + f.slice(i + 5);
}

// FUN_0002375e: define sample slot 0 as speech file `edx` ("rob%2.2i.raw", or the f/g/s/i
// language variant by [0x10d44b] - 2 = 0..3, jump table 0x237c3) unless it is cached
// ([0x11de70] = eax and [0x11de74] = edx with slot 0 loaded), then play sample 0. Returns 0
// (whatever channel FUN_00022780 chose, even on failure) or the error of FUN_00022282. The
// sprintf output goes to a stack buffer (not modelled).
function playSpeechSample(g, eax, edx) {
  if (g.d(0x11de54) === 0) return 0;
  if (g.b(0x13446b) === 0) return 0;
  const cached = g.d(0x1e1028) !== 0 && g.d(0x11de70) === eax >>> 0 && g.d(0x11de74) === edx >>> 0;
  if (!cached) {
    releaseSample(g, 0);
    const k = (g.b(0x10d44b) - 2) & 0xff;
    const fmt = k <= 3 ? [0x146908, 0x146915, 0x146922, 0x14692f][k] : 0x14693c;
    const r = defineSample(g, 0, speechFileName(g, fmt, edx), 0xff, 0, 0, 0x2b11, 0x7f);
    if (r !== 0) return r;
  }
  playSample(g, 0);
  return 0;
}

// FUN_000238b3: define sample slot 0 as the computer-voice file "comp%2.2i.raw" of EAX (the
// f/g/s/i language variants by [0x10d44b] - 2 = 0..3, jump table 0x23907) unless slot 0 holds
// it ([0x1e1028] != 0 and [0x11de78] = EAX; 0x11de78 has no writer, [static: tools/xref.py]),
// then play sample 0. Returns 0, or the error of FUN_00022282.
export function playCompSample(g, eax) {
  if (g.d(0x11de54) === 0) return 0;
  if (g.b(0x13446b) === 0) return 0;
  const cached = g.d(0x1e1028) !== 0 && g.d(0x11de78) === eax >>> 0;
  if (!cached) {
    releaseSample(g, 0);
    const k = (g.b(0x10d44b) - 2) & 0xff;
    const fmt = k <= 3 ? [0x146949, 0x146957, 0x146965, 0x146973][k] : 0x146981;
    const r = defineSample(g, 0, speechFileName(g, fmt, eax), 0xff, 0, 0, 0x2b11, 0x7f);
    if (r !== 0) return r;
  }
  playSample(g, 0);
  return 0;
}

// FUN_000463b2: computer voice message EAX for the local player (not while [0x10d43d + team]
// != 0xff or the previous message's hold [0x10cc4f] runs): the sample, then the hold from the
// message table 0x10d019 (4 bytes per message, +2)
export function compMessage(g, eax) {
  if (g.b(0x10d43d + g.b(0xfe91d)) !== 0xff) return;
  if (g.d(0x10cc4f) !== 0) return;
  playCompSample(g, eax);
  g.setd(0x10cc4f, g.b(0x10d019 + eax * 4 + 2));
}

// FUN_0002ce3d: play the current speech sample [0x129dbf]
function playSpeech(g) {
  if (g.d(0x129d8c) !== 1) return;
  const ch = g.b(0x129e12);
  if (ch !== 0xff) {
    g.setb(0x10cc06 + ch, 0x21);
    stopChannel(g, ch);
    g.setb(0x129e12, 0xff);
  }
  const al = playSpeechSample(g, 0, g.d(0x129dbf)) & 0xff; // EAX = 0 (XOR after the load)
  g.setb(0x129e12, al);
  // a looped ambient sample whose channel byte equals AL is marked as not playing
  if (al === g.b(0x11d73a)) g.setb(0x11d73b, 0);
  if (al === g.b(0x11d731)) g.setb(0x11d631, 0);
  if (al === g.b(0x11d730)) g.setb(0x11d630, 0);
  if (al === g.b(0x11d738)) g.setb(0x11d737, 0);
}

// FUN_0002cebe: start speech state EAX (4 = phrase EBX of table 0x10cef1)
export function speechStart(g, eax, ebx) {
  ebx &= 0xff;
  eax >>>= 0;
  if (eax >= 5) {
    eax = 0;
    g.setd(0x129dbb, 0xffffffff);
  }
  g.setd(0x129d94, eax);
  g.setd(0x129d98, 0);
  timePoint(g, 0x2cee9); // the tick counter is read: a recorded environment's ticks before it
  g.setw(0x129dac, g.w(0xf3f13)); // 70 Hz tick counter (timer input)
  if (eax !== 4) return;
  const edi = S(0x10cef1) + ebx * 4;
  const rec = S(0x12138c) + g.m.u8(edi) * 0x228;
  g.setd(0x129dbb, rec);
  const p = g.m.u32(rec + 4);
  if (p === 0) {
    g.setd(0x129d94, 3);
    g.setd(0x129dbb, 0xffffffff);
    return;
  }
  g.setd(0x129db7, p);
  timePoint(g, 0x2cf42); // the phrase frame counter (advanced by the 70 Hz tick) is reset
  g.setd(0x129db3, 0);
  g.setd(0x129dbf, g.m.u8(edi + 1));
  g.setd(0x10cc02, g.m.u8(edi + 2));
  if (g.b(0x129dbf) !== 0xff) playSpeech(g);
}

// FUN_000676b2: EBP = unit [0xf3ce1] - 1 (16-bit offset arithmetic)
function speakerUnit(g) {
  return S(0x162e54) + ((((g.w(0xf3ce1) - 1) & 0xffff) * 0xb8) & 0xffff);
}

// FUN_0004389f: 0xff315 = unit index, 0xff314 = voice of its type
function speakerVoice(g) {
  const idx = (g.w(0xf3ce1) - 1) & 0xff;
  g.setb(0xff315, idx);
  const t = g.m.u8(S(0x162eb2) + ((0xb8 * idx) & 0xffff));
  g.setb(0xff314, g.m.u8((((t * 0x2c) & 0xffff) + g.d(0xf3f94) + 0x23) >>> 0));
}

// FUN_00043d3a: speaker setup for a request (0xf3ce1/0xf3deb are restored)
function speakerSetup(g) {
  const s1 = g.w(0xf3ce1), s2 = g.w(0xf3deb);
  const restore = () => {
    g.setw(0xf3deb, s2);
    g.setw(0xf3ce1, s1);
  };
  if (g.d(0xf3f68) !== 0) return restore();
  const sp = g.d(0xf4174);
  if (sp !== 0) {
    const off = (sp - S(0x162e54)) & 0xffff;
    const q = Math.floor(off / 0xb8);
    if (q > 0xff) return g.divideError(0x43d6c, 'speech: unit index (DIV DL 0xb8)');
    g.setw(0xf3ce1, q + 1);
    g.setw(0xf3deb, q + 1);
  }
  speakerVoice(g);
  let v = g.b(0xff314);
  if (((v << 24) >> 24) >= 5) v = 4;
  g.setd(0x129dc5, v);
  if (g.w(0xf3ce1) === 0) return restore();
  const ebp = speakerUnit(g);
  g.setd(0xf4174, ebp);
  g.setd(0x129dc9, g.b(0x107dc7));
  if (g.m.u8(ebp + 0x79) === 1) g.setd(0x129dc9, 2);
  if (g.m.u8(ebp + 0x5c) !== 0) g.setd(0xf416c, S(0x1857a4) + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff));
  else g.setd(0xf416c, 0);
  restore();
}

// FUN_00043e70: request speech EAX/EBX
export function speechRequest(g, eax, ebx) {
  if (g.d(0xf3f68) !== 0) return;
  if (g.d(0x129d8c) === 0) {
    speechStart(g, eax, ebx);
    return;
  }
  if (g.d(0x129d94) === 0) {
    if (eax === 0) return;
    g.setd(0xf4164, eax);
    g.setd(0xf4168, ebx);
    speakerSetup(g);
    g.setd(0xf41bc, ebx);
    speechStart(g, 1, ebx);
    return;
  }
  if (eax === 4 && g.b(0x133048) === 0 && g.d(0x129d94) === 4) {
    const k = g.d(0xf41bc) & 0xff00;
    if (k === 0x400 || k === 0x500) return;
  }
  g.setb(0x133048, 0);
  speakerSetup(g);
  g.setd(0xf41bc, ebx);
  speechStart(g, eax, ebx);
  if (eax !== 4) return;
  g.setd(0xf4164, 0);
  g.setd(0xf4168, ebx);
}

// FUN_000441b5: current speaker (EBP) or CF
function speaker(g) {
  let ebp = g.d(0xf4174);
  const fail = () => {
    g.setd(0xf4174, 0);
    return null;
  };
  if (ebp === 0) return fail();
  if (!(g.m.u8(ebp + 0x31) & 4)) return fail();
  if (g.m.u8(ebp + 0x5c) === 0) return ebp;
  const esi = S(0x1857a4) + ((0x48 * g.m.u8(ebp + 0x5d)) & 0xffff);
  if (g.m.u8(esi + 0x12) === 0) return fail();
  if (g.m.u8(esi + 0x13) === 0xff) return fail();
  return S(0x162e54) + ((0xb8 * g.m.u8(esi + 0x13)) & 0xffff);
}

// FUN_00044269
function clearSpeechFlags(g) {
  for (const a of [0x129daf, 0x129dae, 0x129db0, 0x129db1, 0x129db2]) g.setb(a, 0);
}

// FUN_00043f9a monitor_speech
export function monitorSpeech(g) {
  if (g.d(0xf4164) !== 0) {
    if (g.d(0x129d94) !== 3) return;
    if (g.d(0xf4164) === 2) g.setd(0xf4174, 0);
    const eax = g.d(0xf4164), ebx = g.d(0xf4168);
    g.setd(0xf41bc, ebx);
    speechStart(g, eax, ebx);
    g.setd(0xf4164, 0);
    return;
  }
  const s = g.d(0x129d94);
  if (s === 1 || s === 2) return;
  let ebp = speaker(g);
  let lost = ebp === null || !(g.m.u8(ebp + 0x31) & 4);
  if (!lost) {
    if (g.w(0x10cc02) !== 0) return;
    let check = true;
    if (!(g.m.u8(ebp + 0x67) & 0x80)) {
      if (g.w(0xf3ce1) === 0) check = false;
      else if (speakerUnit(g) !== ebp) lost = true;
    }
    if (!lost && check) {
      ebp = speaker(g);
      lost = ebp === null || !(g.m.u8(ebp + 0x31) & 4);
    }
    if (!lost) {
      // 0x44048: idle chatter
      const st = g.d(0x129d94);
      let quiet = st === 0 || st === 2;
      if (!quiet) {
        const m = g.m;
        if (g.d(0x129d8c) === 0 || m.u8(ebp + 0x35) === 1 || m.u8(ebp + 0x35) === 0) quiet = false;
        else {
          const v = m.u8(ebp + 0x79);
          if (v !== 2 && v !== 1) quiet = true;
          else if (m.u8(m.u32(ebp + 8) + 0x17) & 1) quiet = true;
          else quiet = (m.u8(ebp + 0x31) & 0x10) !== 0;
        }
      }
      if (quiet) {
        g.setb(0x133049, 0x33);
        return;
      }
      const c = (g.b(0x133049) - 1) & 0xff;
      g.setb(0x133049, c);
      if (!(c & 0x80)) return;
      g.setb(0x133049, 0);
      const r = randAlt(g);
      if (r & 0xf) return;
      const ebx = g.b(0x133008 + ((r >> 8) & 0x3f));
      if (ebx === 0xff) return;
      speechRequest(g, 4, ebx);
      g.setb(0x133048, 1);
      return;
    }
  }
  // 0x440d9: the speaker is gone
  if (g.w(0xf3ce1) !== 0) {
    g.setd(0xf416c, 0);
    clearSpeechFlags(g);
    const r = randAlt(g) & 3;
    g.setd(0xf4174, 0);
    speechRequest(g, 4, g.b(0x133008 + 2 + r));
    return;
  }
  g.setd(0xf416c, 0);
  clearSpeechFlags(g);
  g.setd(0xf4164, 2);
  g.setd(0xf4168, 0);
  g.setd(0xf41bc, 0);
  speechStart(g, 2, 0);
  g.setd(0xf4174, 0);
}

// FUN_00044153 monitor_box_speech: random chatter while a box (0x11eab4) is shown
export function monitorBoxSpeech(g) {
  if (g.d(0x11eab4) === 0) return;
  speechOff(g);
  const s = g.d(0x129d94);
  if (s !== 0 && s !== 2 && s !== 4) {
    const c = (g.b(0x13304a) - 1) & 0xff;
    g.setb(0x13304a, c);
    if (c & 0x80) {
      g.setb(0x13304a, 0);
      const r = randAlt(g);
      if (!(r & 0xf)) {
        const ebx = g.b(0x133008 + ((r >> 8) & 0x3f));
        if (ebx !== 0xff) speechStart(g, 4, ebx);
      }
    }
  }
  speechOn(g);
}

register(0x19f44, doRepeatedSounds);
register(0x46672, randomAtmosphere);
register(0x43f9a, monitorSpeech);
register(0x44153, monitorBoxSpeech);
