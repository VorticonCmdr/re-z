#!/usr/bin/env python3
"""Development oracle (not part of the port, never used by the tests).

Runs a captured routine of ZED.EXE under Unicorn from the DOSBox capture's entry state and
compares the result with the capture's exit state. It answers "which original code ran and
which function wrote which byte" while the JavaScript translation is being written.

Setup (once, outside the repository):
  python3 -m venv VENV && VENV/bin/pip install unicorn capstone numpy
  node tools/oracle/build_image.mjs OUT/image.bin      # relocated ZED.EXE at live bases
Run:
  Z_DATA_ROOT=... VENV/bin/python tools/oracle/emu_call.py level_load 56018 --tick 857142 \
      --image OUT/image.bin --out OUT/level_load [--attr] [--snap 43bea]

Environment model (each value is an observation, see docs/evidence/level-init.md):
  DOS: C: = game/Z, D: = local/cd (extracted CD); handle 5 = SPRITES.RSC (opened at boot),
       handle 6 busy (DOSBox returned 7 for the next open); INT 21h/36h on D: reports 0 free
       clusters (CD-ROM).
  DPMI 0501h: <= 0x4000 bytes -> 0x1a0000, larger -> 0x855000, handle SI:DI = 0001:9899.
  VGA 0x3da: 1000 polls per frame, frame = one 70 Hz tick (the game's ISR at 0x6e84c runs
       then); additionally one tick per --tick instructions.
  VBE 4F01h: the ModeInfoBlock DOSBox returned, read at run time from the level_start exit
       capture (static 0x1e6773); never stored in the repository.
  Miles AIL API entry points: not emulated, return 0 (handle allocators a fake handle,
       AIL_MDI_driver_type 2 = OPL3 for SBPRO2.MDI).
  Watcom stdio (fopen/fgets/fread/fseek/ftell/fclose): emulated at the library boundary,
       because the runtime's stream list lives in the DPMI block 0x19f000 that no capture
       covers.
"""
import sys, os, json, struct, collections, argparse

import numpy as np
from unicorn import *
from unicorn.x86_const import *

DR = os.environ.get('Z_DATA_ROOT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
SCR = os.getcwd()
ap = argparse.ArgumentParser()
ap.add_argument('cap'); ap.add_argument('stop')
ap.add_argument('--image', default=os.path.join(SCR, 'image.bin'))
ap.add_argument('--inmem', default=None, help='raw capture-range memory to use instead of call0.in.bin')
ap.add_argument('--out', default=None)
ap.add_argument('--tick', type=int, default=0, help='instructions per 70 Hz tick (0 = no ISR)')
ap.add_argument('--maxins', type=int, default=2_000_000_000)
ap.add_argument('--trace', action='store_true')
ap.add_argument('--blocks', action='store_true')
ap.add_argument('--no-ail-stub', action='store_true')
ap.add_argument('--steptrace', default='', help='STATIC_START:STATIC_LO-STATIC_HI:N trace N instructions in range after START executes')
ap.add_argument('--watch', default='', help='comma-separated static addresses to log when executed')
ap.add_argument('--stub', default='', help='extra comma-separated static addresses to stub with RET')
ap.add_argument('--attr', action='store_true', help='per-byte last-writer attribution')
ap.add_argument('--snap', default='', help='comma-separated static function addresses: dump entry/exit snapshots of each invocation')
ap.add_argument('--snap-max', type=int, default=64)
ap.add_argument('--full', action='store_true', help='also write OUT.full.bin: live 0x21f000..0x860000 at the stop (with the code '
                'object and its runtime-patched displacements, the start state of emu_m2.py --lo 21f000 --ingame)')
ap.add_argument('--poke', default='', help='static=value byte pokes into the start state (e.g. f3d63=5: another level)')
args = ap.parse_args()

D1, D3 = 0x20F000, 0x1FE000
def live(a): return a + (D3 if a >= 0xd0000 else D1)
def stat(a):
    if 0x21f000 <= a < 0x2ce000: return a - D1
    if 0x2ce000 <= a < 0x402000: return a - D3
    return a

capdir = os.path.join(DR, 'local/captures/calls', args.cap)
meta = json.load(open(os.path.join(capdir, 'call0.json')))
lo = int(meta['range'][0], 16); hi = int(meta['range'][1], 16)
img = bytearray(open(args.image, 'rb').read())
inp = open(args.inmem, 'rb').read() if args.inmem else open(os.path.join(capdir, 'call0.in.bin'), 'rb').read()
img[lo:lo + len(inp)] = inp
img[0x463:0x465] = b'\xd4\x03'  # BIOS data area: CRTC port
for pk in args.poke.split(','):
    if pk: a, v = pk.split('='); img[live(int(a, 16))] = int(v, 16)

STUBS = [int(x, 16) for x in args.stub.split(',') if x]  # debugging aid: RET at these entries
for a in STUBS:
    img[live(a)] = 0xc3
MEMSZ = 0x900000
mu = Uc(UC_ARCH_X86, UC_MODE_32)
mu.mem_map(0, MEMSZ)
mu.mem_write(0, bytes(img[:MEMSZ]))
GDT = 0x8f0000
def desc(base, limit, access, flags):
    d = limit & 0xffff | (base & 0xffffff) << 16 | access << 40 | ((limit >> 16) & 0xf) << 48 | flags << 52 | (base >> 24) << 56
    return struct.pack('<Q', d)
g = b''
for i in range(64):
    if i == 0: g += b'\0' * 8
    elif i == 0x160 >> 3: g += desc(0, 0xfffff, 0x9a, 0xc)
    elif i == 0x1c8 >> 3: g += desc(0x9b00, 0xffff, 0x92, 0x4)  # DOS block (seg 0x9b0) of the SVGA library, allocated at boot
    else: g += desc(0, 0xfffff, 0x92, 0xc)
mu.mem_write(GDT, g)
mu.reg_write(UC_X86_REG_GDTR, (0, GDT, len(g) - 1, 0))
r = meta['regs_in']['registers']
for n, c in [('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX),
             ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP)]:
    mu.reg_write(c, r[n])
mu.reg_write(UC_X86_REG_CS, 0x160)
for c in (UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS):
    mu.reg_write(c, 0x168)
mu.reg_write(UC_X86_REG_GS, 0x20)
mu.reg_write(UC_X86_REG_FS, 0x168)
mu.reg_write(UC_X86_REG_EFLAGS, r['flags'])
start = r['eip']
stop = live(int(args.stop, 16))

log = []
def L(*a):
    s = ' '.join(str(x) for x in a)
    log.append(s)
    print(s, flush=True)

# ---------------- DOS file system ----------------
HD = os.path.join(DR, 'game/Z')
CD = os.path.join(DR, 'local/cd')
cwd = {'C': '\\Z', 'D': '\\'}
drive = ['C']
handles = {6: [b'', 0, 'unknown handle open since boot (DOSBox returned 7 for the next open)'], 5: [open(os.path.join(HD, 'SPRITES.RSC'), 'rb').read(), 0, 'sprites.rsc(boot)']}
def newhandle():
    h = 5
    while h in handles: h += 1
    return h
def host_path(name):
    n = name.replace('/', '\\')
    if len(n) > 1 and n[1] == ':':
        d = n[0].upper(); n = n[2:]
    else:
        d = drive[0]
    if not n.startswith('\\'):
        n = cwd[d].rstrip('\\') + '\\' + n
    root = HD if d == 'C' else CD
    parts = [p for p in n.split('\\') if p]
    if d == 'C' and parts and parts[0].upper() == 'Z': parts = parts[1:]
    p = root
    for part in parts:
        if not os.path.isdir(p): return None
        m = [e for e in os.listdir(p) if e.upper() == part.upper()]
        if not m: return os.path.join(p, part)
        p = os.path.join(p, m[0])
    return p

def cstr(a, n=128):
    b = mu.mem_read(a, n)
    return bytes(b[:b.index(0)]).decode('latin1') if 0 in b else bytes(b).decode('latin1')

dpmi_next = {}
# DOSBox's VBE ModeInfoBlock for the mode the game sets: taken from the level_start exit
# capture, where the SVGA library keeps its copy at static 0x1e6773 (presentation only)
_lso = open(os.path.join(DR, 'local/captures/calls/level_start/call0.out.bin'), 'rb').read()
VBE_MODEINFO = _lso[0x1e6773 + D3 - 0x2ce000:][:256]
VBE_MODE = [3]
dpmi_log = []
opens = []
ticks = [0]
def setcf(on):
    f = mu.reg_read(UC_X86_REG_EFLAGS)
    mu.reg_write(UC_X86_REG_EFLAGS, (f | 1) if on else (f & ~1))

def int21():
    eax = mu.reg_read(UC_X86_REG_EAX); ah = (eax >> 8) & 0xff; al = eax & 0xff
    edx = mu.reg_read(UC_X86_REG_EDX); ebx = mu.reg_read(UC_X86_REG_EBX); ecx = mu.reg_read(UC_X86_REG_ECX)
    if args.trace: L('int21 ah=%02x al=%02x ebx=%x ecx=%x edx=%x at %x' % (ah, al, ebx, ecx, edx, stat(caller())))
    if ah == 0x3d or ah == 0x6c:
        if ah == 0x6c:
            name = cstr(mu.reg_read(UC_X86_REG_ESI)); mode = ebx & 0xff
        else:
            name = cstr(edx); mode = al
        hp = host_path(name)
        ok = hp is not None and os.path.isfile(hp)
        opens.append((name, ok, hex(stat(caller()))))
        L('open', name, '->', hp if ok else 'FAIL', 'mode', mode, 'at', hex(stat(caller())), 'stack', stackstr())
        if not ok:
            mu.reg_write(UC_X86_REG_EAX, (eax & ~0xffff) | 2); setcf(True); return
        h = newhandle()
        handles[h] = [open(hp, 'rb').read(), 0, name]
        mu.reg_write(UC_X86_REG_EAX, (eax & ~0xffff) | h)
        if ah == 0x6c: mu.reg_write(UC_X86_REG_ECX, (ecx & ~0xffff) | 1)
        setcf(False); return
    if ah == 0x3e:
        handles.pop(ebx & 0xffff, None); setcf(False); return
    if ah == 0x3f:
        h = handles.get(ebx & 0xffff)
        if h is None: raise Exception('read on unknown handle %d at %x' % (ebx & 0xffff, stat(caller())))
        data = h[0][h[1]:h[1] + ecx]; h[1] += len(data)
        mu.mem_write(edx, data)
        mark(edx, len(data))
        mu.reg_write(UC_X86_REG_EAX, len(data)); setcf(False); return
    if ah == 0x42:
        h = handles.get(ebx & 0xffff)
        if h is None: raise Exception('lseek on unknown handle %d at %x' % (ebx & 0xffff, stat(caller())))
        off = ((ecx & 0xffff) << 16) | (edx & 0xffff)
        if off & 0x80000000: off -= 1 << 32
        base = [0, h[1], len(h[0])][al]
        h[1] = base + off
        mu.reg_write(UC_X86_REG_EAX, (eax & ~0xffff) | (h[1] & 0xffff))
        mu.reg_write(UC_X86_REG_EDX, (edx & ~0xffff) | ((h[1] >> 16) & 0xffff)); setcf(False); return
    if ah == 0x3b:
        name = cstr(edx)
        L('chdir', name, 'at', hex(stat(caller())))
        n = name
        d = drive[0]
        if len(n) > 1 and n[1] == ':': d = n[0].upper(); n = n[2:]
        new = n if n.startswith('\\') else cwd[d].rstrip('\\') + '\\' + n
        hp = host_path(d + ':' + new)
        if hp is None or not os.path.isdir(hp):
            L('  chdir fails'); mu.reg_write(UC_X86_REG_EAX, (eax & ~0xffff) | 3); setcf(True); return
        cwd[d] = new
        setcf(False); return
    if ah == 0x0e:
        drive[0] = chr(ord('A') + (edx & 0xff)); L('setdrive', drive[0]); mu.reg_write(UC_X86_REG_EAX, (eax & ~0xff) | 26); return
    if ah == 0x19:
        mu.reg_write(UC_X86_REG_EAX, (eax & ~0xff) | (ord(drive[0]) - 65)); return
    if ah == 0x44:  # ioctl
        mu.reg_write(UC_X86_REG_EDX, (edx & ~0xffff) | 0x80 if (ebx & 0xffff) < 5 else 0); setcf(False); return
    if ah == 0x40:
        data = bytes(mu.mem_read(edx, ecx)); L('WRITE h=%d' % (ebx & 0xffff), data[:200], 'at', hex(stat(caller())))
        mu.reg_write(UC_X86_REG_EAX, ecx); setcf(False); return
    if ah == 0x36:
        L('getfree drive', edx & 0xff, 'stack', stackstr(100))
        if (edx & 0xff) == 4:  # D: = CD-ROM: no free clusters (DOSBox/MSCDEX)
            mu.reg_write(UC_X86_REG_EAX, 1); mu.reg_write(UC_X86_REG_EBX, 0); mu.reg_write(UC_X86_REG_ECX, 2048); mu.reg_write(UC_X86_REG_EDX, 0xc6a0); return
        mu.reg_write(UC_X86_REG_EAX, 127); mu.reg_write(UC_X86_REG_EBX, 4031); mu.reg_write(UC_X86_REG_ECX, 512); mu.reg_write(UC_X86_REG_EDX, 16383); return
    if ah == 0x09:
        m = bytes(mu.mem_read(edx, 200)); m = m[:m.index(b'$')] if b'$' in m else m
        raise Exception('DOS print (fatal path?) %r stack %s' % (m, stackstr(200)))
    if ah == 0x25 or ah == 0x35:
        raise Exception('vector op %x stack %s' % (eax & 0xffff, stackstr()))
    if ah == 0x2c:  # get time
        mu.reg_write(UC_X86_REG_ECX, 0); mu.reg_write(UC_X86_REG_EDX, 0); return
    if ah == 0x2a:
        mu.reg_write(UC_X86_REG_ECX, 1996); mu.reg_write(UC_X86_REG_EDX, 0x0101); return
    raise Exception('int21 ah=%02x eax=%x at %x' % (ah, eax, stat(caller())))

def stackstr(n=64):
    esp = mu.reg_read(UC_X86_REG_ESP)
    st = struct.unpack('<%dI' % n, mu.mem_read(esp, 4 * n))
    return ' '.join(hex(stat(x)) for x in st if 0x21f000 <= x < 0x2ce000)

def mark(addr, n):
    # attribution for bytes the emulated DOS/C library writes: the PC of the INT / library entry
    if attr is not None and n > 0:
        a0 = max(addr, lo) - lo; a1 = min(addr + n, hi) - lo
        if a1 > a0: attr[a0:a1] = mu.reg_read(UC_X86_REG_EIP)

def caller():
    return mu.reg_read(UC_X86_REG_EIP)

def int31():
    eax = mu.reg_read(UC_X86_REG_EAX); ax = eax & 0xffff
    ebx = mu.reg_read(UC_X86_REG_EBX); ecx = mu.reg_read(UC_X86_REG_ECX)
    if ax == 0x501:
        size = ((ebx & 0xffff) << 16) | (ecx & 0xffff)
        addr = 0x1a0000 if size <= 0x4000 else 0x855000
        dpmi_log.append(('alloc', hex(size), hex(addr), hex(stat(caller()))))
        L('dpmi alloc', hex(size), '->', hex(addr), 'at', hex(stat(caller())))
        mu.reg_write(UC_X86_REG_EBX, (ebx & ~0xffff) | (addr >> 16))
        mu.reg_write(UC_X86_REG_ECX, (ecx & ~0xffff) | (addr & 0xffff))
        mu.reg_write(UC_X86_REG_ESI, (mu.reg_read(UC_X86_REG_ESI) & ~0xffff) | 0x0001)
        mu.reg_write(UC_X86_REG_EDI, (mu.reg_read(UC_X86_REG_EDI) & ~0xffff) | 0x9899)
        setcf(False); return
    if ax == 0x502:
        dpmi_log.append(('free', hex(stat(caller()))))
        setcf(False); return
    if ax == 0x300:
        rm = mu.reg_read(UC_X86_REG_EDI)
        st = bytearray(mu.mem_read(rm, 0x32))
        intno = ebx & 0xff
        rax = struct.unpack_from('<I', st, 0x1c)[0]; rbx = struct.unpack_from('<I', st, 0x10)[0]
        rcx = struct.unpack_from('<I', st, 0x18)[0]; rdi = struct.unpack_from('<I', st, 0)[0]
        res = struct.unpack_from('<H', st, 0x22)[0]
        L('RM int %x ax=%x bx=%x cx=%x es:di=%x:%x at %x' % (intno, rax, rbx, rcx, res, rdi & 0xffff, stat(caller())))
        if intno == 0x10 and (rax & 0xffff) == 0x4f01:
            mu.mem_write(res * 16 + (rdi & 0xffff), VBE_MODEINFO)
            struct.pack_into('<I', st, 0x1c, 0x4f)
        elif intno == 0x10 and (rax & 0xff00) == 0x4f00:
            struct.pack_into('<I', st, 0x1c, 0x4f)
            if (rax & 0xffff) == 0x4f03: struct.pack_into('<I', st, 0x10, VBE_MODE[0])
            if (rax & 0xffff) == 0x4f02: VBE_MODE[0] = rbx & 0x3fff
        else:
            L('  unhandled RM int', 'stack', stackstr(400))
        mu.mem_write(rm, bytes(st))
        setcf(False); return
    L('int31 ax=%x ebx=%x ecx=%x at %x' % (ax, ebx, ecx, stat(caller())))
    setcf(False)

def hook_intr(uc, intno, ud):
    if intno == 0x21: int21(); return
    if intno == 0x31: int31(); return
    eax = mu.reg_read(UC_X86_REG_EAX)
    L('INT %x eax=%x ebx=%x ecx=%x edx=%x at %x' % (intno, eax, mu.reg_read(UC_X86_REG_EBX), mu.reg_read(UC_X86_REG_ECX), mu.reg_read(UC_X86_REG_EDX), stat(caller())))
    if intno == 0x10 and (eax & 0xffff) == 0x4f05:
        mu.reg_write(UC_X86_REG_EAX, (eax & ~0xffff) | 0x4f)
    elif intno == 0x10 and ((eax >> 8) & 0xff) == 0x4f:
        mu.reg_write(UC_X86_REG_EAX, (eax & ~0xffff) | 0x4f)

ports = collections.Counter()
want_tick = [False]
def hook_in(uc, port, size, ud):
    ports[('in', port)] += 1
    if port == 0x3da:
        # modelled VGA status: frame of 1000 polls = one 70 Hz tick; polls 900..999 vertical
        # retrace (bits 0+3); in the display part a 6-poll horizontal blank (bit 0) every 40
        # polls (gives the captured calibration [0xf3d8d] = 0x1c)
        n = ports[("in", port)]
        f = n % 1000
        if args.tick and f == 0:
            want_tick[0] = True; mu.emu_stop()
        if f >= 900: return 0x09
        return 0x01 if (f % 40) >= 34 else 0
    if port == 0x60: return 0
    return 0
def hook_out(uc, port, size, value, ud):
    ports[('out', port)] += 1

mu.hook_add(UC_HOOK_INTR, hook_intr)
mu.hook_add(UC_HOOK_INSN, hook_in, None, 1, 0, UC_X86_INS_IN)
mu.hook_add(UC_HOOK_INSN, hook_out, None, 1, 0, UC_X86_INS_OUT)

# ---------------- attribution ----------------
NA = hi - lo
attr = np.full(NA, 0xffffffff, dtype=np.uint32) if args.attr else None  # 0xffffffff = not written
curpc = [0]
def hook_write(uc, access, addr, size, value, ud):
    pc = mu.reg_read(UC_X86_REG_EIP)
    if addr >= 0x880000 and addr < GDT: raise Exception('write beyond memory %x at %x' % (addr, stat(pc)))
    if attr is not None and lo <= addr < hi:
        a = addr - lo
        attr[a:a + size] = pc
if args.attr: mu.hook_add(UC_HOOK_MEM_WRITE, hook_write)

blocks = collections.Counter()
def hook_block(uc, addr, size, ud):
    blocks[addr] += 1
if args.blocks: mu.hook_add(UC_HOOK_BLOCK, hook_block)

def mkwatch(a):
    def h(uc, addr, size, ud):
        L('WATCH %x' % a, 'eax=%x ebx=%x ecx=%x edx=%x esi=%x edi=%x' % tuple(mu.reg_read(r) for r in (UC_X86_REG_EAX, UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_EDX, UC_X86_REG_ESI, UC_X86_REG_EDI)), 'stack', stackstr(48))
    return h
for x in args.watch.split(','):
    if x:
        a = int(x, 16); mu.hook_add(UC_HOOK_CODE, mkwatch(a), None, live(a), live(a))

if args.steptrace:
    st_start, st_rng, st_n = args.steptrace.split(':')
    st_lo, st_hi = (int(x, 16) for x in st_rng.split('-'))
    st_state = {'on': False, 'n': int(st_n)}
    def st_on(uc, addr, size, ud): st_state['on'] = True
    mu.hook_add(UC_HOOK_CODE, st_on, None, live(int(st_start, 16)), live(int(st_start, 16)))
    def st_hook(uc, addr, size, ud):
        if st_state['on'] and st_state['n'] > 0:
            st_state['n'] -= 1
            L('  T %x eax=%x ebx=%x ecx=%x edx=%x esi=%x edi=%x' % ((stat(addr),) + tuple(mu.reg_read(r) for r in (UC_X86_REG_EAX, UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_EDX, UC_X86_REG_ESI, UC_X86_REG_EDI))))
    mu.hook_add(UC_HOOK_CODE, st_hook, None, live(st_lo), live(st_hi))

# Watcom stdio emulated at the library boundary (the runtime's stream list lives in the DPMI
# block 0x19f000, which no capture covers). Register convention: EAX, EDX, EBX, ECX; result EAX.
streams = {}
def lib_ret(v):
    esp = mu.reg_read(UC_X86_REG_ESP)
    ret = struct.unpack('<I', mu.mem_read(esp, 4))[0]
    mu.reg_write(UC_X86_REG_ESP, esp + 4)
    mu.reg_write(UC_X86_REG_EAX, v & 0xffffffff)
    mu.reg_write(UC_X86_REG_EIP, ret)
def r32(r): return mu.reg_read(r)
def lib_fopen(uc, addr, size, ud):
    name = cstr(r32(UC_X86_REG_EAX)); mode = cstr(r32(UC_X86_REG_EDX))
    hp = host_path(name)
    ok = hp is not None and os.path.isfile(hp)
    L('fopen', name, mode, '->', hp if ok else 'FAIL')
    if not ok: return lib_ret(0)
    data = open(hp, 'rb').read()
    if 't' in mode: data = data.replace(b'\r\n', b'\n')
    fp = 0x8e0000 + 0x40 * (len(streams) + 1)
    streams[fp] = [data, 0]
    lib_ret(fp)
def lib_fclose(uc, addr, size, ud):
    streams.pop(r32(UC_X86_REG_EAX), None); lib_ret(0)
def lib_fgets(uc, addr, size, ud):
    buf, n, fp = r32(UC_X86_REG_EAX), r32(UC_X86_REG_EDX), r32(UC_X86_REG_EBX)
    d, pos = streams[fp]
    if pos >= len(d): return lib_ret(0)
    out = b''
    while len(out) < n - 1 and pos < len(d):
        c = d[pos:pos + 1]; pos += 1; out += c
        if c == b'\n': break
    streams[fp][1] = pos
    mu.mem_write(buf, out + b'\0'); mark(buf, len(out) + 1); lib_ret(buf)
def lib_fseek(uc, addr, size, ud):
    fp, off, wh = r32(UC_X86_REG_EAX), r32(UC_X86_REG_EDX), r32(UC_X86_REG_EBX)
    if off & 0x80000000: off -= 1 << 32
    d, pos = streams[fp]
    streams[fp][1] = [0, pos, len(d)][wh] + off; lib_ret(0)
def lib_ftell(uc, addr, size, ud):
    lib_ret(streams[r32(UC_X86_REG_EAX)][1])
def lib_fread(uc, addr, size, ud):
    buf, sz, n, fp = r32(UC_X86_REG_EAX), r32(UC_X86_REG_EDX), r32(UC_X86_REG_EBX), r32(UC_X86_REG_ECX)
    d, pos = streams[fp]
    k = min(n, (len(d) - pos) // sz) if sz else 0
    mu.mem_write(buf, d[pos:pos + k * sz]); mark(buf, k * sz); streams[fp][1] = pos + k * sz
    lib_ret(k)
for a, f in ((0x9e8a5, lib_fopen), (0x9f1c8, lib_fclose), (0x9f61e, lib_fgets), (0x9f08a, lib_fseek), (0x9f186, lib_ftell), (0x9f30b, lib_fread)):
    mu.hook_add(UC_HOOK_CODE, f, None, live(a), live(a))

# Miles AIL API entry points called by the game's sound module: not emulated (audio driver).
# cdecl; return a fake non-zero handle for the allocators, 0 otherwise.
AIL = [0x9f909, 0x9fa85, 0x9fb18, 0xa0372, 0xa05c6, 0xa06b2, 0xa0790, 0xa092e, 0xa0c42, 0xa0e8d, 0xa1071,
       0xa10de, 0xa1251, 0xa12d3, 0xa1355, 0xa149c, 0xa1509, 0xa157f, 0xa15f5, 0xa166b, 0xa16e1, 0xa1b5a,
       0xa1ea7, 0xa1f8c, 0xa2091, 0xa2263, 0xa277e, 0xa29bd, 0xa2aa2, 0xa2b0f, 0xa2c08, 0xa2c75, 0xa2d4f,
       0xa2e3e, 0xa32ca, 0xa351e, 0xa3d39, 0xa3e9c]
AIL_HANDLE = {0xa29bd: 0x8e8000, 0xa351e: 2}  # AIL_MDI_driver_type: OPL3 (SBPRO2.MDI)
ail_calls = collections.Counter()
def mkail(a):
    def h(uc, addr, size, ud):
        ail_calls[hex(a)] += 1
        esp = mu.reg_read(UC_X86_REG_ESP)
        ret = struct.unpack('<I', mu.mem_read(esp, 4))[0]
        mu.reg_write(UC_X86_REG_ESP, esp + 4)
        mu.reg_write(UC_X86_REG_EAX, AIL_HANDLE.get(a, 0))
        mu.reg_write(UC_X86_REG_EIP, ret)
    return h
if not args.no_ail_stub:
    for a in AIL: mu.hook_add(UC_HOOK_CODE, mkail(a), None, live(a), live(a))

# writes into the code object (self-modifying code): logged, the port must mirror those the
# game reads back later
code_writes = collections.OrderedDict()
def hook_codewrite(uc, access, addr, size, value, ud):
    pc = stat(mu.reg_read(UC_X86_REG_EIP))
    k = (stat(addr), size)
    if k not in code_writes: code_writes[k] = []
    if len(code_writes[k]) < 4: code_writes[k].append((hex(pc), hex(value)))
mu.hook_add(UC_HOOK_MEM_WRITE, hook_codewrite, None, 0x21f000, 0x2ce000 - 1)

# sub-call snapshots: entry memory (capture range) + registers, and the same at the return
# (the return address on the stack is redirected to a trampoline for the duration of the call)
SNAP = [int(x, 16) for x in args.snap.split(',') if x]
TRAMP = 0x8f9000
mu.mem_write(TRAMP, b'\xf4' * 0x100)
snap_stack = []
snap_count = collections.Counter()
REGS = [('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX),
        ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP),
        ('eflags', UC_X86_REG_EFLAGS)]
def snap_dump(name):
    pfx = (args.out or os.path.join(SCR, args.cap)) + '.' + name
    open(pfx + '.bin', 'wb').write(bytes(mu.mem_read(lo, hi - lo)))
    json.dump({k: mu.reg_read(r) for k, r in REGS}, open(pfx + '.json', 'w'))
def mksnap(a):
    def h(uc, addr, size, ud):
        n = snap_count[a]; snap_count[a] += 1
        if n >= args.snap_max: return
        esp = mu.reg_read(UC_X86_REG_ESP)
        ret = struct.unpack('<I', mu.mem_read(esp, 4))[0]
        snap_dump('%x_%d.in' % (a, n))
        snap_stack.append((a, n, ret, esp))
        mu.mem_write(esp, struct.pack('<I', TRAMP))
    return h
def snap_ret(uc, addr, size, ud):
    a, n, ret, esp = snap_stack.pop()
    mu.mem_write(esp, struct.pack('<I', ret))  # restore the stack word the call consumed
    snap_dump('%x_%d.out' % (a, n))
    mu.reg_write(UC_X86_REG_EIP, ret)
for a in SNAP: mu.hook_add(UC_HOOK_CODE, mksnap(a), None, live(a), live(a))
if SNAP: mu.hook_add(UC_HOOK_CODE, snap_ret, None, TRAMP, TRAMP)

def hook_bad(uc, access, addr, size, value, ud):
    L('BAD access', access, hex(addr), 'pc', hex(stat(mu.reg_read(UC_X86_REG_EIP))))
    return False
mu.hook_add(UC_HOOK_MEM_INVALID, hook_bad)

# ---------------- run with optional timer ISR ----------------
ISR = live(0x6e84c)
MAGIC = 0x8f8000
mu.mem_write(MAGIC, b'\xf4')  # HLT
def run_isr():
    regs = [(c, mu.reg_read(c)) for c in (UC_X86_REG_EAX, UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_EDX, UC_X86_REG_ESI, UC_X86_REG_EDI, UC_X86_REG_EBP, UC_X86_REG_ESP, UC_X86_REG_EFLAGS, UC_X86_REG_EIP, UC_X86_REG_DS, UC_X86_REG_ES)]
    esp = mu.reg_read(UC_X86_REG_ESP) - 4
    mu.mem_write(esp, struct.pack('<I', MAGIC))
    mu.reg_write(UC_X86_REG_ESP, esp)
    mu.emu_start(ISR, MAGIC, count=10_000_000)
    for c, v in regs: mu.reg_write(c, v)
    ticks[0] += 1

pc = start
executed = 0
chunk = args.tick if args.tick else 50_000_000
while True:
    try:
        mu.emu_start(pc, stop, timeout=20_000_000, count=chunk)
    except UcError as e:
        L('UcError', e, 'pc', hex(stat(mu.reg_read(UC_X86_REG_EIP))))
        break
    pc = mu.reg_read(UC_X86_REG_EIP)
    executed += chunk
    nchunks = globals().get('nchunks', 0) + 1; globals()['nchunks'] = nchunks
    if nchunks % 2000 == 0:
        esp = mu.reg_read(UC_X86_REG_ESP)
        st = struct.unpack('<32I', mu.mem_read(esp, 128))
        L('pc', hex(stat(pc)), 'ticks', ticks[0], 'polls', ports[('in', 0x3da)], 'stack', ' '.join(hex(stat(x)) for x in st if 0x21f000 <= x < 0x2ce000))
    if want_tick[0]:
        want_tick[0] = False
        if mu.reg_read(UC_X86_REG_EFLAGS) & 0x200: run_isr()
        continue
    if pc == stop:
        L('reached stop'); break
    if executed >= args.maxins:
        L('maxins reached at', hex(stat(pc))); break
    if args.blocks and executed % 50_000_000 < chunk:
        hot = blocks.most_common(3)
        L('progress', executed, 'pc', hex(stat(pc)), [(hex(stat(k)), v) for k, v in hot])
    if args.tick:
        if mu.reg_read(UC_X86_REG_EFLAGS) & 0x200:
            run_isr()

L('ticks', ticks[0], 'files open at end', len(handles), 'ail', dict(ail_calls))
out = bytes(mu.mem_read(lo, hi - lo))
prefix = args.out or os.path.join(SCR, args.cap)
open(prefix + '.emu.bin', 'wb').write(out)
if args.full: open(prefix + '.full.bin', 'wb').write(bytes(mu.mem_read(0x21f000, 0x860000 - 0x21f000)))
if attr is not None: np.save(prefix + '.attr.npy', attr)
json.dump({'opens': opens, 'dpmi': dpmi_log, 'ticks': ticks[0], 'code_writes': [[hex(a), n, w] for (a, n), w in code_writes.items()], 'ports': {f'{k[0]}:{k[1]:x}': v for k, v in ports.items()},
           'blocks': {hex(stat(k)): v for k, v in blocks.items()}}, open(prefix + '.emu.json', 'w'), indent=0)
# compare with capture exit
exp = open(os.path.join(capdir, 'call0.out.bin'), 'rb').read()
a = np.frombuffer(out, dtype=np.uint8); b = np.frombuffer(exp, dtype=np.uint8)
d = np.nonzero(a != b)[0]
L('diff bytes vs capture exit:', len(d))
