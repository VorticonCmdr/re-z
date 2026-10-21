// Display-mode switch: ZED.EXE FUN_0001abf0 (VESA mode set through the SVGA library at
// 0x37805..0x3c5e0), the VGA counterpart FUN_0001abd9 and FUN_0003b2bc (adapter detection).
// Port I/O, video memory (0xa0000..) and retrace waits are hardware: not reproduced. The
// library's memory state (REGS at 0x1e6490, real-mode call structure at 0x1e64fe, ModeInfoBlock
// copy at 0x1e6773, 0x1e63f4.. 0x1e6896) is.
//
// Environment, g.env.video (defaults = the answers of the Unicorn oracle, tools/oracle):
//   vbeModeInfo  Uint8Array(256): the VBE 4F01h ModeInfoBlock of the game's SVGA mode (required)
//   int10(r)     direct INT 10h; r = {eax, ebx, ecx, edx, esi, edi} is updated in place; returns
//                the CF after the call. Default ORACLE_INT10: AH = 4Fh -> AX = 004Fh, else nothing.
//                DOSBOX_INT10 also answers the adapter detection of FUN_0003b2bc.
//   rmInt10(g, st) INT 31h/0300h real-mode INT 10h on the DPMI call structure at live `st`
//                (default ORACLE_RMINT10: 4F01h copies vbeModeInfo to ES:DI, 4Fxx -> EAX = 4Fh,
//                4F03h -> EBX = mode of the last 4F02h)
//   inp(port)    value of a port read the library stores (0x3cc); default 0
//   selectors    descriptor bases {selector: linear base}; default {0x168: 0 (flat data),
//                0x1c8: 0x9b00 (the library's DOS block, allocated at boot)}
//   retraceCalibration  the value FUN_000824a7 measures into [0xf3d8d]; default 0x1c (oracle;
//                DOSBox measured 0x10 [obs: level_start exit capture]); null = no retrace found
import { vgaOf } from './vga.js';
import { svgaOf } from './svga.js';
import { S } from './memory.js';
import { strcpy } from './crt.js';
import { convertAllSprites } from './sprites.js';
import * as screen from './screen.js';

const REGS = 0x1e6490; // union REGS of the library (passed as in and out)
const SREGS = 0x1e64ac;
const RMCALL = 0x1e64fe; // DPMI real-mode call structure
const MODEINFO = 0x1e6773; // the library's copy of the ModeInfoBlock
const DS_SEL = 0x168; // flat data selector of the reference DOS/4GW run

const sx16 = (v) => (v << 16) >> 16;

export function ORACLE_INT10(r) {
  if (((r.eax >>> 8) & 0xff) === 0x4f) r.eax = ((r.eax & ~0xffff) | 0x4f) >>> 0;
  return false;
}

// DOSBox (VGA, VBE 2.0) answers to the calls the library makes; derived from DOSBox's INT 10h
// behaviour and checked against the detection strings of the level_start capture ("VGA",
// "Analog Color", "yes" at 0x1e6890/0x1e64b8/0x1e643c)
export function DOSBOX_INT10(r) {
  const ax = r.eax & 0xffff;
  const ah = ax >>> 8;
  const set16 = (k, v) => { r[k] = ((r[k] & ~0xffff) | (v & 0xffff)) >>> 0; };
  if (ah === 0x4f) { set16('eax', 0x4f); return false; }
  if (ah === 0x12 && (r.ebx & 0xff) === 0x10) { set16('ebx', 0x0003); return false; } // color, 256K
  if (ax === 0x1a00) { set16('eax', 0x1a); set16('ebx', 0x0008); return false; } // VGA analog color
  if (ax === 0x1130) { set16('ecx', 0x10); r.edx = ((r.edx & ~0xff) | 0x18) >>> 0; return false; }
  if (ah === 0x0f) { r.eax = ((r.eax & ~0xffff) | 0x5003) >>> 0; return false; } // mode 3
  return false;
}

export function ORACLE_RMINT10(g, st) {
  const m = g.m;
  const v = venv(g);
  const rax = m.u32(st + 0x1c);
  const rbx = m.u32(st + 0x10);
  if ((rax & 0xffff) === 0x4f01) {
    m.set(m.u16(st + 0x22) * 16 + (m.u32(st) & 0xffff), v.vbeModeInfo);
    m.w32(st + 0x1c, 0x4f);
  } else if ((rax & 0xff00) === 0x4f00) {
    m.w32(st + 0x1c, 0x4f);
    if ((rax & 0xffff) === 0x4f03) m.w32(st + 0x10, v.vbeMode ?? 3);
    if ((rax & 0xffff) === 0x4f02) v.vbeMode = rbx & 0x3fff;
  } else {
    g.unsupported(0x37867, `real-mode INT 10h AX=${(rax & 0xffff).toString(16)}`);
  }
}

// DOSBox's real-mode INT 10h as seen in the captures: like the oracle, but the call structure
// keeps EAX = 0400004Fh and flags = 2 after 4F01h/4F02h/4F03h [obs: 0x1e651a..0x1e651f in the
// level_start exit capture]
export function DOSBOX_RMINT10(g, st) {
  ORACLE_RMINT10(g, st);
  const m = g.m;
  if ((m.u32(st + 0x1c) & 0xffff) === 0x4f) {
    m.w32(st + 0x1c, 0x0400004f);
    m.w16(st + 0x20, 2);
  }
}

// [obs] the VBE 4F01h ModeInfoBlock DOSBox returns for the game's mode 0x100 (640x400x8): the
// SVGA library's copy at static 0x1e6773 is identical in the boot capture (call0.out) and the
// level_start exit capture. Environment value (DOSBox's VESA BIOS), not game data. Fields:
// attributes 0x9b, window A 7 / B 0, granularity and size 64 KB, segment 0xa000, window
// function 0AB1:1433, 640 bytes per line, 640x400, 1 plane, 8 bpp, 1 bank, memory model 4
// (packed pixel), 7 image pages, reserved 1, PhysBasePtr 0x04000000 (byte 0x2b); the rest 0.
const VBE_MODE_100 = '9b0007004000400000a000003314b10a80028002900100000108010400070100000000000000000000000004';
export function dosboxVbeModeInfo() {
  const b = new Uint8Array(256);
  for (let i = 0; i < VBE_MODE_100.length / 2; i++) b[i] = parseInt(VBE_MODE_100.slice(i * 2, i * 2 + 2), 16);
  return b;
}

// the reference DOSBox setup (VGA + VBE 2.0); vbeModeInfo and retraceCalibration are per run
export const DOSBOX_VIDEO = {
  int10: DOSBOX_INT10,
  rmInt10: DOSBOX_RMINT10,
  inp: (port) => (port === 0x3cc ? 0x67 : 0), // [obs] miscellaneous output register (colour)
};

function venv(g) {
  if (!g.env.video) g.env.video = {};
  return g.env.video;
}
const int10Env = (g) => venv(g).int10 || ORACLE_INT10;
const selBase = (g, sel) => {
  const t = venv(g).selectors || { 0x168: 0, 0x1c8: 0x9b00 };
  if (!(sel in t)) { g.unsupported(0xa51cc, `selector 0x${sel.toString(16)} base unknown`); return null; }
  return t[sel];
};

// FUN_0009ef70 int386 / FUN_0009eb96 int386x: EAX..EDI from `inp`, the interrupt, then EAX..EDI
// and cflag (dword -CF) to `out`; int386x also stores ES and DS back into the SREGS. CF before
// the interrupt is 0 at every call site (SUB ESP,n).
function int386(g, n, inp, out, sregs = 0) {
  const r = { eax: g.d(inp), ebx: g.d(inp + 4), ecx: g.d(inp + 8), edx: g.d(inp + 12),
    esi: g.d(inp + 16), edi: g.d(inp + 20) };
  const es = sregs ? g.w(sregs) : DS_SEL;
  let cf = false;
  if (n === 0x10) cf = !!int10Env(g)(r);
  else if (n === 0x31 && (r.eax & 0xffff) === 0x300) {
    const base = selBase(g, es);
    if (base === null) return;
    const st = (base + r.edi) >>> 0;
    if ((r.ebx & 0xff) !== 0x10) { g.unsupported(0xaa5c7, `DPMI 0300h INT ${(r.ebx & 0xff).toString(16)}`); return; }
    (venv(g).rmInt10 || ORACLE_RMINT10)(g, st);
  } else {
    g.unsupported(0xaa5c7, `INT ${n.toString(16)} AX=${(r.eax & 0xffff).toString(16)} through int386`);
    return;
  }
  g.setd(out, r.eax); g.setd(out + 4, r.ebx); g.setd(out + 8, r.ecx); g.setd(out + 12, r.edx);
  g.setd(out + 16, r.esi); g.setd(out + 20, r.edi);
  g.setd(out + 24, cf ? 0xffffffff : 0);
  // int386x stores ES and DS back into the SREGS: unchanged by the interrupts used here
}

// FUN_00037873: INT 10h with AX through the REGS (only the low word of EAX is replaced).
// The SVGA model (src/game/svga.js) follows the mode set (4F02h: video memory cleared unless
// BX bit 15) and the display start (4F07h, BL = 0: CX pixel, DX line)
function int10ax(g, ax) {
  const sv = svgaOf(g);
  const bx = g.w(REGS + 4), cx = g.w(REGS + 8), dx = g.w(REGS + 12);
  g.setw(REGS, ax);
  int386(g, 0x10, REGS, REGS);
  if (ax === 0x4f02) { const vm = g.env && g.env.video && g.env.video.vga; if (vm) vm.active = false; } // the VESA mode replaces the VGA one on the screen
  if (!sv) return;
  if (ax === 0x4f02 && !(bx & 0x8000)) sv.vram.fill(0);
  else if (ax === 0x4f07 && (bx & 0xff7f) === 0) sv.start = dx * 640 + cx;
}

// FUN_00037805: INT 31h/0300h, real-mode INT 10h with the call structure at 0x1e64fe
function rmInt10(g) {
  g.setw(REGS, 0x300);
  g.setb(REGS + 4, 0x10);
  g.setb(REGS + 5, 0);
  g.setw(REGS + 8, 0);
  g.setw(SREGS, DS_SEL);
  g.setd(REGS + 0x14, S(RMCALL));
  int386(g, 0x31, REGS, REGS, SREGS);
}

// FUN_000a51cc: copy n bytes from selector:offset to a flat address
function copyFromSel(g, dst, sel, off, n) {
  const base = selBase(g, sel);
  if (base === null) return;
  g.m.copy(dst, (base + off) >>> 0, n);
}

// FUN_00038255: VBE 4F01h for `mode`; true if the mode is supported (attribute bit 0)
function modeInfo(g, mode) {
  g.m.fill(S(RMCALL), 0x32, 0);
  g.setd(0x1e651a, 0x4f01);
  g.setd(0x1e6516, sx16(mode) >>> 0);
  g.setw(0x1e6520, g.w(0x1e6640));
  g.setd(RMCALL, 0);
  rmInt10(g);
  copyFromSel(g, S(MODEINFO), g.w(0x1e64fc), g.d(0x1e64f8), 0x100);
  if ((g.b(MODEINFO) & 1) === 0) return false;
  g.setw(0x1e6658, g.w(0x1e6777));
  g.setd(0x1e64f4, (g.d(0x1e6781) >> 16) >>> 0);
  g.setw(0x1e6650, g.w(0x1e6785));
  g.setw(0x1e664a, g.w(0x1e6787));
  const bpp = g.b(0x1e678c);
  const kind = { 4: 0xa, 8: 0xc, 0xf: 0xd, 0x10: 0xe, 0x18: 0xf }[bpp];
  if (kind !== undefined) g.setb(0x1e6895, kind);
  return true;
}

// FUN_0003808e: allocate the DOS block once
function dosBlock(g) {
  if (g.d(0x131340) !== 0) return;
  g.unsupported(0x380a9, 'allocation of the SVGA library DOS block (done at boot)');
}

// FUN_0003a8cf: VBE present? (4F03h answered)
function vbeCheck(g) {
  let ok = false;
  if (g.b(0x1e640f) !== 0) {
    int10ax(g, 0x4f03);
    if (g.b(REGS) === 0x4f) {
      ok = true;
      strcpy(g.m, S(0x1e6414), S(0x1472f5)); // "VESA"
      g.setb(0x1e6896, 0x1b);
      g.setw(0x131344, 1);
    }
  }
  return ok;
}

// FUN_0003b1c1: video BIOS segment from the font pointers (INT 10h/1130h, BH = 0..6)
function biosSegment(g) {
  g.setd(0x1e648c, 0xc0000);
  const count = [1, 1, 1, 1, 1, 1, 1, 1];
  for (let bh = 0; bh <= 6; bh++) {
    g.setb(0x1e6495, bh);
    int10ax(g, 0x1130);
    const es = g.w(SREGS); // int386 does not return ES: the SREGS word is stale
    if (es >= 0xc000) count[(es - 0xc000) >> 11] = (count[(es - 0xc000) >> 11] + 1) & 0xff;
  }
  for (let i = 6; i >= 0; i--) if (count[i] > 0) g.setd(0x1e648c, 0xc0000 + (i << 15));
}

// FUN_0003b2bc: adapter detection; returns the adapter code [0x1e6896]
export function fn3b2bc(g) {
  const cp = (dst, src) => strcpy(g.m, S(dst), S(src));
  g.setw(0x1e664e, g.w(0x377cf));
  cp(0x1e643c, 0x1473cc); // "no"
  cp(0x1e64b8, 0x147261); // ""
  g.setb(0x1e6896, 0x1f);
  cp(0x1e64e0, 0x1473cc);
  cp(0x1e6414, 0x147261);
  cp(0x1e6890, 0x1473cf); // "none"
  g.setb(0x1e6491, 0x12);
  g.setw(0x1e6494, 0x1010);
  int386(g, 0x10, REGS, REGS);
  if (g.b(0x1e6495) > 1) return g.b(0x1e6896);
  // EGA or better
  cp(0x1e6890, 0x14722f); // "EGA"
  g.setb(0x1e6896, 0);
  g.setw(0x1e664c, ((venv(g).inp ? venv(g).inp(0x3cc) : 0) & 1) ? 0x3d4 : 0x3b4);
  g.setw(0x1e665a, g.b(0x1e6494));
  int10ax(g, 0x1a00);
  if (g.b(REGS) !== 0x1a) return g.b(0x1e6896);
  if (g.b(0x1e6494) < 4 && g.b(0x1e6495) > 3) {
    g.setw(0x1e6646, g.b(0x1e6494));
    g.setb(0x1e6494, g.b(0x1e6495));
    g.setb(0x1e6495, g.b(0x1e6646));
  }
  cp(0x1e6890, 0x1473d4); // "MCGA"
  const t = (g.b(0x1e6494) - 1) & 0xff;
  if (t <= 0xb) {
    const c = ['mono', 'ttl', '', 'ttl', 'mono', 'ttl', 'mono', 'analog', '', 'ttl', 'mono', 'analog'][t];
    if (c === 'ttl') cp(0x1e64b8, 0x1473d9);
    else if (c === 'mono') cp(0x1e64b8, 0x147245);
    else if (c === 'analog') cp(0x1e64b8, 0x147250);
  }
  const bh = g.b(0x1e6495);
  if (bh === 1) cp(0x1e64e0, 0x147245); // "Monochrome", then falls through to "CGA"
  if (bh === 1 || bh === 2) cp(0x1e64e0, 0x14725d);
  biosSegment(g);
  const bl = g.b(0x1e6494);
  if (bl < 0xa || bl > 0xc) {
    cp(0x1e6890, 0x1473e3); // "VGA"
    g.setb(0x1e6896, 1);
    g.setw(0x1e665a, 0x100);
    if (vbeCheck(g)) cp(0x1e643c, 0x1473e7); // "yes"
  }
  return g.b(0x1e6896);
}

// FUN_00037bb1: select video memory bank `bank` (only the VESA case writes memory)
function setBank(g, bank) {
  bank &= 0xffff;
  if (bank === g.w(0x1e6652) && g.w(0x1e6652) !== 0xffff) return;
  g.setw(0x1e6652, bank);
  if (((g.b(0x1e6896) - 2) & 0xff) !== 0x19) return; // chipset register writes: hardware
  g.setw(0x1e6494, 0);
  g.setw(0x1e649c, Math.trunc((sx16(bank) << 6) / (g.d(0x1e6656) >> 16)));
  int10ax(g, 0x4f05);
  g.setw(0x1e6494, 1);
  int10ax(g, 0x4f05);
}

// FUN_00038461: set mode `mode` (adapter [0x1e6896]); returns success
function setMode(g, mode) {
  let ok = true;
  g.setw(0x1e6654, mode);
  if (g.b(0x1e6896) !== 0x1b) {
    g.unsupported(0x38487, `mode set for adapter 0x${g.b(0x1e6896).toString(16)}`);
    return false;
  }
  g.setw(0x1e6494, mode);
  int10ax(g, 0x4f02);
  if (g.w(REGS) === 0x4f) {
    modeInfo(g, sx16(mode));
    g.setb(0x1e6896, 0x1b);
  } else ok = false;
  g.setw(0x1e6652, 0xffff);
  const k = g.b(0x1e6895);
  g.setw(0x1e6656, k === 4 || k === 8 ? 2 : k === 0xa ? 4 : 1);
  const banks = Math.trunc(sx16(g.w(0x1e665a)) / 64);
  for (let i = 1; i <= banks; i++) setBank(g, i - 1); // each bank: 64 KB cleared (video memory)
  return ok;
}

// FUN_00038d53: display start (VESA 4F07h); other adapters: CRTC writes (hardware)
function displayStart(g, ofs) {
  if (g.b(0x1e6896) !== 0x1b) return;
  g.setw(0x1e6494, 0);
  g.setw(0x1e6498, (ofs | 0) % 0x280);
  g.setw(0x1e649c, Math.trunc((ofs | 0) / 0x280));
  int10ax(g, 0x4f07);
}

// FUN_0003c544: SVGA screen geometry, then FUN_0003c469 (clear both pages)
function svgaGeometry(g) {
  g.setd(0x131349, 0);
  g.setd(0x131351, 0x280);
  g.setd(0x131359, 0x28);
  g.setd(0xf4104, 0x280);
  g.setd(0x13134d, 0);
  if (g.b(0x131348) === 1) {
    g.setd(0x131355, 0x190);
    g.setd(0x13135d, 0x19);
    g.setd(0xf4108, 0x190);
  } else {
    g.setd(0x131355, 0x1e0);
    g.setd(0x13135d, 0x1e);
    g.setd(0xf4108, 0x1e0);
  }
  g.setd(0xf40fc, 0);
  g.setd(0xf4100, 0);
  // FUN_0003c469
  g.setd(0x131369, 0);
  g.setd(0x131365, g.b(0x131348) !== 0 ? 4 : 5);
  for (let k = 0; k < 2; k++) {
    // FUN_0003c444: banks [0x131365].. +4 cleared (video memory: REP STOSD of 0x4000 zero
    // dwords per bank, into the SVGA model when there is one)
    let bank = g.d(0x131365);
    const sv = svgaOf(g);
    for (let i = 0; i < 5; i++, bank++) {
      setBank(g, bank);
      if (sv) sv.vram.fill(0, (bank & 0xffff) * 0x10000, (bank & 0xffff) * 0x10000 + 0x10000);
    }
    // FUN_0003c416: swap the page banks, show the other page, wait for the retrace
    const a = g.d(0x131365);
    g.setd(0x131365, g.d(0x131369));
    g.setd(0x131369, a);
    displayStart(g, (a << 16) | 0);
  }
}

// FUN_000824a7: measure the horizontal retrace (calibration for the retrace waits)
export function fn824a7(g) {
  const v = venv(g);
  const cal = v.retraceCalibration === undefined ? 0x1c : v.retraceCalibration;
  if (cal === null) { g.setb(0x1dc9cf, 1); return; }
  g.setw(0xf3d8d, cal);
  g.setb(0x1dc9cf, 0);
}

// destinations of the 58 8-byte records copied by FUN_0008fde2/FUN_0009076c
const RECT_DST = [0x140850, 0x140864, 0x140878, 0x14088c, 0x1408a0, 0x1408b4, 0x140b18, 0x140b2c,
  0x140b40, 0x140b54, 0x140b68, 0x140b7c, 0x140b90, 0x140bbc, 0x140bd0, 0x140be4, 0x140bf8, 0x140c0c,
  0x140c20, 0x140c34, 0x140c48, 0x1409fc, 0x140a10, 0x140a24, 0x140a38, 0x140a4c, 0x140a60, 0x140a74,
  0x140a88, 0x140a9c, 0x140ab0, 0x140ac4, 0x140ad8, 0x140aec, 0x1408f4, 0x140908, 0x14091c, 0x140930,
  0x140994, 0x140944, 0x140958, 0x14096c, 0x140980, 0x1409a8, 0x1409bc, 0x1409d0, 0x140c74, 0x140c88,
  0x140c9c, 0x140f7a, 0x140f8e, 0x1408c8, 0x1408dc, 0x1409e4, 0x140b00, 0x140ba4, 0x140c5c, 0x140cb0];

// FUN_0008fdca: screen rectangles of the current mode (0x1dc5c4 VGA, 0x1dc794 SVGA)
function modeRects(g) {
  const src = g.b(0xff352) === 0 ? 0x1dc5c4 : 0x1dc794;
  RECT_DST.forEach((d, i) => { for (let k = 0; k < 8; k += 2) g.setw(d + k, g.w(src + i * 8 + k)); });
  if (g.b(0xff352) !== 0) {
    const h = g.d(0xf412c);
    for (const a of [0x1408e2, 0x1409ea, 0x140b06, 0x140baa, 0x140c62, 0x140cb6]) g.setw(a, h);
  }
}

const Y_ADDR = [0xd085a, 0xd085e, 0xd086e, 0xd0872, 0xd0882, 0xd0886, 0xd0896, 0xd089a, 0xd08aa,
  0xd08ae, 0xd08be, 0xd08c2, 0xd08fa, 0xd08fe, 0xd0912, 0xd0926, 0xd07fa, 0xd094a, 0xd094e, 0xd0962,
  0xd0976, 0xd08d2, 0xd08d6, 0xd07e6];
const Y_480 = [0x1c6, 0x1de, 0x1c6, 0x1de, 0x1c6, 0x1de, 0x1c6, 0x1de, 0x1c6, 0x1de, 0x1c6, 0x1de,
  0x1de, 0x1e0, 0x1e0, 0x1e0, 0x1c0, 0x1de, 0x1e0, 0x1e0, 0x1e0, 0x1c6, 0x1de, 0x1c0];
const Y_400 = [0x176, 0x18e, 0x176, 0x18e, 0x176, 0x18e, 0x176, 0x18e, 0x176, 0x18e, 0x176, 0x18e,
  0x18e, 0x190, 0x190, 0x190, 0x170, 0x18e, 0x190, 0x190, 0x190, 0x176, 0x18e, 0x170];

// FUN_00082005: SVGA layout (once): rectangles and the y coordinates of the screen-bottom items
export function fn82005(g) {
  if (g.b(0x1d59cf) !== 0) return;
  g.setb(0x1d59cf, 1);
  modeRects(g); // FUN_0008f95b
  const v = g.d(0xf412c) === 0x1e0 ? Y_480 : Y_400;
  Y_ADDR.forEach((a, i) => g.setw(a, v[i]));
}

// FUN_00081f2b: back to the VGA layout
export function fn81f2b(g) {
  if (g.b(0x1d59cf) === 0) return;
  g.setb(0x1d59cf, 0);
  modeRects(g); // FUN_0008f990
  const ax = (g.d(0xf412c) - 0x190) & 0xffff;
  for (const a of Y_ADDR) g.setw(a, g.w(a) - ax);
}

// FUN_00081a30 (CALL [0xf434c] in SVGA mode): set the SVGA mode and its screen state
function svgaInit(g) {
  g.setb(0x1d5f4b, 1);
  if (g.b(0xff352) !== 0) {
    g.setb(0xff352, 2);
    g.setb(0x131348, 0);
    let tbl = 0x13c72c;
    if (g.d(0xf412c) !== 0x1e0) { tbl = 0x13c76a; g.setb(0x131348, 1); }
    const idx = g.d(0xf4128);
    const mode = g.w(tbl + idx * 2);
    g.setw(0x1e6896, idx);
    setMode(g, mode);
    svgaGeometry(g);
    g.setw(0xf4104, g.w(0xf4104) - 0x60);
    g.setw(0xf4108, g.w(0xf4108) - 0x20);
    g.setd(0x131355, g.d(0x131355) - 0x20);
    g.setd(0xf417c, 0);
    g.setd(0xf4180, 0x1d);
    g.setd(0x131351, g.d(0x131351) - 0x60);
    g.setd(0x131359, g.d(0x131359) - 6);
    ext(g, 'fn6ec4c', 0x6ec4c)(g);
    ext(g, 'fn6f339', 0x6f339)(g, 8, 0, (((g.d(0x131355) + 0xf) >>> 1) << 3) >>> 0);
    fn82005(g);
    g.setw(0xf3d99, g.w(0x1e4894)); // FUN_0006e821: PIT divisor (the port writes are hardware)
    g.setd(0x1396cc, 0x68);
    g.setd(0x1396d0, 0x124);
    g.setd(0x1396d4, 0x56);
    g.setd(0x1396d8, 0x224);
  }
  fn824a7(g);
}

// FUN_0008226a (CALL [0xf434c] in VGA mode): mode 13h unchained
function vgaInit(g) {
  g.setb(0x1d5f4b, 1);
  // FUN_00082257: remember the BIOS mode once
  if (g.b(0xfe969) === 0) {
    const r = { eax: 0x0f00, ebx: 0, ecx: 0, edx: 0, esi: 0, edi: 0 };
    int10Env(g)(r);
    g.setb(0xfe969, r.eax & 0xff);
  }
  // FUN_00082737: INT 10h mode 13h, calibrate, clear the palette, unchain: chain-4 off (sequencer
  // 4: AND 0xf7, OR 4), odd/even off (graphics 5 AND 0xef, 6 AND 0xfd), byte addressing (CRTC
  // 0x14 AND 0xbf, 0x17 OR 0x40)
  int10Env(g)({ eax: 0x13, ebx: 0, ecx: 0, edx: 0, esi: 0, edi: 0 });
  const vga = vgaOf(g);
  if (vga) vga.setMode(0x13);
  fn824a7(g);
  ext(g, 'fn82682', 0x82682)(g);
  if (vga) {
    const rmw = (port, i, f) => { vga.out(port, i); vga.out(port + 1, f(vga.in(port + 1))); };
    rmw(0x3c4, 4, (al) => (al & 0xf7) | 4);
    rmw(0x3ce, 5, (al) => al & 0xef);
    rmw(0x3ce, 6, (al) => al & 0xfd);
    rmw(0x3d4, 0x14, (al) => al & 0xbf);
    rmw(0x3d4, 0x17, (al) => al | 0x40);
  }
  g.setw(0xf3d85, 0xa001);
  g.setw(0xf3d89, 0xa402);
  g.setd(0xf4114, 0xa402 << 4);
  // FUN_0006ec25: FUN_0008185e (CALL [0xf436c], fill with colour 3) on both pages
  const saved = g.w(0xf3d89);
  g.setw(0xf3d89, g.w(0xf3d85));
  ext(g, 'fn8185e', 0x8185e)(g);
  g.setw(0xf3d89, saved);
  ext(g, 'fn8185e', 0x8185e)(g);
  if (vga) vga.out(0x3d4, 0x2913, 2); // CRTC offset 0x29: 82 bytes per row
  g.setd(0xf417c, 0);
  g.setd(0xf4180, 0);
  g.setd(0x1396cc, 0x34);
  g.setd(0x1396d0, 0x92);
  g.setd(0x1396d4, 0x2b);
  g.setd(0x1396d8, 0x112);
  fn824a7(g);
}

// callee translated in screen.js (owned by another part of the port)
function ext(g, name, addr) {
  const f = screen[name];
  if (typeof f === 'function') return f;
  return () => g.unsupported(addr, `${name} not available from screen.js`);
}

// FUN_00081890: choose and probe the SVGA mode ([0xf4128] index, [0xf412c] height)
export function svgaProbe(g) {
  if (g.b(0xff352) === 0) return;
  const has = (tbl) => g.w(tbl + g.d(0xf4128) * 2) !== 0;
  let h;
  let tbl;
  if (g.d(0xf412c) === 0x1e0) {
    if (has(0x13c72c)) h = 0x1e0;
    else if (has(0x13c76a)) h = 0x190;
  } else if (has(0x13c76a)) h = 0x190;
  else if (has(0x13c72c)) h = 0x1e0;
  if (h === undefined) g.setd(0xf4128, 0x1b);
  else {
    const pushed = g.d(0xf412c);
    g.setd(0xf412c, h);
    g.setb(0x1e63f4 + g.d(0xf4128), 1);
    g.setw(0x1e665a, 0x400);
    g.setw(0x1e664c, 0x3d4);
    const al = fn3b2bc(g);
    if (g.b(0xf4128) !== al) {
      g.setb(0x1e63f4 + g.d(0xf4128), 0);
      g.setd(0xf412c, pushed);
      g.setd(0xf4128, 0x1b);
    }
  }
  g.setb(0x1e63f4 + g.d(0xf4128), 1);
  g.setw(0x1e665a, 0x400);
  g.setw(0x1e664c, 0x3d4);
  if (g.d(0xf4128) !== 0x1b) return;
  dosBlock(g);
  g.setw(0x1e6896, 0x1b);
  const fail = () => g.unsupported(0x81a19, 'no usable VESA mode (fatal message, back to VGA)');
  if (!vbeCheck(g)) return fail();
  if (g.d(0xf412c) !== 0x1e0) tbl = [0x13c76a, 0x1e0, 0x13c72c];
  else tbl = [0x13c72c, 0x190, 0x13c76a];
  if (modeInfo(g, g.w(tbl[0] + 0x36))) return;
  g.setd(0xf412c, tbl[1]);
  if (modeInfo(g, g.w(tbl[2] + 0x36))) return;
  fail();
}

// FUN_0001ac15: install the video function table at `esi` (40 dwords) and call its init entry
function installTable(g, esi) {
  g.m.copy(S(0xf42ec), S(esi), (0xf442c - 0xf438c) & ~3);
  screen.callPtr(g, 0xf434c);
}

// FUN_0001abf0: switch to SVGA (if selected)
export function fn1abf0(g) {
  if (g.b(0xff352) === 0) return;
  svgaProbe(g);
  installTable(g, 0xf442c);
  convertAllSprites(g); // FUN_00081b25
  g.setb(0x1c51b9, 0);
}

// FUN_0003c638 (CALL [0xf4388] in VGA mode): re-interleave a converted sprite into planes
function vgaConvert(g, esi) {
  const m = g.m;
  const i = g.w(0xf3e53);
  if (g.b(0x1dccf0 + i) !== 1) return;
  g.setb(0x1dccf0 + i, 0);
  const w = m.u8(esi);
  const h = m.u8(esi + 1);
  const n = (Math.imul(w, h << 3) >>> 0) >>> 2;
  esi = ((esi + 2 + w + 3) & ~3) >>> 0;
  const tmp = S(0x1e6898);
  let edi = tmp;
  for (let p = 0; p < 4; p++) for (let k = 0, s = esi + p; k < n; k++, s += 4) m.w8(edi++, m.u8(s));
  m.copy(esi, tmp, n * 4);
}

// FUN_00081bba: run the VGA converter over every loaded sprite
function vgaConvertAll(g) {
  if (g.b(0x11576b) === 0 && g.sb(0x10d360) > 0) return;
  g.setb(0x10d566, 1);
  const n = g.w(0x19cd66);
  if (n === 0) return;
  for (let i = 0; i < n; i++) {
    const p = g.d(0x19cd68 + i * 4);
    if (p === 0xffffffff) continue;
    g.setw(0xf3e53, i);
    screen.callPtr(g, 0xf4388, p);
  }
  g.setb(0xff354, 0);
}

// FUN_0001abd9: switch to VGA
export function fn1abd9(g) {
  installTable(g, 0xf438c);
  vgaConvertAll(g);
  g.setb(0x1c51b9, 1);
}

// targets of CALL [video table] translated here (static address -> function)
export const VIDEO_TARGETS = {
  0x81a30: svgaInit,
  0x8226a: vgaInit,
  0x3c638: vgaConvert,
};
