// Environment of the reference boot: what DOS/4GW, DOSBox's DOS and BIOS hand to ZED.EXE at the
// LE entry (static 0x9ebb0) and answer until the game's main (0x137b8). Nothing here is game
// logic. Values are tagged:
//   [obs]  observed in the reference DOSBox setup (boot capture local/captures/calls/boot,
//          full-memory dumps local/captures/l1s_run*/tick*.mem, local/traces/dpmi.json)
//   [model] chosen by the port where no observation exists and nothing game-visible depends on it
// Details and evidence: docs/evidence/boot.md.

export const DOS4GW_REFERENCE = {
  // [obs] environment block of ZED.EXE (l1s_runA tick0.mem, linear 0x1db0): three strings, then
  // the program name. The Watcom run-time copies it into its heap (FUN_000b623c); the game only
  // calls getenv("NAME") (not present).
  envStrings: ['COMSPEC=Z:\\COMMAND.COM', 'BLASTER=A220 I7 D1 H5 T6', 'PATH=Z:\\;y:\\dos'],
  programName: 'C:\\Z\\ZED.EXE',
  // [obs] PSP command tail (length 14, two leading spaces): Z.BAT runs
  // "ZED.EXE /CD:D /yesuv %1 %2 %3 %4 %5" (PSP at linear 0x1e60 in tick0.mem; the game's copy at
  // 0x1a4608 in the boot capture)
  cmdTail: '  /CD:D /yesuv',
  // [obs] DOS version 5.0 (INT 21h/30h), current drive C:, directory \Z (getcwd -> 0x1dea9c)
  dosVersion: [5, 0],
  drive: 'C',
  cwd: { C: '\\Z', D: '\\' },
  // [obs] BIOS video mode before the game sets mode 2 (INT 10h/0Fh -> [0xfe969] = 3)
  biosVideoMode: 3,
  // [obs] DPMI 0100h (allocate DOS memory) results in boot order (local/traces/dpmi.json):
  // FUN_0003808e's 0x100 paragraphs -> segment 0x09b0, selector 0x01c8
  dosBlocks: [{ paras: 0x100, seg: 0x09b0, sel: 0x01c8 }],
  // [obs] VBE 4F00h VbeInfoBlock DOSBox returns (first 20 bytes; the rest of the 256-byte block is
  // zero): "VESA", version 2.00, OEM string C000:0178, capabilities 0, mode list C000:0100,
  // 64 x 64 KB. The game keeps a copy at 0x1e6530 (boot capture).
  vbeInfo: [0x56, 0x45, 0x53, 0x41, 0x00, 0x02, 0x78, 0x01, 0x00, 0xc0, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x01, 0x00, 0xc0, 0x40, 0x00],
  // [obs] time of day at startup in hundredths of a second (INT 21h/2Ch, FUN_000aa064 ->
  // [0x1fe14c] = 0x5b619d = 16:38:07.65 in the boot capture). Real time, different per run;
  // clock() measures from it. The RNG seed (main, 0x1386c) is clock() = 0xc0 in the reference
  // run: a separate input (docs/evidence/boot.md).
  startTime: 0x5b619d,
  // [obs] DOS/4GW's free-memory bookkeeping visible in not yet allocated extended memory at the
  // hand-over: the dword 5AF00FA5h at offset 0x3ff0 of every 16 KB page from 0x404000 to
  // 0x860000, and two block headers. Parts survive into the level (the pool and sound blocks are
  // not cleared by the game) [obs: 177 of 279 markers at level_load entry].
  freeMemory: {
    marker: 0x5af00fa5, from: 0x407ff0, to: 0x860000, step: 0x4000,
    bytes: [[0x40a005, [0xf6, 0x0b]], [0x40aff4, [0x01, 0xf5, 0x0b]]],
  },
};

// Bytes DOS/4GW leaves in free extended memory (part of the initial memory image).
export function writeFreeMemory(mem, env = DOS4GW_REFERENCE) {
  const f = env.freeMemory;
  for (let a = f.from; a < f.to && a + 4 <= mem.u8a.length; a += f.step) mem.w32(a, f.marker);
  for (const [a, b] of f.bytes) mem.set(a, b);
}
