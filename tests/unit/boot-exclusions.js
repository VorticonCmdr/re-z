// Byte ranges the boot comparisons do not check, each with its reason (docs/evidence/boot.md).
// Every listed range is either environment (DOS/4GW, the UniVBE driver library) or internal
// state of the Watcom C run-time. No game code references any of them: tools/xref.py lists only
// library code (>= 0x9cf00) for each address [static]. The tests assert the exact number of
// capture bytes each class hides.
//
// Addresses are static obj3 addresses unless marked live.
const D = 0x1fe000; // obj3 static -> live

const crt = (a, n, what) => ({ lo: a + D, hi: a + D + n, cls: 'crt', reason: `Watcom C run-time internal: ${what}` });
const uvbe = (a, n, what) => ({ lo: a + D, hi: a + D + n, cls: 'univbe', reason: `UniVBE driver library (UVBELib, SciTech; environment): ${what}` });

export const BOOT_EXCLUSIONS = [
  // --- UniVBE: FUN_0009d630 loads UNIVBE.DRV into the C heap, copies it to DOS memory, calls its
  // real-mode initialisation (S3 detection in DOSBox) and hooks the real-mode INT 10h/2Fh vectors.
  uvbe(0x143b8c, 0x18, 'loader state (DOS block selector/segment, saved real-mode INT 10h/2Fh vectors F000:1340/F000:14E0)'),
  uvbe(0x143ea4, 0x3c, 'text console (window, cursor, BIOS selectors 0x1d0/0x1d8, real-mode call stub selector)'),
  uvbe(0x1fc3e8, 0xa8, 'driver information block (copied from the driver after its initialisation)'),
  uvbe(0x1fdb0c, 0x23e, 'text console state and its printf buffers'),
  // --- Watcom C run-time
  crt(0x143bbc, 0x28, 'raise hook and signal handler table (signal() from FUN_000117df)'),
  crt(0x143c00, 4, 'saved SS (FUN_0009ee88)'),
  crt(0x143c14, 4, '8087 presence flags (FUN_000aadd1)'),
  crt(0x143c1c, 8, 'near heap anchors'),
  // (game code only passes the address &__iob[4] = 0x143ca0 to fprintf, 0x295fa..0x2a1e5)
  crt(0x143c38, 0x9a, 'FILE table __iob (stdin..stdprn: flags, buffers, handles)'),
  crt(0x143e4c, 0x4c, 'start-up variables (stack top/limit, PSP selector, DOS version, environment pointer, environ copy)'),
  crt(0x143f50, 0x20, 'saved INT 1Bh/23h vectors (DOS/4GW 0080:006C/0080:008C, real mode 062E:1168/062E:1188) and the DPMI check flag'),
  crt(0x144db8, 8, 'floating-point exception hooks (FUN_000aab16)'),
  crt(0x144f98, 0x10, 'FPU emulation: lock flag, saved INT 2 vector 0080:0D49'),
  crt(0x149344, 0x4e, 'init/exit routine tables: "done" marks set by FUN_000aa9f0'),
  crt(0x1fc614, 4, 'heap free-list pointer (FUN_000a4b7d)'),
  crt(0x1fca18, 4, 'stream list (FUN_000aa1a6)'),
  crt(0x1fe150, 4, 'stream list head (FUN_000b6639)'),
  crt(0x1ff624, 0x26, 'DOS/4GW selector word (FUN_000ba7a4) and the argv copy of the command line and program name (cstart)'),
  // --- stack: from the run-time's stack limit [0x143e60] = live 0x3fd64a to the top of obj3
  { lo: 0x3fd64a, hi: 0x401630, cls: 'stack', reason: 'stack (frames of cstart, C main and the library calls)' },
  // --- Watcom C heap: DPMI block live 0x402000 (0x8000 bytes): the UniVBE driver image and the
  // run-time's buffers. Not game state (already excluded by the level-init comparisons).
  { lo: 0x402000, hi: 0x40a000, cls: 'heap', reason: 'Watcom C run-time heap (UniVBE driver image, stdio buffers)' },
];

export function bootMask(lo, len, classes = null) {
  const m = new Uint8Array(len);
  for (const x of BOOT_EXCLUSIONS) {
    if (classes && !classes.includes(x.cls)) continue;
    const s = Math.max(x.lo, lo) - lo;
    const e = Math.min(x.hi, lo + len) - lo;
    if (e > s) m.fill(1, s, e);
  }
  return m;
}

// number of bytes per class that differ between `got` (a Memory) and `want` inside the class
export function hiddenByClass(mem, want, lo) {
  const out = {};
  for (const x of BOOT_EXCLUSIONS) {
    let n = 0;
    for (let a = Math.max(x.lo, lo); a < Math.min(x.hi, lo + want.length); a++) if (mem.u8a[a] !== want[a - lo]) n++;
    out[x.cls] = (out[x.cls] || 0) + n;
  }
  return out;
}
