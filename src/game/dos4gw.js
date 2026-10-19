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
  // --- from the game's main on ---
  // [obs] ESP at main entry (boot capture registers; set up by cstart and C main)
  mainEsp: 0x4015cc,
  // [obs] high word of EBX at main entry (left by C main), visible in [0xf3fe4] = EBX after
  // INT 21h/62h (BX = PSP selector 0x28)
  pspEbxHigh: 0x0027,
  // [obs] clock() at 0x1386c = 0xc0 hundredths since startup (the RNG seed)
  clockAtMain: 0xc0,
  // [obs] the program's data selector (DS = SS = 0x168 at main entry; the Miles timer keeps it
  // at 0x144266)
  dataSelector: 0x168,
  // [obs] DOS/4GW protected-mode vectors the game saves: INT 2 / 9 at 0080:0D49 (0x144fa0,
  // 0x1d59f4), INT 24h at 0080:5D36 (0x1c543f); real-mode INT 9 at 0188:0020 (0x1d5a0c);
  // INT 8 at 0080:0D49 / real mode 0188:0000 (the Miles timer's saved vectors 0x14424c..)
  pmVectors: { 0x02: [0x80, 0xd49], 0x08: [0x80, 0xd49], 0x09: [0x80, 0xd49], 0x24: [0x80, 0x5d36] },
  rmVectors: { 0x08: [0x0188, 0x0000], 0x09: [0x0188, 0x0020] },
  // [obs] DPMI 0100h BX=FFFFh fails with BX = 0x924b paragraphs (local/traces/dpmi.json #7)
  dosLargestBlock: 0x924b,
  // [obs] DPMI 0500h: 0xbf6 free pages before the pool, 0xe90 linear pages (0x10cc53 in the
  // level_load capture holds 0x7b4 = 0xbf6 - 0x442 after the 0x441300-byte pool)
  freePages: 0xbf6,
  linearPages: 0xe90,
  // [obs] DPMI 0100h for the obj2 copy: segment 0x0dad, selector 0x1f8 (dpmi.json #11)
  obj2Block: { seg: 0x0dad, sel: 0x1f8 },
  // [obs] CPU detection: CPUID present, "GenuineIntel", family 4 (0x139914/0x139915/0x11b60c);
  // the PIT speed measurement of 0xbeaf8 gave 0x3ea (0x139916)
  cpu: { cpuid: true, vendor: 'GenuineIntel', family: 4, speed: 0x3ea },
  // [obs] DOS/4GW's free-memory bookkeeping visible in not yet allocated extended memory at the
  // hand-over: the dword 5AF00FA5h at offset 0x3ff0 of every 16 KB page from 0x404000 to
  // 0x860000, and two block headers. Parts survive into the level (the pool and sound blocks are
  // not cleared by the game) [obs: 177 of 279 markers at level_load entry].
  freeMemory: {
    marker: 0x5af00fa5, from: 0x407ff0, to: 0x860000, step: 0x4000,
    bytes: [[0x40a005, [0xf6, 0x0b]], [0x40aff4, [0x01, 0xf5, 0x0b]]],
  },
};

// DPMI 0501h answers of the reference run (local/traces/dpmi.json): the game heap pool at
// 0x40a000 (handle 0001:9897), temporary file buffers <= 0x4000 bytes at 0x1a0000 and larger
// ones at 0x855000 (handle 0001:9899).
export function dpmiBlock(size) {
  if (size === 0x441300) return { addr: 0x40a000, si: 1, di: 0x9897 };
  if (size <= 0x4000) return { addr: 0x1a0000, si: 1, di: 0x9899 };
  if (size === 0x10520 || size === 0x10d00) return { addr: 0x855000, si: 1, di: 0x9899 };
  throw new Error(`DPMI 0501h of 0x${size.toString(16)} bytes: no reference answer`);
}

// INT 33h of DOSBox's mouse driver as the game sees it [obs: 0xff35a/0xfe978 = 0xff from
// BX = FFFFh (two buttons) of function 0, 0x1c4c8e = 4 (PS/2) and 0x1c4c8d = 0 from function
// 24h]; other functions leave the registers (position set/get through the input contract)
export function dosboxMouse(r) {
  const f = r.eax & 0xffff;
  if (f === 0) return { ...r, eax: 0xffff, ebx: 0xffff };
  if (f === 0x24) return { ...r, ebx: 0x0626, ecx: 0x0400 };
  return r;
}

// Bytes DOS/4GW leaves in free extended memory (part of the initial memory image).
export function writeFreeMemory(mem, env = DOS4GW_REFERENCE) {
  const f = env.freeMemory;
  for (let a = f.from; a < f.to && a + 4 <= mem.u8a.length; a += f.step) mem.w32(a, f.marker);
  for (const [a, b] of f.bytes) mem.set(a, b);
}
