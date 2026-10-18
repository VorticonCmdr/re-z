// Sound module, game side: ZED.EXE C code 0x21c3b..0x23ba5 (sample/sequence tables and the
// module's own allocator) and the assembly wrappers 0x45491..0x458c0. The Miles AIL API
// (0x9f74f..0xa4000, cdecl) is environment: every call goes to g.env.ail (see referenceAil),
// the frame wait [0xf4350] (FUN_00082445, VGA retrace polling) to g.env.waitRetrace.
//
// Tables (static addresses): sequences 0x1e0fbc (8 x 12 bytes: data, size, AIL handle),
// samples 0x1e101c (250 x 0x30 bytes), sample channels 0x1e47ac (16 x 12 bytes), allocator
// blocks 0x1e3efc (0x116 x 8 bytes: address, size; sorted, dense) over the region
// [0x11de68]..+[0x11de6c].
import { S } from './memory.js';
import { cstr } from './crt.js';
import { selectDir } from './files.js';
import { fopen, fclose, fseek, ftell, fread, fgets, sscanf } from './stdio.js';

const SEQ = 0x1e0fbc;
const SMP = 0x1e101c;
const CHN = 0x1e47ac;
const BLK = 0x1e3efc;
const NBLK = 0x116;
const seq = (i) => SEQ + Math.imul(i, 0xc);
const smp = (i) => SMP + Math.imul(i, 0x30);
const blk = (i) => BLK + i * 8;

// Values the reference setup's AIL returned (SBPRO2.MDI, digital driver installed):
// AIL_allocate_sequence_handle -> 0x404040 [obs: static 0x1e0fc4 in the level_load and
// level_start captures], AIL_MDI_driver_type -> 2 [obs: the sequence names carry the prefix
// 'C' = 'A' + 2, 0x13456e "Cbattle.xmi"]; every other call's result is unused or 0.
export const AIL_REFERENCE = { sequenceHandle: 0x404040, mdiDriverType: 2 };

export function referenceAil(p = AIL_REFERENCE) {
  const zero = () => 0;
  return {
    AIL_allocate_sequence_handle: () => p.sequenceHandle, // 0xa29bd (mdi)
    AIL_release_sequence_handle: zero, // 0xa2aa2 (seq)
    AIL_init_sequence: zero, // 0xa2b0f (seq, data, track) -> status, unused
    AIL_start_sequence: zero, // 0xa2c08 (seq)
    AIL_stop_sequence: zero, // 0xa2c75 (seq)
    AIL_end_sequence: zero, // 0xa2d4f (seq)
    AIL_set_sequence_volume: zero, // 0xa2e3e (seq, volume, ms)
    AIL_set_XMIDI_master_volume: zero, // 0xa32ca (mdi, volume)
    AIL_MDI_driver_type: () => p.mdiDriverType, // 0xa351e (mdi)
    AIL_branch_index: zero, // 0xa3d39 (seq, marker)
    AIL_register_trigger_callback: zero, // 0xa3e9c (seq, callback live address)
    AIL_end_sample: zero, // 0xa149c (sample)
    AIL_release_sample_handle: zero, // 0xa1071 (sample)
    AIL_set_digital_master_volume: zero, // 0xa1b5a (dig, volume)
  };
}

function ail(g) {
  if (!g.env.ail) g.env.ail = referenceAil();
  return g.env.ail;
}

// CALL [0xf4350] = FUN_00082445: wait for the VGA retrace; no memory effect
function frame(g) {
  if (g.d(0xf4350) !== S(0x82445)) {
    g.unsupported(0x45497, `frame hook [0xf4350] = 0x${g.d(0xf4350).toString(16)}`);
    return;
  }
  if (g.env.waitRetrace) g.env.waitRetrace();
}

// --- allocator ---------------------------------------------------------------------------

// FUN_00021cbe: free bytes after each block (the gap before block 0 is not counted)
function freeSpace(g) {
  let sum = 0;
  for (let i = 0; i < NBLK; i++) {
    if (g.d(blk(i)) === 0) continue;
    const end = g.d(blk(i)) + g.d(blk(i) + 4);
    if (i === 0x115 || g.d(blk(i + 1)) === 0) sum = (sum + (g.d(0x11de68) + g.d(0x11de6c) - end)) | 0;
    else sum = (sum + (g.d(blk(i + 1)) - end)) | 0;
  }
  return sum;
}

// FUN_00021d6d: first fit; returns the live address or 0
function alloc(g, size) {
  size |= 0;
  if (g.d(0x11de68) === 0 || size === 0) return 0;
  let n = 0;
  while (n < NBLK && g.d(blk(n)) !== 0) n++;
  if (n === NBLK) return 0;
  if (n === 0) {
    g.setd(blk(0), g.d(0x11de68));
    g.setd(blk(0) + 4, size);
    return g.d(blk(0));
  }
  for (let j = 1; j <= n; j++) {
    const end = (g.d(blk(j - 1) + 4) + g.d(blk(j - 1))) >>> 0;
    const gap = j < n ? (g.d(blk(j)) - end) | 0 : (g.d(0x11de68) + g.d(0x11de6c) - end) | 0;
    if (size > gap) continue;
    for (let k = 0x115; k > j; k--) {
      g.setd(blk(k), g.d(blk(k - 1)));
      g.setd(blk(k) + 4, g.d(blk(k - 1) + 4));
    }
    g.setd(blk(j), end);
    g.setd(blk(j) + 4, size);
    return end;
  }
  return 0;
}

// FUN_00021f13 (via FUN_000220f7, which skips 0)
function free(g, p) {
  if (p === 0) return;
  let i = 0;
  while (i < NBLK && g.d(blk(i)) !== p) i++;
  if (i === NBLK) return;
  for (let k = i; k < 0x115; k++) {
    g.setd(blk(k), g.d(blk(k + 1)));
    g.setd(blk(k) + 4, g.d(blk(k + 1) + 4));
  }
  g.setd(blk(0x115), 0);
  g.setd(blk(0x115) + 4, 0);
}

// --- files -------------------------------------------------------------------------------

// FUN_00011b35: fopen with the critical-error retry flag (the INT 24h retry is not modelled)
function fopenRetry(g, name, mode) {
  g.setd(0x1dec24, 1);
  g.setd(0x1dec24, 0);
  return fopen(g, name, mode);
}

// FUN_00011957: fopen in the patch directory (dir >= 3), else in directory `dir`
function fopenIn(g, name, mode, dir) {
  if (dir >= 3 && selectDir(g, 7) === 0) {
    const f = fopenRetry(g, name, mode);
    if (f) return f;
  }
  selectDir(g, dir);
  return fopenRetry(g, name, mode);
}

// FUN_00021fca: open an audio file (its sprintf of "C:\Z\audio\name" goes to an unused local)
const fopenAudio = (g, name, mode) => fopenIn(g, name, mode, 5);

// FUN_00022020: load a whole audio file into the region; `putSize` receives the file size
// where the original stores it through its pointer argument. Returns the address or 0.
function loadBlob(g, name, putSize) {
  const f = fopenAudio(g, name, 'rb');
  if (!f) return 0;
  fseek(g, f, 0, 2);
  const size = ftell(g, f) | 0;
  putSize(size);
  fseek(g, f, 0, 0);
  let p = 0;
  if (size <= 0 || (p = alloc(g, size)) === 0) {
    fclose(g, f);
    return 0;
  }
  const n = fread(g, p, 1, size, f);
  fclose(g, f);
  if (n === size) return p;
  free(g, p);
  return 0;
}

// --- samples -----------------------------------------------------------------------------

// FUN_000221ba: release sample `i` (the data only when not shared with another entry)
function releaseSample(g, i) {
  if (g.d(0x11de54) === 0 || g.d(smp(i) + 0xc) === 0) return;
  if (g.d(smp(i) + 0x10) === 0) free(g, g.d(smp(i) + 0xc));
  g.setd(smp(i) + 0xc, 0);
  g.setd(smp(i) + 0x14, 0);
  g.setd(smp(i) + 0x2c, 0xffffffff);
  g.setd(smp(i) + 0x10, 0);
}

// FUN_0002223e
function releaseSamples(g) {
  if (g.d(0x11de54) === 0) return;
  for (let i = 0; i < 0xfa; i++) releaseSample(g, i);
}

// FUN_0009f51c _splitpath(path, NULL, NULL, fname, NULL): the file name part, at most 8 chars
function splitFname(g, dst, path) {
  let s = 0;
  if (path.length && path[1] === ':') s = 2;
  let start = s;
  let dot = -1;
  for (let i = s; i < path.length; i++) {
    const c = path[i];
    if (c === '.') dot = i;
    else if (c === '\\' || c === '/') { start = i + 1; dot = -1; }
  }
  const end = dot >= 0 ? dot : path.length;
  const n = Math.min(Math.max(end - start, 0), 8);
  for (let i = 0; i < n; i++) g.m.w8(dst + i, path.charCodeAt(start + i) & 0xff);
  g.m.w8(dst + n, 0);
}

// FUN_0009f5f5 strncmp on live addresses
function strncmp(g, a, b, n) {
  for (; n > 0; n--, a++, b++) {
    const x = g.m.u8(a);
    const y = g.m.u8(b);
    if (x !== y) return x - y;
    if (x === 0) return 0;
  }
  return 0;
}

// FUN_0009f6fc strnicmp on JS strings (only equality is used)
function strnieq(a, b, n) {
  const low = (c) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
  for (let i = 0; i < n; i++) {
    const x = low(i < a.length ? a.charCodeAt(i) & 0xff : 0);
    const y = low(i < b.length ? b.charCodeAt(i) & 0xff : 0);
    if (x !== y) return false;
    if (x === 0) return true;
  }
  return true;
}

// FUN_00022282: define sample `i` from file `name`; 0, or -1 (bad index), -4 (load failed)
function defineSample(g, i, name, prio, stereo, count, freq, vol) {
  if (g.d(0x11de54) === 0) return 0;
  if (i < 0 || i >= 0xfa) return -1;
  releaseSample(g, i);
  const r = S(smp(i));
  splitFname(g, r, name);
  for (;;) {
    let n = 0;
    while (g.m.u8(r + n)) n++;
    if (n >= 8) break;
    g.m.w8(r + n, 0x20); // strcat " "
    g.m.w8(r + n + 1, 0);
  }
  let j = 1;
  for (; j < 0xfa; j++) {
    if (j === i || g.d(smp(j) + 0xc) === 0) continue;
    if (strncmp(g, S(smp(j)), r, 8) === 0) break;
  }
  if (j === 0xfa) {
    let size; // local [EBP-0x14]: set whenever the load succeeds
    const p = loadBlob(g, name, (v) => { size = v; });
    g.setd(smp(i) + 0xc, p);
    if (p === 0) return -4;
    g.setd(smp(i) + 0x14, size);
    g.setd(smp(i) + 0x10, 0);
  } else {
    g.setd(smp(i) + 0xc, g.d(smp(j) + 0xc));
    g.setd(smp(i) + 0x14, g.d(smp(j) + 0x14));
    g.setd(smp(i) + 0x10, 1);
  }
  g.setd(smp(i) + 0x18, prio);
  g.setd(smp(i) + 0x1c, stereo);
  g.setd(smp(i) + 0x20, count);
  g.setd(smp(i) + 0x24, freq);
  g.setd(smp(i) + 0x28, vol);
  return 0;
}

// FUN_0002244e: load the sample list file `name` ("%d %s %d %c %d %d %d" per line, '#'
// comments). 0, or -2 (no file), -5 (a line with fewer than 2 fields), or defineSample's error.
function loadSampleList(g, name) {
  if (g.d(0x11de54) === 0) return 0;
  const f = fopenAudio(g, name, 'rt');
  if (!f) return -2;
  let id; // [EBP-0x34] and the %c byte [EBP-0x4] are not reset per line
  let chr;
  for (;;) {
    let prio = 0, stereo = 0, count = 0, freq = 0x2b11, vol = 0x7f;
    let line = fgets(g, f, 0x80);
    if (line === null) break;
    const h = line.indexOf('#');
    if (h >= 0) line = line.slice(0, h);
    if (line === '' || line.charCodeAt(0) === 0x0a) continue;
    const { n, v } = sscanf(line, '%d %s %d %c %d %d %d');
    if (n < 2) {
      fclose(g, f);
      return -5;
    }
    let file;
    [id, file] = v;
    if (n > 2) prio = v[2];
    if (n > 3) chr = v[3];
    if (n > 4) count = v[4];
    if (n > 5) freq = v[5];
    if (n > 6) vol = v[6];
    if (chr === undefined) {
      g.unsupported(0x22579, 'sample list line without the mono/stereo field (uninitialised local)');
      fclose(g, f);
      return -5;
    }
    stereo = chr === 0x53 || chr === 0x73 ? 1 : 0;
    // language versions: ROBnnnnnn / COMPnnnnnn speech samples get the language letter
    if ((strnieq('ROB', file, 3) && file.length === 9) || (strnieq('COMP', file, 4) && file.length === 10)) {
      const k = (g.b(0x10d44b) - 2) & 0xff;
      if (k <= 3) file = 'fgsi'[k] + file.slice(1);
    }
    const r = defineSample(g, id, file, prio, stereo, count, freq, vol);
    if (r !== 0) {
      fclose(g, f);
      return r;
    }
    if (id >= 0x80 && freeSpace(g) < 100000) break;
  }
  fclose(g, f);
  return 0;
}

// --- sample channels ---------------------------------------------------------------------

// FUN_00022930: end and release the AIL sample handle of channel `i`
function releaseChannel(g, i) {
  if (g.d(0x11de54) === 0) return;
  if ((i | 0) < 0 || (i | 0) >= (g.d(0x11de82) | 0)) return;
  const h = g.d(CHN + Math.imul(i, 0xc));
  if (h === 0) return;
  ail(g).AIL_end_sample(h);
  ail(g).AIL_release_sample_handle(g.d(CHN + Math.imul(i, 0xc)));
  g.setd(CHN + Math.imul(i, 0xc), 0);
  g.setd(CHN + Math.imul(i, 0xc) + 4, 0);
}

// FUN_000229b5: release all sample channels
export function fn229b5(g) {
  if (g.d(0x11de54) === 0) return;
  for (let i = 0; i < (g.d(0x11de82) | 0); i++) {
    g.setd(0x10cc06, 0x1100);
    if (i === 0) g.setd(0x10cc06, 0x11);
    releaseChannel(g, i);
  }
}

// FUN_00022c1c
function digitalVolume(g, v) {
  if (g.d(0x11de54) !== 0) ail(g).AIL_set_digital_master_volume(g.d(0x1e4888), v);
}

// --- sequences ---------------------------------------------------------------------------

const seqLoaded = (g, i) => g.d(0x11de5c) !== 0 && g.d(seq(i)) !== 0;

// FUN_0002329b
export function stopSequence(g, i) {
  if (!seqLoaded(g, i)) return;
  if (g.d(0x11de64) !== 0) fn229b5(g);
  ail(g).AIL_stop_sequence(g.d(seq(i) + 8));
}

// FUN_000232ed
function stopSequences(g) {
  for (let i = 0; i < 8; i++) stopSequence(g, i);
}

// FUN_00022fae: end the sequence, release its handle, free its data (the handle stays stored)
function releaseSequence(g, i) {
  if (!seqLoaded(g, i)) return;
  ail(g).AIL_end_sequence(g.d(seq(i) + 8));
  ail(g).AIL_release_sequence_handle(g.d(seq(i) + 8));
  free(g, g.d(seq(i)));
  g.setd(seq(i), 0);
  g.setd(seq(i) + 4, 0);
}

// FUN_0002302f
function releaseSequences(g) {
  for (let i = 0; i < 8; i++) releaseSequence(g, i);
}

// FUN_000239f8: the MIDI driver letter that prefixes sequence file names ('A' + type)
function driverLetter(g) {
  let t = ail(g).AIL_MDI_driver_type(g.d(0x1e4890)) & 0xff;
  if (t === 3) t = 5;
  if (t === 0) {
    g.unsupported(0x23a27, 'MDI driver type 0: FUN_00023a68 reads MDI.INI (AIL_read_INI 0xa0019)');
    return 0x41;
  }
  return t + 0x41;
}

// FUN_00023067: load sequence `i` from the file named at live `name` (its first character
// is replaced by the driver letter). 0, or -2 (load failed).
function loadSequence(g, i, name) {
  freeSpace(g); // result unused
  if (g.d(0x11de5c) === 0) return 0;
  if (g.d(seq(i)) !== 0) {
    stopSequence(g, i);
    releaseSequence(g, i);
  }
  g.m.w8(name, driverLetter(g) & 0xff);
  const p = loadBlob(g, cstr(g.m, name), (v) => g.setd(seq(i) + 4, v));
  g.setd(seq(i), p);
  if (p === 0) return -2;
  const h = ail(g).AIL_allocate_sequence_handle(g.d(0x1e4890)) >>> 0;
  if (h === 0) {
    g.unsupported(0x2310d, 'no AIL sequence handle (fatal error FUN_0002364c)');
    return -2;
  }
  ail(g).AIL_init_sequence(h, g.d(seq(i)), 0);
  g.setd(seq(i) + 8, h);
  return 0;
}

// FUN_00023224: start sequence `i` (trigger callback FUN_0002314e)
function startSequence(g, i) {
  if (!seqLoaded(g, i)) return 0;
  g.setd(0x11de7c, 0);
  ail(g).AIL_register_trigger_callback(g.d(seq(i) + 8), S(0x2314e));
  ail(g).AIL_start_sequence(g.d(seq(i) + 8));
  return 0;
}

// FUN_000231a8: branch sequence `eax` to marker `edx` now (ebx != 0) or at the next trigger
export function fn231a8(g, eax, ebx, edx) {
  if (!seqLoaded(g, eax)) return;
  g.setd(0x11de7c, 0);
  if ((edx | 0) < 0 || (edx | 0) > 0x7f) return;
  if (ebx !== 0) {
    ail(g).AIL_branch_index(g.d(seq(eax) + 8), edx);
    return;
  }
  g.setb(0x1e489a, edx);
  g.setd(0x11de7c, 1);
}

// FUN_000233d9
function midiVolume(g, v) {
  if (g.d(0x11de5c) !== 0) ail(g).AIL_set_XMIDI_master_volume(g.d(0x1e4890), v);
}

// FUN_0002340e: fade sequence `eax` to volume 0 over `edx` seconds
export function fadeSequence(g, eax, edx) {
  if (!seqLoaded(g, eax)) return;
  ail(g).AIL_set_sequence_volume(g.d(seq(eax) + 8), 0, Math.imul(edx, 1000));
}

// --- assembly wrappers -------------------------------------------------------------------

// MUL byte ptr [0xf3d63] with EAX = 0xf0, then the level's byte at LEVELS.DAT record + 0x6e
const levelMusic = (g) => g.b(0xd2402 + ((0xf0 * g.b(0xf3d63)) & 0xffff));

// FUN_00045491: wait 120 frames
function wait120(g) {
  for (let i = 0; i < 0x78; i++) frame(g);
}

// FUN_000454a2: sound setup at level start
export function levelSound(g) {
  fadeSequence(g, 0, 2);
  wait120(g);
  stopSequences(g);
  fn229b5(g);
  releaseSequences(g);
  releaseSamples(g);
  loadEffects(g);
  g.setd(0x11d76a, 0);
  startMusic(g, 0);
  if (g.b(0x134469) !== 0) {
    stopMusic(g);
    musicVolume(g);
  }
}

// FUN_0004579b: the menu sample list (sfx.lst)
export function loadMenuEffects(g) {
  releaseSamples(g);
  loadSampleList(g, cstr(g.m, S(0x1c5188)));
}

// FUN_000457ab: the level's sample list ([0x13457c + music index * 4])
export function loadEffects(g) {
  releaseSamples(g);
  loadSampleList(g, cstr(g.m, g.d(0x13457c + levelMusic(g) * 4)));
}

// FUN_000457cf: EAX = 0: the level's music; 1..4: the tune [0x1345f4 + EAX*4] (> 4: 1).
// The PUSHAD/POPAD around the stop keeps the caller's EAX for the compare.
export function startMusic(g, eax) {
  stopSequence(g, 0);
  initSequence(g);
  eax |= 0;
  if (eax === 0) {
    const k = levelMusic(g);
    g.m.copy(S(0x13456f), g.d(0x1345b8 + k * 4), 0xd);
    loadSequence(g, 0, S(0x13456e));
    midiVolume(g, (g.b(0x13446d) + g.sb(0x1345ef + levelMusic(g))) | 0);
    musicVolume(g);
    return;
  }
  if (eax > 4) eax = 1;
  g.m.copy(S(0x13456f), g.d((0x1345f4 + eax * 4) >>> 0), 0xd);
  loadSequence(g, 0, S(0x13456e));
  musicVolume(g);
}

// FUN_0004587a
export function stopMusic(g) {
  startSequence(g, 0);
  fn231a8(g, 0, 0, 0xffffffff);
  musicVolume(g);
}

// FUN_0004589b: master volumes from the options (digital [0x13446f], music [0x13446d])
export function musicVolume(g) {
  digitalVolume(g, g.b(0x13446f) & 0x7f);
  midiVolume(g, g.b(0x13446d) & 0x7f);
}

// FUN_000458c0: load and start C_init.xmi (sequence 0), then wait 60 frames
function initSequence(g) {
  loadSequence(g, 0, S(0x1c4c6d));
  startSequence(g, 0);
  for (let i = 0; i < 0x3c; i++) frame(g);
}
