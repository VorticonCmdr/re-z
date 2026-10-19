// Trajectory check: the strict replay of run capture r260 (260 passes of idle level 1 from the
// run's own pass-0 loop head, tick schedule recorded at every main-loop step) equals the
// original at all 31 checkpoints, byte for byte over 0x21f000..0x860000 minus the replay
// exclusions (tests/unit/segment.js replayExclusions: the stack in use, the audio output and
// two DMA-clock variables). This includes the Miles timer interrupt's work between the steps
// (src/game/miles.js, src/game/xmidi.js): the timer accumulators, the sample play positions,
// loop counts and done status, the mixer statics, the XMIDI sequence record, and the trigger
// callback's [0x11de8e].
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRun, replayRun } from './replay.js';
import { S } from '../../src/game/memory.js';
import { REFERENCE_DIG, AIL_REFERENCE, referenceAudio } from '../../src/game/ail.js';
import { registerSequenceCallback } from '../../src/game/xmidi.js';
import { triggerCallback } from '../../src/game/sound.js';
import { SoundOutput } from '../../src/host/sound.js';
import { OplMusic } from '../../src/host/music.js';
import { gameFile } from './fixtures.js';

const run = loadRun('r260');
const has = (d, a) => d.first.some(([x]) => x === a);

test('r260: strict replay equals the original at every checkpoint (31 loop heads)', async () => {
  const { results, stopped } = await replayRun(run);
  assert.equal(stopped, false, JSON.stringify(results.find((r) => r.stop)));
  assert.equal(results.length, 31);
  for (const r of results) assert.equal(r.count, 0, `loop head ${r.checkpoint}: ${JSON.stringify(r.first.slice(0, 8))}`);
});

// The XMIDI trigger fires at the 361st 120 Hz period after the start: the countdown at the
// start is 101 (of the delay byte 0x7f at EVNT + 0x3c), then the delay bytes 0x7f 0x7f 0x06,
// then the controller-119 event at EVNT + 0x40 [static: sequence data in r260 start.bin].
test('r260: the first XMIDI trigger comes from the sequence data (period 361)', async () => {
  let periods = 0;
  let at = null;
  const seq = 0x404040;
  await replayRun(run, {
    last: 25,
    checkAt: () => false,
    wrapEnv: (env, g) => {
      const base = g.m.u32(seq + 0x34);
      const a = env.audio;
      const orig = a.pitInterrupt;
      a.pitInterrupt = (us) => {
        orig(us);
        periods = g.m.u32(seq + 0x34) - base;
        if (at === null && g.b(0x11de8e) === 1) at = periods;
      };
    },
  });
  // the flag is seen at the start of the PIT interrupt after the period that set it
  assert.equal(at, 361);
});

test('negative control: without the PIT interrupts after the last tick the sequence is one period behind', async () => {
  const { results } = await replayRun(run, { last: 20, loopHeadAcc: null, checkAt: (k) => k === 20 });
  const d = results[0];
  assert.ok(d.count > 0);
  assert.ok(has(d, 0x404074), 'interval counter +0x34 compared'); // HSEQUENCE +0x34
  assert.ok(has(d, S(0x144150)), 'timer accumulator compared');
});

test('negative control: a trigger callback that does nothing leaves [0x11de8e] = 0', async () => {
  registerSequenceCallback(0x2314e, () => 0);
  try {
    const { results } = await replayRun(run, { last: 20, checkAt: (k) => k === 20 });
    assert.equal(results[0].count, 1);
    assert.ok(has(results[0], S(0x11de8e)));
  } finally {
    registerSequenceCallback(0x2314e, triggerCallback);
  }
});

test('negative control: samples that never finish make pass 126 choose channel 1', async () => {
  const { results } = await replayRun(run, {
    last: 130,
    checkAt: (k) => k === 130,
    wrapEnv: (env) => { env.audio = referenceAudio({ ...AIL_REFERENCE, dmaHalfUs: 1e12 }); },
  });
  const d = results[0];
  assert.ok(d.count > 0);
  assert.ok(has(d, S(0x10cc06)), 'channel bits');
});

test('negative control: the DMA left running at the start changes the first mixes', async () => {
  const { results } = await replayRun(run, {
    last: 10,
    checkAt: (k) => k === 10,
    dig: { ...REFERENCE_DIG, dmaActive: 1, lastHalf: 1 },
    wrapEnv: (env) => { env.audio = referenceAudio({ ...AIL_REFERENCE, dmaHalfUs: 2e6 }); },
  });
  assert.ok(results[0].count > 0, 'sample still playing at loop head 10');
  assert.ok(has(results[0], 0x84c03c), 'status of HSAMPLE 0 compared');
});

// The sound output only observes: a replay with the host's SoundOutput (src/host/sound.js:
// DMA halves, MIDI into the SBPRO2.MDI driver model and the OPL3, rendering at a host rate)
// leaves the game memory identical to one without,
// byte for byte over the whole memory, while it does render the mixed samples.
test('sound output does not feed back into the simulation (r260, 130 passes)', async () => {
  const plain = await replayRun(run, { last: 130, checkAt: () => false });
  const sound = new SoundOutput({ rate: 22050, maxQueuedSeconds: 1e9 });
  sound.music = new OplMusic(await gameFile('hd:SBPRO2.MDI'), await gameFile('hd:SAMPLE.AD'));
  let simUs = 0;
  const out = await replayRun(run, {
    last: 130,
    checkAt: () => false,
    wrapEnv: (env) => {
      env.audio = sound.provider(referenceAudio());
      const pit = env.audio.pitInterrupt;
      env.audio.pitInterrupt = (us) => { simUs += us; pit(us); };
    },
  });
  assert.equal(out.stopped, false);
  const a = plain.g.m.u8a;
  const b = out.g.m.u8a;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  assert.equal(diff, 0);
  assert.ok(sound.stats.dmaWrites > 10, `DMA writes ${sound.stats.dmaWrites}`);
  assert.ok(sound.stats.midiMessages > 0, 'MIDI messages observed');
  assert.equal(sound.music.stats.messages, sound.stats.midiMessages, 'every message reached the driver');
  const pcm = sound.take();
  let loud = 0;
  for (let i = 0; i < pcm.length; i++) if (pcm[i] !== 0) loud++;
  assert.ok(loud > 1000, `non-silent output samples ${loud}`);
  // the simulated time (PIT interrupts) rendered at 22050 Hz
  assert.ok(Math.abs(pcm.length / 2 - simUs * 22050 / 1e6) <= 1, `${pcm.length / 2} frames for ${simUs} us`);
});
