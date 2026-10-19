// JV film pictures (src/game/jvdec.js, the decoders FUN_00021bba / 00021bd8 / 00021b93 writing to
// video memory in mode 13h, src/game/jv.js): the bit reader and the block codes on synthetic data,
// and whole decoded frames of the boot films against the pictures the Unicorn oracle's VGA model
// produced from the original code [oracle: tools/oracle/emu_m2.py --vga --vgasnap / --jvsnap;
// the comparison tool is tools/dev/jv_frames.mjs, which found 0 differing pixels and DAC bytes on
// all 8 frames below]. The hashes are SHA-256 (first 16 hex digits) of the 64000 picture bytes and
// of the 768 DAC bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { bootFrames } from './frontend-run.js';
import { JvBits, decodeBlocks } from '../../src/game/jvdec.js';
import { Memory } from '../../src/game/memory.js';
import { SoundOutput } from '../../src/host/sound.js';
import { bootAudio } from '../../src/game/boot-input.js';
import { hostBoot, runUntil, press, ticks } from './hostflow.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

// [oracle] E_logo.jv played without a key: the picture after n decoded frames (snapshot at the
// (n+1)-th entry of FUN_00020fa3)
const LOGO = { 9: '4036a66e1acdf84f', 39: '6b5a0f1b4be1d996', 79: '22a1db5cf4d1635f', 139: '4aedae4fa67b0ec5' };
const LOGO_DAC = 'f24076295b7fd081';
// [oracle] E_intro.jv (the logo cut short): the picture with [0x1e0f98] = n frames decoded
const INTRO = { 20: ['8d52dde11299a50d', '8199d2b03d9cef62'], 100: ['2f71725fdfa02fff', '8199d2b03d9cef62'],
  200: ['5c3a2d943f43fe2e', '8199d2b03d9cef62'], 400: ['a9b935f00a841910', '4e89d5783452e9fa'] };

function mem(bytes) {
  const m = new Memory(0x1000);
  m.set(0x100, bytes);
  return m;
}

test('JV bit stream: 2-bit codes MSB first, bytes at any bit offset (FUN_00021139), word/dword order', () => {
  const m = mem([0b10110100, 0b11110000, 0x0f, 0x12, 0x34, 0x56, 0x78]);
  const b = new JvBits(m, 0x100);
  assert.equal(b.bits(2), 0b10);
  assert.equal(b.bits(2), 0b11);
  assert.equal(b.byte(), 0b01001111, 'the 8 bits from bit offset 4');
  assert.equal(b.esi, 0x101, 'ESI + 1, the bit mask unchanged');
  assert.equal(b.dl, 0x08);
  const w = new JvBits(m, 0x103);
  assert.equal(w.word(), 0x3412);
  const d = new JvBits(mem([0x11, 0x22, 0x33, 0x44]), 0x100);
  assert.equal(d.dword(), 0x44332211);
});

test('JV blocks: fill, 2-colour 8x8 (rows 0..3 from the second dword), 4x4 and 2x2 quadrants, skip', () => {
  // block 0: code 1 (fill 8x8 with 0x55); block 1: code 2 (colours 0x01/0x02, EBP then ECX
  // masks); block 2: code 0 (skip); block 3: code 3 -> four 4x4: code 1 fill 7, then three code 0
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(1, 2); put(0x55, 8);
  put(2, 2); put(0x01, 8); put(0x02, 8);
  for (const b of [0x00, 0x00, 0x00, 0xff]) put(b, 8); // EBP (rows 4..7, top byte first): row 4 = all BH
  for (const b of [0x00, 0x00, 0x00, 0x80]) put(b, 8); // ECX: rows 0..3, row 0 = pixel 0 BH
  put(0, 2);
  put(3, 2); put(1, 2); put(7, 8); put(0, 2); put(0, 2); put(0, 2);
  while (bits.length % 8) bits.push(0);
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const m = new Memory(0x10000);
  m.set(0x100, bytes);
  const pic = new Uint8Array(320 * 200).fill(0xee);
  // decode only the first row of blocks: the stream ends after block 3; later blocks read zeros
  // (code 0 = skip)
  decodeBlocks(m, 0x100, (o, v) => { pic[o] = v; }, 320, 200);
  const px = (x, y) => pic[y * 320 + x];
  assert.equal(px(0, 0), 0x55); assert.equal(px(7, 7), 0x55);
  assert.equal(px(8, 0), 0x02, 'row 0 pixel 0: top bit of the second dword');
  assert.equal(px(9, 0), 0x01);
  assert.equal(px(8, 4), 0x02); assert.equal(px(15, 4), 0x02, 'row 4 from the top byte of the first dword');
  assert.equal(px(8, 7), 0x01); assert.equal(px(15, 3), 0x01);
  assert.equal(px(16, 0), 0xee, 'skipped block keeps the picture');
  assert.equal(px(24, 0), 7); assert.equal(px(27, 3), 7, 'first 4x4 quadrant filled');
  assert.equal(px(28, 0), 0xee); assert.equal(px(24, 4), 0xee);
  assert.equal(decodeBlocks(m, 0x100, () => {}, 320, 100), null, 'only 320x200 is decoded (FUN_00021bd8)');
});

// The film's sound stream reaches the sound output: the ported Miles mixer plays the stream sample
// (buffers loaded by the end-of-buffer callback FUN_00022c51) into the DMA halves that
// src/host/sound.js renders; the host front end gives the time (src/host/frontend.js).
test('JV film sound: E_logo\'s stream is mixed into the DMA halves the sound output plays; the publisher picture is silent', async () => {
  const sound = new SoundOutput({ rate: 22050 });
  const h = await hostBoot({ audio: sound.provider(bootAudio()) });
  const g = h.g;
  const peak = (b) => { let m = 0; if (b) for (const v of b) m = Math.max(m, Math.abs(v)); return m; };
  runUntil(h, () => g.b(0x1d632e) !== 0 || h.input.frames > 150); // the publisher picture loads
  ticks(h, 100);
  sound.take();
  let w0 = sound.stats.dmaWrites;
  ticks(h, 120); // inside its 300-frame wait
  assert.equal(g.d(0x11de40), 0, 'no film open yet');
  assert.equal(sound.stats.dmaWrites - w0, 0, 'negative control: no DMA halves before the film');
  assert.equal(peak(sound.take()), 0);
  press(h, 1);
  runUntil(h, () => g.d(0x11de40) !== 0 && g.d(0x10cc39) === 2);
  sound.take();
  w0 = sound.stats.dmaWrites;
  runUntil(h, () => g.d(0x1e0f98) >= 60);
  const n = sound.stats.dmaWrites - w0;
  assert.ok(n > 30, `${n} DMA halves while 60 film frames played`);
  assert.ok(peak(sound.take()) > 0.05, 'the film\'s PCM is not silent');
  assert.ok(g.d(0x11de8a) > 0, 'the end-of-buffer callback loaded stream buffers ([0x11de8a])');
});

test('JV films: decoded pictures and DAC equal the oracle frames of E_logo and E_intro', async () => {
  const logo = await bootFrames({ script: [{ key: 0x01 }] });
  let n = 0;
  const seen = {};
  for (let k = 0; k < 1e6 && n < 139; k++) {
    const s = logo.steps.next();
    if (s.done) break;
    if (s.value !== 'film') continue;
    n++;
    if (LOGO[n]) seen[n] = [sha(logo.vga.display()), sha(logo.g.env.video.dac)];
  }
  for (const k of Object.keys(LOGO)) assert.deepEqual(seen[k], [LOGO[k], LOGO_DAC], `E_logo after ${k} frames`);

  const jvAt = (scene, f) => (g) => g.d(0x10cc39) === scene && g.d(0x11de40) !== 0 && (g.d(0x1e0f98) | 0) >= f;
  const intro = await bootFrames({ script: [{ key: 0x01 }, { key: 0x01, when: jvAt(2, 30) }] });
  const got = {};
  for (let k = 0; k < 1e7 && Object.keys(got).length < 4; k++) {
    const s = intro.steps.next();
    if (s.done) break;
    if (s.value !== 'film' || intro.g.d(0x10cc39) !== 3) continue;
    const f = intro.g.d(0x1e0f98);
    if (INTRO[f] && !got[f]) got[f] = [sha(intro.vga.display()), sha(intro.g.env.video.dac)];
  }
  for (const k of Object.keys(INTRO)) assert.deepEqual(got[k], INTRO[k], `E_intro after ${k} frames`);
  // negative control: one more frame changes the picture
  assert.notEqual(got[100][0], INTRO[200][0]);
});
