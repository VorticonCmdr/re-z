// Boot path of ZED.EXE up to the game's main (static 0x137b8):
//   LE entry 0x9ebb0 -> Watcom cstart 0x9ec28 (DOS/4GW branch) -> init routines (XI table
//   0x149344) -> __CMain 0xaa9a0 -> C main FUN_0001001f -> CALL 0x137b8 at 0x10874.
//
// What is reproduced: every byte of game memory the game code references (directly or through
// the run-time calls it makes on its own buffers): the command line copy, language, home
// directory, video mode, VBE detection buffers, the setjmp buffer of the crash handler, the
// option flags of C main, and the startup time the run-time keeps for clock().
// What is environment (src/game/dos4gw.js, docs/evidence/boot.md): DOS/4GW, DOS and BIOS
// answers, the UniVBE driver loader (UVBELib, linked SciTech library code 0x9d210..0x9dd44 with
// its PM and text-console helpers 0xa6e00..0xa8c80) and the internals of the Watcom C run-time
// (FILE table, heap, signal table, argv copy). None of those is referenced by game code; the
// boot comparison excludes them by class with exact counts (tests/unit/boot-exclusions.js).
import { S } from './memory.js';
import { cstr, writeStr } from './crt.js';
import { dos } from './dos.js';
import { chdirDrive, watcomMode } from './files.js';
import { DOS4GW_REFERENCE, dpmiBlock } from './dos4gw.js';

// live address of an obj1 code location (return addresses, handler addresses)
const CODE = (a) => S(a);

// Boot environment profile for dos.js: only the standard handles are open at the hand-over.
export const BOOT_DOS = (env = DOS4GW_REFERENCE) => ({
  busyHandles: [0, 1, 2, 3, 4],
  dpmiBlock: (size) => dpmiBlock(size).addr,
  dpmiAllocator: dpmiBlock,
  dpmiHandle: { si: 1, di: 0x9899 },
  // [obs] after DPMI 0502h the first 8 bytes of the freed block at 0x855000
  dpmiFreeHeader: { 0x855000: [0, 0, 0, 0, 0, 0xab, 0x07, 0] },
  cwd: { ...env.cwd },
  drive: env.drive,
});

function bootEnv(g) {
  return g.env.boot || DOS4GW_REFERENCE;
}

// --- Watcom run-time calls on game buffers (game-visible behaviour only) -------------------

// FUN_0009cf1d getcmd(buf, size): the PSP command tail (length byte at PSP:80h), NUL terminated
function getcmd(g, buf, size) {
  const tail = bootEnv(g).cmdTail;
  let n = tail.length;
  if (size < 2) { g.m.w8(buf, 0); return 0; }
  if (n >= size) n = size - 1;
  for (let i = 0; i < n; i++) g.m.w8(buf + i, tail.charCodeAt(i) & 0xff);
  g.m.w8(buf + n, 0);
  return n;
}

// FUN_0009e3e4 getcwd(buf, size) with a caller buffer: "X:\" + INT 21h/47h of the current drive
function getcwd(g, buf) {
  const d = dos(g);
  const drive = String.fromCharCode(65 + d.getDrive());
  writeStr(g.m, buf, drive + ':\\' + d.cwd[drive].replace(/^\\/, ''));
  return buf;
}

// FUN_0009d008 strupr
function strupr(g, a) {
  for (let p = a; ; p++) {
    const c = g.m.u8(p);
    if (!c) break;
    if (((c - 0x61) & 0xff) <= 0x19) g.m.w8(p, (c - 0x61 + 0x41) & 0xff);
  }
}

// FUN_0009d02d strstr: true when `needle` occurs in the string at `hay`
function strstr(g, hay, needle) {
  return cstr(g.m, hay, 4096).includes(needle);
}

// FUN_0009cfa7 getenv: the environment copy of the run-time (FUN_000b623c) holds the strings of
// the DOS environment block; returns null when the variable is absent (the game only tests 0)
function getenv(g, name) {
  for (const s of bootEnv(g).envStrings) {
    if (s.length > name.length && s[name.length] === '=' && s.slice(0, name.length).toUpperCase() === name) return s;
  }
  return null;
}

// --- game code ---------------------------------------------------------------------------

// FUN_0001ae4f: search the upper-cased command line (0xfc bytes at 0x1a4608) for the string at
// ESI. The original restarts the comparison at the next character after a partial match
// without re-testing that character against the first one; reproduced. true = found (STC).
function findOption(g, s) {
  const m = g.m;
  let edi = S(0x1a4608);
  let ecx = 0xfc;
  let ebx = s;
  for (;;) {
    ecx--;
    if (ecx < 0) return false;
    const al = m.u8(ebx);
    const hit = m.u8(edi) === al;
    edi++;
    if (hit) {
      ebx++;
      if (m.u8(ebx) === 0) return true;
    } else if (ebx !== s) {
      ebx = s;
    }
  }
}

// FUN_0001ad91: language from the command line (/ENG /FRE /GER /SPA /ITA; default 1)
function selectLanguage(g) {
  g.setb(0x10d44b, 1);
  g.setb(0x1c5187, 1);
  for (let p = S(0x1a4608), i = 0; i < 0xfc; i++, p++) {
    const c = g.m.u8(p);
    if (c >= 0x61 && c <= 0x7a) g.m.w8(p, (c - 0x61 + 0x41) & 0xff);
  }
  const opts = [0x107b65, 0x107b6a, 0x107b6f, 0x107b74, 0x107b79];
  for (let i = 0; i < opts.length; i++) {
    if (findOption(g, S(opts[i]))) {
      g.setb(0x1c5187, i + 1);
      g.setb(0x10d44b, i + 1);
      return;
    }
  }
}

// FUN_0001248a: Windows check through INT 2Fh/1600h, else the DOS version: 0x14 for an OS/2
// box, 0x200 for Windows 3.x, (major << 16) | minor of Windows 95, 0 otherwise
function windowsVersion(g) {
  const al = (g.env.int2f1600 ?? 0) & 0xff; // [obs] DOSBox: no Windows, AL stays 0
  if (al === 0 || al === 0x80) {
    const major = bootEnv(g).dosVersion[0];
    return major >= 0x14 ? 0x14 : 0;
  }
  if (al === 1 || al === 0xff) return 0x200;
  return ((al << 16) | ((g.env.int2f1600 >>> 8) & 0xff)) >>> 0;
}

// FUN_00082257: the BIOS video mode at startup (INT 10h/0Fh) into [0xfe969], once
function saveVideoMode(g) {
  if (g.b(0xfe969) === 0) g.setb(0xfe969, bootEnv(g).biosVideoMode);
}

// int386x(0x31, REGS, REGS, SREGS) of the SVGA library (FUN_0009eb96 -> FUN_000aa5c2): the
// output registers, cflag and the segment registers after the call are stored back
const REGS = 0x1e6490;
const SREGS = 0x1e64ac;
const RMCALL = 0x1e64fe;
const DS_SEL = 0x168;

function int386x(g, answer) {
  const r = {
    eax: g.d(REGS), ebx: g.d(REGS + 4), ecx: g.d(REGS + 8), edx: g.d(REGS + 0xc),
    esi: g.d(REGS + 0x10), edi: g.d(REGS + 0x14), es: g.w(SREGS), ds: g.w(SREGS + 6),
  };
  const cf = answer(r);
  g.setd(REGS, r.eax); g.setd(REGS + 4, r.ebx); g.setd(REGS + 8, r.ecx); g.setd(REGS + 0xc, r.edx);
  g.setd(REGS + 0x10, r.esi); g.setd(REGS + 0x14, r.edi); g.setd(REGS + 0x18, cf ? 0xffffffff : 0);
  g.setw(SREGS + 6, r.ds);
  g.setw(SREGS, r.es);
}

// FUN_0003808e: DOS buffer of the SVGA library (INT 31h/0100h, 0x100 paragraphs), locked
function allocVbeBuffer(g) {
  if (g.d(0x131340) !== 0) return;
  for (let i = 0; i < 0xc; i++) g.setb(SREGS + i, 0); // memset(SREGS, 0, 12)
  g.setw(REGS, 0x100);
  g.setw(REGS + 4, 0x100);
  const blk = bootEnv(g).dosBlocks[0];
  int386x(g, (r) => {
    if ((r.ebx & 0xffff) !== blk.paras) g.unsupported(0x380e0, `DOS block of ${r.ebx & 0xffff} paragraphs`);
    r.eax = ((r.eax & 0xffff0000) | blk.seg) >>> 0;
    r.edx = ((r.edx & 0xffff0000) | blk.sel) >>> 0;
    return false;
  });
  g.setw(0x1e6640, g.w(REGS));
  g.setw(0x1e6644, g.w(REGS + 0xc));
  g.setw(0x1e64fc, g.w(0x1e6644));
  g.setd(0x1e64f8, 0);
  // FUN_00023dec: DPMI 0600h lock of [seg << 4, +0xfff] (no memory effect)
  g.setd(0x131340, 1);
}

// FUN_00037805: INT 31h/0300h, real-mode INT 10h with the call structure at 0x1e64fe
function rmInt10(g) {
  g.setw(REGS, 0x300);
  g.setb(REGS + 4, 0x10);
  g.setb(REGS + 5, 0);
  g.setw(REGS + 8, 0);
  g.setw(SREGS, DS_SEL);
  g.setd(REGS + 0x14, S(RMCALL));
  int386x(g, (r) => {
    const st = r.edi;
    const m = g.m;
    const ax = m.u32(st + 0x1c) & 0xffff;
    if (ax !== 0x4f00) g.unsupported(0x37867, `real-mode INT 10h AX=${ax.toString(16)} before main`);
    // [obs] DOSBox's VbeInfoBlock at ES:DI; AX = 004Fh; FLAGS = 0002h in the call structure
    const dst = m.u16(st + 0x22) * 16 + (m.u32(st) & 0xffff);
    m.fill(dst, 256, 0);
    m.set(dst, bootEnv(g).vbeInfo);
    m.w16(st + 0x1c, 0x004f);
    m.w16(st + 0x20, 0x0002);
    r.es = DS_SEL; // ES was loaded from SREGS.es; DS (SREGS.ds) is unchanged
    return false;
  });
}

// FUN_000381cb: VBE controller information, returns the VBE version
function vbeVersion(g) {
  allocVbeBuffer(g);
  for (let i = 0; i < 0x32; i++) g.setb(RMCALL + i, 0);
  g.setd(0x1e651a, 0x4f00);
  g.setw(0x1e6520, g.w(0x1e6640));
  g.setd(RMCALL, 0);
  rmInt10(g);
  // FUN_000a51cc movedata(sel [0x1e64fc]:[0x1e64f8] -> DS:0x1e6530, 0x100)
  const src = (g.w(0x1e6640) << 4) + g.d(0x1e64f8); // selector 0x1c8 has base seg << 4
  g.m.copy(S(0x1e6530), src, 0x100);
  return g.sw(0x1e6534);
}

// The registers FUN_00011795 hands to setjmp (FUN_0009e63c) at 0x117a8, each determined by the
// code path before it (they are only read back by longjmp from the crash handler 0x117c1):
function setjmpCrashHandler(g) {
  const b = S(0x1deb1c);
  const m = g.m;
  m.w32(b + 0x00, S(0x107b79) & 0xffffff00 | 0x0d); // EBX: ESI of 0x1ad91's last option, BL = 0x0d (MOV BL,0xd at 0x65234)
  m.w32(b + 0x04, 0xffff0000 | 0x160); // ECX: CX = CS (0x65225), high word from the REPNE count of 0x1ae4f (-1)
  m.w32(b + 0x08, CODE(0x64866)); // EDX: the last exception handler set by FUN_000651ee
  m.w32(b + 0x0c, S(0x107b79)); // ESI: '/ITA' (FUN_0001ad91)
  m.w32(b + 0x10, S(0x1a4608) + 0xfc); // EDI: end of the upper-case loop of FUN_0001ad91
  m.w32(b + 0x14, 0x4015b0); // EBP: frame of FUN_00011795 (main entry ESP 0x4015cc - 0x1c)
  m.w32(b + 0x18, CODE(0x117ad)); // return address
  m.w32(b + 0x1c, 0x4015ac); // ESP after the return address is popped
  m.w16(b + 0x20, DS_SEL); // ES
  m.w16(b + 0x22, DS_SEL); // DS
  m.w16(b + 0x24, 0x160); // CS
  m.w16(b + 0x26, 0); // FS
  m.w16(b + 0x28, 0x20); // GS (DOS/4GW, [obs] GS = 0x20 at main entry)
  m.w16(b + 0x2a, DS_SEL); // SS
}

// Watcom run-time start-up up to the CALL of C main: the only game-visible effect is the
// startup time FUN_000aa0bf stores for clock() (environment value). Everything else (stack and
// heap set-up, argv, the FILE table, signal handlers, the 8087 check) is run-time internal.
export function crtStartup(g) {
  g.setd(0x1fe14c, bootEnv(g).startTime);
}

// FUN_0001001f up to the CALL 0x137b8 at 0x10874.
export function cMain(g) {
  const m = g.m;
  getcmd(g, S(0x1a4608), 0x7fffffff);
  selectLanguage(g);
  g.setd(0x1deb68, 0);
  g.setd(0x1deb54, windowsVersion(g));
  if (g.d(0x1deb54) === 0x200) g.unsupported(0x1005c, 'Windows 3.x: message and exit');
  g.setd(0x1deb54, g.d(0x1deb54) >>> 16);
  if (g.d(0x1deb54) >= 4) g.setd(0x1deb68, 1);
  if (g.d(0x1deb68) === 1) g.unsupported(0x12462, 'Windows 95 time slice call (INT 2Fh/1680h)');
  g.setd(0x1deb58, getenv(g, 'NAME') === null ? 0 : g.unsupported(0x10095, 'getenv("NAME") present'));
  // FUN_000651ee: signal handlers (run-time), exception handlers 6/0/0Eh/0Dh (INT 31h/0203h,
  // [0x6593e] = 0), the stack pointer for the handlers in the code object (0x65930/0x65934),
  // then the setjmp of FUN_00011795; FUN_00065254 returns to C main.
  if (g.b(0x6593e) !== 0) g.unsupported(0x651fa, 'exception handlers already installed');
  setjmpCrashHandler(g);
  // FUN_000651ee's data for the fatal error handlers (src/game/crash.js) [obs: DOSBox dump tick0.mem]: the SS and ESP they switch to (0x65934 = 0x168, 0x65930 = the main entry ESP), the
  // code object's copy of DS (0x6564c) and the EIP word FUN_00065254 stores when it returns to the C main (0x6592c = the last handler set, 0x64866)
  g.setd(0x65930, bootEnv(g).mainEsp);
  g.setw(0x65934, DS_SEL);
  g.setw(0x6564c, DS_SEL);
  g.setd(0x6592c, CODE(0x64866));
  // FUN_0001171a: home directory
  g.setd(0x1deb5c, 0);
  getcwd(g, S(0x1dea9c));
  const home = cstr(m, S(0x1dea9c));
  if (home.endsWith('\\')) g.unsupported(0x11754, 'home directory with a trailing backslash');
  // FUN_000113e0
  if (chdirDrive(g, S(0x1dea9c)) !== 0) g.unsupported(0x11660, 'cannot enter the home directory');
  // FUN_0008224b: save the BIOS mode, set text mode 2 (INT 10h; no memory effect)
  saveVideoMode(g);
  g.setd(0x1deb64, 0);
  g.setd(0x1deb88, g.d(0x1deb64));
  g.setd(0x1deb50, vbeVersion(g));
  if ((g.d(0x1deb50) | 0) >= 0x102) g.setd(0x1deb64, 1);
  const cmd = S(0x1a4608);
  if (m.u8(cmd) === 0) { g.unsupported(0x1026e, 'no command line: usage text and exit'); return; }
  strupr(g, cmd);
  if (strstr(g, cmd, '/RAM')) g.unsupported(0x1011f, '/RAM option');
  g.setd(0x1deb80, 0);
  if (strstr(g, cmd, '/COM4')) g.setw(0xf3dab, 0x2e8);
  if (strstr(g, cmd, '/NOUV')) g.setd(0x1deb64, 1);
  g.setd(0x1deb84, 0);
  if (strstr(g, cmd, '/PRSYNC')) g.setd(0x1deb84, 1);
  if (strstr(g, cmd, '/YESUV')) g.setd(0x1deb64, 0);
  if (strstr(g, cmd, '/VER')) g.unsupported(0x10232, '/VER: version text and exit');
  if (!strstr(g, cmd, '/CD')) { g.unsupported(0x10260, 'no /CD option: usage text and exit'); return; }
  if (g.d(0x1deb64) === 0) {
    // FUN_0009d630 (UVBELib: load UNIVBE.DRV from the home directory, install it as the
    // real-mode INT 10h handler): environment. Result 0 = installed [obs: message on stdout].
    const env = g.env.univbe;
    g.setd(0x1deb64, env && env.install ? env.install(g) : 0);
    // its fopen/fclose of UNIVBE.DRV (DOS handle 5) leave the run-time's mode entry 0x4000
    const h = dos(g).open('C:\\Z\\UNIVBE.DRV');
    if (h !== 5) g.unsupported(0x9d796, `UNIVBE.DRV on DOS handle ${h}`);
    dos(g).close(h);
    watcomMode(g, h, 0x4000);
  }
  // the result message (printf -> stdout, environment): language 1, result 0 is the string at
  // 0x14523f ("UVBELib successfully installed the driver\n"); other results/languages select
  // other strings of the tables at 0x102a8.. (not needed for the game state)
  const r = g.d(0x1deb64);
  // printf's first write to stdout marks its mode entry: TTY (0x2000) | accessed (0x4000)
  g.m.w32(g.d(0x143f4c) + 4, (g.m.u32(g.d(0x143f4c) + 4) | 0x6000) >>> 0);
  if (g.env.console) g.env.console.write(r === 0 && g.b(0x10d44b) === 1 ? cstr(m, S(0x14523f)) : `UVBELib result ${r}\n`);
}

// LE entry -> game main entry (0x137b8). Starts from buildMemory's image plus the environment's
// initial memory (writeFreeMemory); g.env.boot (default DOS4GW_REFERENCE) supplies the answers.
export function bootToMain(g) {
  if (!g.env.dos && !g.env.dosState) g.env.dos = BOOT_DOS(bootEnv(g));
  crtStartup(g);
  cMain(g);
}
