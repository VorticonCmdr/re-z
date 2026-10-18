#!/usr/bin/env python3
"""Development oracle for the boot path (not part of the port, never used by the tests).

Runs ZED.EXE under Unicorn from the DOS/4GW hand-over (LE entry 0x9ebb0) on the relocated
image (`node tools/oracle/build_image.mjs OUT/image.bin`) up to a stop address (default: the
game's main 0x137b8) and compares the capture range with local/captures/calls/boot/call0.in.bin.

Environment model (DOS/4GW + DOSBox answers; see docs/evidence/boot.md):
  selectors: 0x160 code / 0x168 data (flat), 0x20 (DOS/4GW, flat), 0x28 PSP, 0x30 environment,
  DPMI 0501h/0100h results from local/traces/dpmi.json (the reference boot run), in order.
Run:
  Z_DATA_ROOT=... VENV/bin/python tools/oracle/emu_boot.py --image OUT/image.bin --out OUT/m1 [--attr]
"""
import sys, os, json, struct, collections, argparse
import numpy as np
from unicorn import *
from unicorn.x86_const import *

DR = os.environ.get('Z_DATA_ROOT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
ap = argparse.ArgumentParser()
ap.add_argument('--image', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--stop', default='137b8')
ap.add_argument('--attr', action='store_true')
ap.add_argument('--trace', action='store_true')
ap.add_argument('--watch', default='')
ap.add_argument('--maxins', type=int, default=500_000_000)
ap.add_argument('--env', default='COMSPEC=Z:\\COMMAND.COM|BLASTER=A220 I7 D1 H5 T6|PATH=Z:\\;y:\\dos',
                help='environment strings separated by | [obs: l1s_runA full-memory dump, linear 0x1db0]')
ap.add_argument('--cmdtail', default='  /CD:D /yesuv')
ap.add_argument('--blocks', action='store_true')
args = ap.parse_args()

D1, D3 = 0x20F000, 0x1FE000
def live(a): return a + (D3 if a >= 0xd0000 else D1)
def stat(a):
    if 0x21f000 <= a < 0x2ce000: return a - D1
    if 0x2ce000 <= a < 0x402000: return a - D3
    return a

LO, HI = 0x2ce000, 0x860000
img = bytearray(open(args.image, 'rb').read())
img[0xdad0:0xdad0 + 0x1040] = bytes(0x1040)  # obj2's DOS copy does not exist yet at boot
# ---- low memory: PSP and environment (linear addresses chosen by the model) ----
PSP_LIN, ENV_LIN = 0x9000, 0x8000
psp = bytearray(256)
psp[0:2] = b'\xcd\x20'
psp[0x2c:0x2e] = struct.pack('<H', 0x30)  # environment selector (DOS/4GW rewrites it)
tail = args.cmdtail.encode()
psp[0x80] = len(tail)
psp[0x81:0x81 + len(tail)] = tail
psp[0x81 + len(tail)] = 0x0d
img[PSP_LIN:PSP_LIN + 256] = psp
env = b''.join(s.encode() + b'\0' for s in args.env.split('|') if s) + b'\0' + b'\x01\x00' + b'C:\\Z\\ZED.EXE\0'
img[ENV_LIN:ENV_LIN + len(env)] = env
# BIOS data area of the reference DOSBox setup (text mode 3, 80x25) [model]
img[0x449] = 3
img[0x44a:0x44c] = struct.pack('<H', 80)
img[0x44c:0x44e] = struct.pack('<H', 0x1000)
img[0x450:0x452] = bytes([0, 2])  # cursor col 0, row 2 (model)
img[0x460:0x462] = struct.pack('<H', 0x0607)
img[0x463:0x465] = b'\xd4\x03'
img[0x46c:0x470] = b'\0\0\0\0'
img[0x484] = 24
img[0x485:0x487] = struct.pack('<H', 16)

MEMSZ = 0x900000
mu = Uc(UC_ARCH_X86, UC_MODE_32)
mu.mem_map(0, MEMSZ)
mu.mem_write(0, bytes(img[:MEMSZ]))
GDT = 0x8f0000
def desc(base, limit, access, flags):
    d = limit & 0xffff | (base & 0xffffff) << 16 | access << 40 | ((limit >> 16) & 0xf) << 48 | flags << 52 | (base >> 24) << 56
    return struct.pack('<Q', d)
sel_base = {}
def gdt_build():
    g = b''
    for i in range(128):
        s = i << 3
        if i == 0: g += b'\0' * 8
        elif s == 0x160: g += desc(0, 0xfffff, 0x9a, 0xc)
        elif s in sel_base: g += desc(sel_base[s][0], sel_base[s][1], 0x92, 0x4 if sel_base[s][1] <= 0xfffff and sel_base[s][2] == 0 else 0xc)
        else: g += desc(0, 0xfffff, 0x92, 0xc)
    mu.mem_write(GDT, g)
    mu.reg_write(UC_X86_REG_GDTR, (0, GDT, len(g) - 1, 0))
sel_base[0x28] = (PSP_LIN, 0xff, 0)
sel_base[0x30] = (ENV_LIN, 0xfff, 0)
gdt_build()
ENTRY = live(0x9ebb0)
mu.reg_write(UC_X86_REG_CS, 0x160)
for c in (UC_X86_REG_DS, UC_X86_REG_SS):
    mu.reg_write(c, 0x168)
mu.reg_write(UC_X86_REG_ES, 0x28)
mu.reg_write(UC_X86_REG_FS, 0)
mu.reg_write(UC_X86_REG_GS, 0x168)
mu.reg_write(UC_X86_REG_ESP, 0x401610)  # [obs] [0x143e64] = 0x401610 at main entry
mu.reg_write(UC_X86_REG_EFLAGS, 0x202)
stop = live(int(args.stop, 16))

log = []
def L(*a):
    s = ' '.join(str(x) for x in a)
    log.append(s)
    print(s, flush=True)
def caller(): return mu.reg_read(UC_X86_REG_EIP)
def setcf(on):
    f = mu.reg_read(UC_X86_REG_EFLAGS)
    mu.reg_write(UC_X86_REG_EFLAGS, (f | 1) if on else (f & ~1))
def R(r): return mu.reg_read(r)
def W(r, v): mu.reg_write(r, v & 0xffffffff)
def W16(r, v): mu.reg_write(r, (mu.reg_read(r) & 0xffff0000) | (v & 0xffff))
def cstr(a, n=128):
    b = mu.mem_read(a, n)
    return bytes(b[:b.index(0)]).decode('latin1') if 0 in b else bytes(b).decode('latin1')
def stackstr(n=64):
    esp = mu.reg_read(UC_X86_REG_ESP)
    st = struct.unpack('<%dI' % n, mu.mem_read(esp, 4 * n))
    return ' '.join(hex(stat(x)) if 0x21f000 <= x < 0x2ce000 else 'h%x' % x for x in st if 0x21f000 <= x < 0x2ce000 or 0x402000 <= x < 0x40a000)

# ---- reference DPMI answers, consumed in order per function ----
trace = json.load(open(os.path.join(DR, 'local/traces/dpmi.json')))['calls']
dpmi_queue = collections.defaultdict(collections.deque)
for c in trace:
    dpmi_queue[c['in']['eax'] & 0xffff].append(c)
dpmi_log = []
RMV = {0x10: (0xf000, 0x1340), 0x2f: (0xf000, 0x14e0)}  # DOSBox's real-mode vectors [obs: saved by UVBELib at 0x143b9c]
LDT_ALLOC =collections.deque([0x1d8, 0x1d0])

HD = os.path.join(DR, 'game/Z')
handles = {}
def newhandle():
    h = 5
    while h in handles: h += 1
    return h
cwd = {'C': '\\Z', 'D': '\\'}
drive = ['C']
def host_path(name):
    n = name.replace('/', '\\')
    d = drive[0]
    if len(n) > 1 and n[1] == ':': d = n[0].upper(); n = n[2:]
    if not n.startswith('\\'): n = cwd[d].rstrip('\\') + '\\' + n
    parts = [p for p in n.split('\\') if p]
    if d != 'C' or not parts or parts[0].upper() != 'Z': return None
    p = HD
    for part in parts[1:]:
        m = [e for e in os.listdir(p) if e.upper() == part.upper()] if os.path.isdir(p) else []
        if not m: return None
        p = os.path.join(p, m[0])
    return p

stdout = []
CAP_IN = open(os.path.join(DR, 'local/captures/calls/boot/call0.in.bin'), 'rb').read()
VBE_INFO = CAP_IN[0x1e6530 + D3 - LO:][:256]  # the copy FUN_000381cb keeps of DOSBox's VbeInfoBlock
# interrupt vectors as DOS/4GW reports them [obs: values the game stored, boot main-entry capture]
RM_VECTORS = {0x1b: (0x062e, 0x1168), 0x23: (0x062e, 0x1188)}
PM_VECTORS = {0x1b: (0x0080, 0x006c), 0x23: (0x0080, 0x008c), 0x02: (0x0080, 0x0d49)}
def int21():
    eax = R(UC_X86_REG_EAX); ah = (eax >> 8) & 0xff; al = eax & 0xff
    ebx, ecx, edx = R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), R(UC_X86_REG_EDX)
    L('int21 ah=%02x al=%02x ebx=%x ecx=%x edx=%x at %x' % (ah, al, ebx, ecx, edx, stat(caller())))
    if ah == 0x30:  # DOS version: 5.0 (DOSBox); EBX='PHAR' query not answered by DOS/4GW
        W(UC_X86_REG_EAX, 0x0005); return
    if ah == 0xff and (eax & 0xffff) == 0xff00:  # DOS/4G presence check (DX=0x78)
        W(UC_X86_REG_EAX, (eax & 0xffff0000) | 0xff00 | 0x01)  # AL != 0
        mu.reg_write(UC_X86_REG_GS, 0x20)
        return
    if ah == 0x2c:  # time: model 00:00:00.00
        W(UC_X86_REG_ECX, 0); W(UC_X86_REG_EDX, 0); return
    if ah == 0x2a:
        W(UC_X86_REG_ECX, 1996); W(UC_X86_REG_EDX, 0x0101); W16(UC_X86_REG_EAX, 0x0001); return
    if ah == 0x19: W(UC_X86_REG_EAX, (eax & ~0xff) | 2); return
    if ah == 0x47:  # getcwd
        mu.mem_write(R(UC_X86_REG_ESI), b'Z\0'); setcf(False); return
    if ah == 0x44:
        if al == 0:
            h = ebx & 0xffff
            W16(UC_X86_REG_EDX, 0x80d3 if h < 3 else 0x0002 if h in handles else 0); setcf(False); return
    if ah == 0x3d:
        name = cstr(edx); hp = host_path(name)
        L('  open', name, '->', hp)
        if not hp or not os.path.isfile(hp):
            W16(UC_X86_REG_EAX, 2); setcf(True); return
        h = newhandle(); handles[h] = [open(hp, 'rb').read(), 0, name]
        W16(UC_X86_REG_EAX, h); setcf(False); return
    if ah == 0x3e:
        handles.pop(ebx & 0xffff, None); setcf(False); return
    if ah == 0x3f:
        h = handles[ebx & 0xffff]
        data = h[0][h[1]:h[1] + ecx]; h[1] += len(data)
        mu.mem_write(edx, data); W(UC_X86_REG_EAX, len(data)); setcf(False); return
    if ah == 0x42:
        h = handles[ebx & 0xffff]
        off = ((ecx & 0xffff) << 16) | (edx & 0xffff)
        if off & 0x80000000: off -= 1 << 32
        h[1] = [0, h[1], len(h[0])][al] + off
        W16(UC_X86_REG_EAX, h[1] & 0xffff); W16(UC_X86_REG_EDX, h[1] >> 16); setcf(False); return
    if ah == 0x40:
        data = bytes(mu.mem_read(edx, ecx)); stdout.append(data); L('  WRITE', ebx & 0xffff, data[:200])
        W(UC_X86_REG_EAX, ecx); setcf(False); return
    if ah == 0x3b:
        n = cstr(edx); d = drive[0]
        if len(n) > 1 and n[1] == ':': d = n[0].upper(); n = n[2:]
        new = n if n.startswith('\\') else cwd[d].rstrip('\\') + '\\' + n
        ok = (d == 'C' and new.upper().rstrip('\\') in ('\\Z',)) or (d == 'D' and new in ('\\',))
        L('  chdir', cstr(edx), 'ok' if ok else 'FAIL')
        if ok: cwd[d] = new; setcf(False)
        else: W16(UC_X86_REG_EAX, 3); setcf(True)
        return
    if ah == 0x0e:
        drive[0] = chr(65 + (edx & 0xff)); W(UC_X86_REG_EAX, (eax & ~0xff) | 26); return
    if ah == 0x35:
        v = PM_VECTORS[al]; mu.reg_write(UC_X86_REG_ES, v[0]); W(UC_X86_REG_EBX, v[1]); return
    if ah == 0x25: return
    raise Exception('int21 ah=%02x eax=%x at %x stack %s' % (ah, eax, stat(caller()), stackstr()))

def int31():
    eax = R(UC_X86_REG_EAX); ax = eax & 0xffff
    if ax == 0x0006:  # segment base
        sel = R(UC_X86_REG_EBX) & 0xffff
        b = sel_base.get(sel, (0,))[0]
        W16(UC_X86_REG_ECX, b >> 16); W16(UC_X86_REG_EDX, b & 0xffff); setcf(False); return
    if ax in (0x0501, 0x0100, 0x0101, 0x0502, 0x0500):
        if not dpmi_queue[ax]: raise Exception('no traced answer left for INT 31h/%04x at %x ebx=%x ecx=%x stack %s' % (ax, stat(caller()), R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), stackstr()))
        c = dpmi_queue[ax].popleft()
        o = c['out']
        L('int31 %04x at %x (trace at %x) in ebx=%x ecx=%x -> eax=%x ebx=%x ecx=%x edx=%x esi=%x edi=%x cf=%d' % (
            ax, stat(caller()), stat(c['eip'] - 2), R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), o['eax'], o['ebx'], o['ecx'], o['edx'], o['esi'], o['edi'], o['flags'] & 1))
        dpmi_log.append((ax, hex(stat(caller()))))
        # registers: low words from the trace (high words keep the caller's values)
        for r, k in ((UC_X86_REG_EAX, 'eax'), (UC_X86_REG_EBX, 'ebx'), (UC_X86_REG_ECX, 'ecx'), (UC_X86_REG_EDX, 'edx'), (UC_X86_REG_ESI, 'esi'), (UC_X86_REG_EDI, 'edi')):
            W16(r, o[k])
        setcf(o['flags'] & 1)
        if ax == 0x100 and not (o['flags'] & 1):
            sel_base[o['edx'] & 0xffff] = ((o['eax'] & 0xffff) << 4, ((c['in']['ebx'] & 0xffff) << 4) - 1, 0); gdt_build()
        return
    if ax == 0x0000:  # allocate LDT descriptor: DOS/4GW's next free selector [obs: stored at 0x143edc]
        s = LDT_ALLOC.popleft(); sel_base[s] = (0, 0, 0); gdt_build()
        W16(UC_X86_REG_EAX, s); setcf(False); L('int31 0000 -> %x at %x' % (s, stat(caller()))); return
    if ax == 0x0007:
        s = R(UC_X86_REG_EBX) & 0xffff; b = ((R(UC_X86_REG_ECX) & 0xffff) << 16) | (R(UC_X86_REG_EDX) & 0xffff)
        sel_base[s] = (b, sel_base.get(s, (0, 0, 0))[1], 0); gdt_build(); setcf(False); L('int31 0007 %x base %x' % (s, b)); return
    if ax == 0x0008:
        s = R(UC_X86_REG_EBX) & 0xffff; lim = ((R(UC_X86_REG_ECX) & 0xffff) << 16) | (R(UC_X86_REG_EDX) & 0xffff)
        sel_base[s] = (sel_base.get(s, (0, 0, 0))[0], lim, 0); gdt_build(); setcf(False); L('int31 0008 %x limit %x' % (s, lim)); return
    if ax == 0x0400:  # DPMI version 0.90 (DOS/4GW); only the stack sees the details
        W16(UC_X86_REG_EAX, 0x005a); W16(UC_X86_REG_EBX, 0x0005); W(UC_X86_REG_ECX, (R(UC_X86_REG_ECX) & ~0xff) | 4)
        W16(UC_X86_REG_EDX, 0x0870); setcf(False); L('int31 0400'); return
    if ax == 0x0300:  # simulate real-mode interrupt
        rm = R(UC_X86_REG_EDI); st = bytearray(mu.mem_read(rm, 0x32)); intno = R(UC_X86_REG_EBX) & 0xff
        rax = struct.unpack_from('<I', st, 0x1c)[0]
        L('RM int %x ax=%x at %x' % (intno, rax & 0xffff, stat(caller())))
        if intno == 0x21 and (rax & 0xffff) == 0x6300:  # DBCS lead-byte table: DS:SI -> empty table
            struct.pack_into('<H', st, 0x24, 0x0050); struct.pack_into('<I', st, 4, 0x00f0)
            struct.pack_into('<H', st, 0x20, struct.unpack_from('<H', st, 0x20)[0] & ~1)
        elif intno == 0x21 and (rax & 0xff00) == 0x3500:  # real-mode vector (placeholder values)
            v = RMV.get(rax & 0xff, (0xf000, 0xff53))
            struct.pack_into('<H', st, 0x22, v[0]); struct.pack_into('<H', st, 0x10, v[1])
        elif intno == 0x21 and (rax & 0xff00) == 0x2500:
            RMV[rax & 0xff] = (struct.unpack_from('<H', st, 0x24)[0], struct.unpack_from('<H', st, 0x14)[0])
            L('  set RM vector %x -> %04x:%04x' % (rax & 0xff, *RMV[rax & 0xff]))
        elif intno == 0x6a:  # PM_callRealMode trampoline into the UniVBE driver's real-mode code:
            # not emulated (16-bit driver code probing the S3 chip); modelled as success AX=1
            L('  RM far call via INT 6Ah (UniVBE driver) regs', st.hex())
            struct.pack_into('<I', st, 0x1c, (rax & 0xffff0000) | 1)
        elif intno == 0x10 and (rax & 0xffff) == 0x4f00:  # VBE controller info: DOSBox's block [obs]
            es_, di_ = struct.unpack_from('<H', st, 0x22)[0], struct.unpack_from('<I', st, 0)[0] & 0xffff
            mu.mem_write(es_ * 16 + di_, VBE_INFO)
            struct.pack_into('<I', st, 0x1c, (rax & 0xffff0000) | 0x004f)
        else:
            raise Exception('RM int %x ax=%x at %x stack %s' % (intno, rax, stat(caller()), stackstr()))
        struct.pack_into('<H', st, 0x20, 0x0002 | (struct.unpack_from('<H', st, 0x20)[0] & 1))  # [obs] flags 2
        mu.mem_write(rm, bytes(st)); setcf(False); return
    if ax in (0x0200, 0x0204):  # get real-mode / PM vector: DOS/4GW's values [obs] (stored by the caller)
        v = (RM_VECTORS if ax == 0x200 else PM_VECTORS)[R(UC_X86_REG_EBX) & 0xff]
        W16(UC_X86_REG_ECX, v[0])
        if ax == 0x200: W16(UC_X86_REG_EDX, v[1])
        else: W(UC_X86_REG_EDX, v[1])
        setcf(False); L('int31 %04x bl=%x at %x -> %x:%x' % (ax, R(UC_X86_REG_EBX) & 0xff, stat(caller()), v[0], v[1])); return
    if ax in (0x0201, 0x0203, 0x0205, 0x0600, 0x0507, 0x0009):
        L('int31 %04x at %x' % (ax, stat(caller()))); setcf(False); return
    raise Exception('int31 ax=%04x at %x stack %s' % (ax, stat(caller()), stackstr()))

video = {'mode': 3}
def int10():
    eax = R(UC_X86_REG_EAX); ah = (eax >> 8) & 0xff
    L('int10 ax=%04x bx=%x at %x' % (eax & 0xffff, R(UC_X86_REG_EBX) & 0xffff, stat(caller())), stackstr(40) if args.trace else '')
    if ah == 0x0f: W16(UC_X86_REG_EAX, 0x5000 | video['mode']); W16(UC_X86_REG_EBX, R(UC_X86_REG_EBX) & 0xff); return
    page = (R(UC_X86_REG_EBX) >> 8) & 7
    if ah == 0x00:
        video['mode'] = eax & 0x7f; mu.mem_write(0x449, bytes([eax & 0x7f])); mu.mem_write(0x450, bytes(16)); return
    if ah == 0x02: mu.mem_write(0x450 + 2 * page, struct.pack('<H', R(UC_X86_REG_EDX) & 0xffff)); return
    if ah in (0x01, 0x05): return
    if ah == 0x03:
        W16(UC_X86_REG_ECX, 0x0607); W16(UC_X86_REG_EDX, struct.unpack('<H', mu.mem_read(0x450 + 2 * page, 2))[0]); return
    raise Exception('INT 10 eax=%x ebx=%x ecx=%x edx=%x edi=%x es=%x at %x stack %s' % (eax, R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), R(UC_X86_REG_EDX), R(UC_X86_REG_EDI), R(UC_X86_REG_ES), stat(caller()), stackstr()))

def hook_intr(uc, intno, ud):
    if intno == 0x21: return int21()
    if intno == 0x31: return int31()
    eax = R(UC_X86_REG_EAX)
    if intno == 0x2f and (eax & 0xffff) in (0x1600, 0x1680):  # no Windows: AL unchanged (0)
        L('int2f %04x at %x' % (eax & 0xffff, stat(caller())))
        if (eax & 0xffff) == 0x1680: W16(UC_X86_REG_EAX, 0x1680)  # release time slice: not supported
        else: W16(UC_X86_REG_EAX, 0x1600)
        return
    if intno == 0x10: return int10()
    raise Exception('INT %x eax=%x ebx=%x ecx=%x edx=%x at %x stack %s' % (intno, eax, R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), R(UC_X86_REG_EDX), stat(caller()), stackstr()))
ports = collections.Counter()
def hook_in(uc, port, size, ud):
    ports[('in', port)] += 1
    L('IN %x size %d at %x' % (port, size, stat(caller())))
    return 0
def hook_out(uc, port, size, value, ud):
    ports[('out', port)] += 1
    L('OUT %x=%x at %x' % (port, value, stat(caller())))
mu.hook_add(UC_HOOK_INTR, hook_intr)
mu.hook_add(UC_HOOK_INSN, hook_in, None, 1, 0, UC_X86_INS_IN)
mu.hook_add(UC_HOOK_INSN, hook_out, None, 1, 0, UC_X86_INS_OUT)

NA = HI - LO
attr = np.full(NA, 0xffffffff, dtype=np.uint32) if args.attr else None
def hook_write(uc, access, addr, size, value, ud):
    if LO <= addr < HI:
        attr[addr - LO:addr - LO + size] = mu.reg_read(UC_X86_REG_EIP)
if args.attr: mu.hook_add(UC_HOOK_MEM_WRITE, hook_write)
blocks = collections.Counter()
def hook_block(uc, addr, size, ud): blocks[addr] += 1
if args.blocks: mu.hook_add(UC_HOOK_BLOCK, hook_block)
def mkwatch(a):
    def h(uc, addr, size, ud):
        L('WATCH %x' % a, ' '.join('%s=%x' % (n, mu.reg_read(r)) for n, r in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('esp', UC_X86_REG_ESP))), 'stack', stackstr(24))
    return h
for x in args.watch.split(','):
    if x: a = int(x, 16); mu.hook_add(UC_HOOK_CODE, mkwatch(a), None, live(a), live(a))
code_writes = collections.OrderedDict()
def hook_codewrite(uc, access, addr, size, value, ud):
    k = (stat(addr), size)
    code_writes.setdefault(k, (hex(stat(mu.reg_read(UC_X86_REG_EIP))), hex(value)))
mu.hook_add(UC_HOOK_MEM_WRITE, hook_codewrite, None, 0x21f000, 0x2ce000 - 1)
bios_ticks = [0]
def hook_tickread(uc, access, addr, size, value, ud):  # BIOS 18.2 Hz counter: +1 per read (model)
    bios_ticks[0] += 1
    mu.mem_write(0x46c, struct.pack('<I', bios_ticks[0]))
mu.hook_add(UC_HOOK_MEM_READ, hook_tickread, None, 0x46c, 0x46c)
def hook_bad(uc, access, addr, size, value, ud):
    L('BAD access', access, hex(addr), 'pc', hex(stat(mu.reg_read(UC_X86_REG_EIP)))); return False
mu.hook_add(UC_HOOK_MEM_INVALID, hook_bad)

try:
    mu.emu_start(ENTRY, stop, count=args.maxins)
except UcError as e:
    L('UcError', e, 'pc', hex(stat(mu.reg_read(UC_X86_REG_EIP))))
except Exception as e:
    L('STOP', e)
pc = mu.reg_read(UC_X86_REG_EIP)
L('end pc', hex(stat(pc)), 'esp', hex(R(UC_X86_REG_ESP)), 'reached' if pc == stop else 'NOT reached')
out = bytes(mu.mem_read(LO, NA))
open(args.out + '.emu.bin', 'wb').write(out)
open(args.out + '.low.bin', 'wb').write(bytes(mu.mem_read(0, LO)))  # low memory + C heap block 0x19f000 for emu_m2.py --low
if attr is not None: np.save(args.out + '.attr.npy', attr)
json.dump({'dpmi': dpmi_log, 'stdout': [s.decode('latin1') for s in stdout], 'code_writes': [[hex(a), n, w] for (a, n), w in code_writes.items()],
           'ports': {f'{k[0]}:{k[1]:x}': v for k, v in ports.items()},
           'regs': {n: mu.reg_read(r) for n, r in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP), ('eflags', UC_X86_REG_EFLAGS), ('gs', UC_X86_REG_GS), ('es', UC_X86_REG_ES))},
           'blocks': {hex(stat(k)): v for k, v in blocks.items()}}, open(args.out + '.emu.json', 'w'), indent=0)
exp = np.frombuffer(open(os.path.join(DR, 'local/captures/calls/boot/call0.in.bin'), 'rb').read(), dtype=np.uint8)
a = np.frombuffer(out, dtype=np.uint8)
d = np.nonzero(a != exp)[0]
L('diff bytes vs boot main-entry capture:', len(d))
