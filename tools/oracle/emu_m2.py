#!/usr/bin/env python3
"""Development oracle for the boot path main() -> start level (not part of the port, never used
by the tests).

Runs ZED.EXE under Unicorn from the boot capture's main-entry state (static 0x137b8,
local/captures/calls/boot/call0.in.bin) to the start-level function 0x5637a with a scripted
input, and compares with call0.out.bin. It answers which code runs (--blocks), which function
wrote each byte (--attr) and gives intermediate states (--snap) while the port is written.

Environment model: see emu_boot.py and docs/evidence/boot.md. Low memory (IVT, BIOS data area,
PSP, environment, DOS blocks incl. the UniVBE driver) is taken from the full-memory dump
local/captures/l1s_runA/tick0.mem (a later point of a separate reference run: approximation).
Files: C: = game/Z, D: = the CD image (game/cd/z.BIN, read in place).
Input script (--script, ';'-separated): T:key:SCAN (key press+release at 70 Hz tick T),
T:make:SCAN / T:brk:SCAN (one raw scan code, no automatic release, e.g. a held Ctrl),
T:mouse:AX,BX,CX,DX (driver event at tick T, driver coordinates), T:poke:ADDR=HEX[:SIZE],... (memory writes
at that moment, static addresses), or @ADDR#N instead of T
(when static ADDR executes for the N-th time).
In-game start (e.g. a run capture's loop-head dump): --start-mem DUMP --lo 21f000 --entry 14741
--ingame [--expect DUMP2]; the in-game environment is a model (Miles API stubs return 0).
Pictures (--vga): a VGA model of its own (planes, latches, map mask, write modes 0/1, CRTC start /
offset, DAC) on Unicorn's memory hooks for 0xa0000..0xaffff and the port hooks; --vgasnap
ADDR#N / --jvsnap SCENE:FRAME save the displayed 320x200 picture + DAC (compared with the port by
tools/dev/menu_frame.mjs, hiscore_frame.mjs, jv_frames.mjs); OUT.vga.json lists every PC that
wrote video memory or a VGA port. E.g. the first menu, pass 40:
  --vga --vgasnap 515c6#40 --stop 515c6#40 --script '60:key:1;400:key:1;800:key:1'
"""
import sys, os, json, struct, collections, argparse
import numpy as np
from unicorn import *
from unicorn.x86_const import *

DR = os.environ.get('Z_DATA_ROOT') or os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
ap = argparse.ArgumentParser()
ap.add_argument('--image', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--stop', default='5637a')
ap.add_argument('--ail-returns', default=None, help='JSON [[kind, value], ...] (tools/dev/ail_script.mjs): the answers of the game\'s calls to AIL_allocate_sample_handle (kind 0, wrapper 0xa0e8d) and AIL_sample_status (kind 1, wrapper 0xa16e1), in call order, instead of the stub\'s constants: the sound card decides when a sample is done, which is environment [env]')
ap.add_argument('--start-mem', default=None, help='capture-range memory to start from (default boot call0.in.bin)')
ap.add_argument('--attr', action='store_true')
ap.add_argument('--blocks', action='store_true')
ap.add_argument('--trace', action='store_true')
ap.add_argument('--watch', default='')
ap.add_argument('--snap', default='', help='static addresses: dump the capture range when executed (first hit)')
ap.add_argument('--maxins', type=int, default=20_000_000_000)
ap.add_argument('--polls', type=int, default=1000, help='port 0x3da polls per 70 Hz tick')
ap.add_argument('--swapticks', type=int, default=None, help='in-game tick model of the port (src/game/subsys/frame.js): '
                'no ticks by instructions or polls; N ticks when the swap wait FUN_000816a4 reaches its wait (0x816dc), then '
                'one per wait-loop iteration while AL >= [0xfe96a] (0x816f7); the VGA swap wait 0x817e9 sets [0xfe96a] = AL + 1')
ap.add_argument('--headsnaps', default='', help='N1,N2,...: with --entry 14741, write OUT.head_N.bin (the --lo range) '
                'at the main-loop head after N passes (its (N+1)-th execution)')
ap.add_argument('--tickseq', default='', help='with --swapticks: comma-separated ticks for the 1st, 2nd, ... in-game swap wait instead of N (the measured [0xfe96d] of the real run: its passes take 4..9 ticks); after the list N applies')
ap.add_argument('--tickins', type=int, default=857142, help='instructions per tick when nothing polls')
ap.add_argument('--script', default='')
ap.add_argument('--poke', default='')
ap.add_argument('--low', default=None, help='memory 0..0x2ce000 from emu_boot.py (OUT.low.bin) instead of tick0.mem')
ap.add_argument('--clock', type=lambda x: int(x, 0), default=0xc0, help='clock() at 0x1185d (RNG seed)')
ap.add_argument('--lo', default='2ce000', help='live address of --start-mem (e.g. 21f000 for a run dump)')
ap.add_argument('--entry', default=None, help='start at this static EIP (e.g. 14741 for a loop-head dump) instead of main')
ap.add_argument('--esp', default=None, help='live ESP with --entry (default [0xf4034] - 4)')
ap.add_argument('--ingame', action='store_true', help='start state is inside the game: INT 9 handler 0x6e5c7, mouse '
                'callback 0x11ec3 and the 70 Hz timer installed, SPRITES.RSC on DOS handle 5, the AIL driver file on 6')
ap.add_argument('--regs', default='', help='with --entry: eax=V,ebp=sADDR,...: registers at the entry (hex; a leading s means a static address, converted to live)')
ap.add_argument('--retaddr', default=None, help='with --entry: a static address pushed as the return address and used as the stop '
                '(the function is called, not entered by a loop head: --entry FUNC --regs .. --retaddr 60000)')
ap.add_argument('--expect', default=None, help='compare the end state with this capture-range file (same --lo)')
ap.add_argument('--vga', action='store_true', help='model VGA video memory (planes, latches, map mask, write modes 0/1, '
                'CRTC start/offset, DAC) and log every PC that writes video memory or VGA ports (OUT.vga.json)')
ap.add_argument('--jvsnap', default='', help='with --vga: SCENE:FRAME[,...] save the picture at the entry of FUN_00020fa3 '
                '(read the next film frame) when [0x10cc39] = SCENE and the JV frame counter [0x1e0f98] = FRAME (FRAME frames '
                'decoded): OUT.jv_SCENE_FRAME.bin')
ap.add_argument('--vgasnap', default='', help='with --vga: ADDR#N[,ADDR#N...] save the displayed picture (320x200 '
                'indices + the DAC) when static ADDR executes the N-th time: OUT.vga_ADDR_N.bin (64000 + 768 bytes)')
ap.add_argument('--svga', action='store_true', help='in-game SVGA model: 2 MB of linear video memory behind the 64 KB '
                'window 0xa0000 (bank = DX of INT 10h/4F05, granularity 64 KB), the DAC from ports 0x3c8/0x3c9')
ap.add_argument('--vram', default=None, help='with --svga: initial video memory (pages at banks 0 and 4, 640 x 400 '
                'each; e.g. the port\'s rendered loop-head frame written to both pages)')
ap.add_argument('--svgasnap', default='', help='with --svga: ADDR#N[,...] save the displayed page (bank [0x131369], '
                '640 x 400 indices) + the DAC when static ADDR executes the N-th time: OUT.svga_ADDR_N.bin')
ap.add_argument('--snapn', default='', help='ADDR#N[,...]: dump the capture range when static ADDR executes the N-th '
                'time: OUT.snap_ADDR_N.bin')
ap.add_argument('--files-in', default=None, help='directory whose files replace C:\\Z files of the same name (e.g. a saved game from --files-out)')
ap.add_argument('--files-out', default=None, help='directory for files the game creates or writes (INT 21h 3Ch/40h); '
                'never the game folder. Files written in the run are read back from memory.')
ap.add_argument('--vgadump', default='', help='with --vga: ADDR#N[,...] save the whole VGA state when static ADDR executes the '
                'N-th time: OUT.vgastate_ADDR_N.bin = 4 planes x 64 KB, seq 8, gc 9, crtc 0x19, attr 0x15, mode, DAC 768 (see vgastate()).')
ap.add_argument('--vgaswap', action='store_true', help='with --swapticks and --vga: the VGA swap wait 0x81712 takes ticks like the SVGA one '
                '(N ticks at its wait 0x817cf, then one per loop iteration) instead of setting [0xfe96a] = AL + 1')
ap.add_argument('--vgainit', default=None, help='with --vga: initial VGA state (a --vgadump file), e.g. the port\'s, with --start-mem')
ap.add_argument('--svgaseed', default='', help='with --svga: SHOWN,BACK capture prefixes (PREFIX.rgb 640x400 RGB + PREFIX.dac): '
                'seed the displayed page ([0x131369] << 16) and the back page ([0x131365] << 16) of the start state with '
                'these DOSBox frames (each RGB mapped to the first DAC index of that colour); validation of the model')
ap.add_argument('--svgaheads', default='', help='with --svga and --entry 14741: N1,N2,... or A-B[:STEP]: write only OUT.svga_N.bin '
                'at the main-loop head after N passes')
ap.add_argument('--shots', default='', help='N1,N2,... with --entry 14741: OUT.shot_N.bin at the main-loop head after N passes = 1 byte (0 SVGA 640x400, '
                '1 VGA 320x200) + the displayed picture + DAC of the active mode (--svga and --vga together: a level that switches mode)')
ap.add_argument('--framehash', action='store_true', help='with --entry 14741 and --svga or --vga: write OUT.framehash.txt, one line "N sha1" '
                'per main-loop head (the displayed picture + DAC after N passes): compares every pass of a long run cheaply')
ap.add_argument('--exc', action='store_true', help='crash model: a CPU exception of the original (UcError) is delivered the way DOS/4GW delivers it to the handlers the game installs at 0x651fa '
                '(DPMI 32-bit frame; #DE 0x647a0, #UD 0x6473d, #PF 0x64803, #GP 0x64866), and the run stops at the fatal error screen wait for a key 0x64c5f (CALL FUN_0006eac6; also reached by the game own error JMPs, e.g. 0x646f2); '
                'OUT.emu.json gets a "crash" entry: the registers at the fault, the text screen (80 x 50 cells) and the error code byte [0xff330]')
ap.add_argument('--exc-esp', type=lambda x: int(x, 0), default=0x3dc, help='with --exc: the exception stack pointer of the DPMI frame (environment, [obs]: ESP = 0x3DC in the register dump of a real DOS/4GW exception; the handler only reads [ESP + 0xc])')
args = ap.parse_args()

D1, D3 = 0x20F000, 0x1FE000
def live(a): return a + (D3 if a >= 0xd0000 else D1)
def stat(a):
    if 0x21f000 <= a < 0x2ce000: return a - D1
    if 0x2ce000 <= a < 0x402000: return a - D3
    return a
CAP_LO, HI = 0x2ce000, 0x860000
LO = int(args.lo, 16)
capdir = os.path.join(DR, 'local/captures/calls/boot')
meta = json.load(open(os.path.join(capdir, 'call0.json')))
img = bytearray(open(args.image, 'rb').read())
low = open(args.low, 'rb').read() if args.low else open(os.path.join(DR, 'local/captures/l1s_runA/tick0.mem'), 'rb').read(0x110000)
img[0:len(low)] = low
inp = open(args.start_mem, 'rb').read() if args.start_mem else open(os.path.join(capdir, 'call0.in.bin'), 'rb').read()
img[LO:LO + len(inp)] = inp
for pk in args.poke.split(','):  # experiments: static=value byte pokes into the start state
    if pk: a, v = pk.split('='); img[live(int(a, 16))] = int(v, 16)
# selector fixups (LE types 2 and 6): DOS/4GW's selectors obj1 0x160, obj3 0x168, obj2 (16-bit
# object at 0x19d000) a data selector of the model (0x2f0)
SEL = {1: 0x160, 2: 0x2f0, 3: 0x168}
for site, typ, obj, off in json.load(open(os.path.join(DR, 'local/le/ZED.fixups.json'))):
    if typ == 2: struct.pack_into('<H', img, live(site), SEL[obj])
    elif typ == 6: struct.pack_into('<H', img, live(site) + 4, SEL[obj])

MEMSZ = 0x900000
mu = Uc(UC_ARCH_X86, UC_MODE_32)
mu.mem_map(0, MEMSZ)
mu.mem_write(0, bytes(img[:MEMSZ]))
GDT = 0x8f0000
def desc(base, limit, access, flags):
    d = limit & 0xffff | (base & 0xffffff) << 16 | access << 40 | ((limit >> 16) & 0xf) << 48 | flags << 52 | (base >> 24) << 56
    return struct.pack('<Q', d)
sel_base = {0x2f0: 0x19d000, 0x28: 0x1e60, 0x30: 0x1db0, 0x1c8: 0x9b00, 0x1d0: 0x400, 0x1d8: 0, 0x1e0: 0xab10, 0x1e8: 0x1720}
if args.low: sel_base[0x28], sel_base[0x30] = 0x9000, 0x8000  # emu_boot.py's PSP/environment
def gdt_build():
    g = b''
    for i in range(256):
        s = i << 3
        if i == 0: g += b'\0' * 8
        elif s == 0x160: g += desc(0, 0xfffff, 0x9a, 0xc)
        elif s in sel_base: g += desc(sel_base[s], 0xfffff, 0x92, 0xc)
        else: g += desc(0, 0xfffff, 0x92, 0xc)
    mu.mem_write(GDT, g)
    mu.reg_write(UC_X86_REG_GDTR, (0, GDT, len(g) - 1, 0))
gdt_build()
r = meta['regs_in']['registers']
for n, c in [('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX),
             ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP)]:
    mu.reg_write(c, r[n])
mu.reg_write(UC_X86_REG_CS, 0x160)
for c in (UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS):
    mu.reg_write(c, 0x168)
mu.reg_write(UC_X86_REG_GS, 0x20)
mu.reg_write(UC_X86_REG_FS, 0)
mu.reg_write(UC_X86_REG_EFLAGS, r['flags'])
start = r['eip']
if args.entry:
    start = live(int(args.entry, 16))
    f4034 = struct.unpack_from('<I', img, live(0xf4034))[0]
    mu.reg_write(UC_X86_REG_ESP, int(args.esp, 16) if args.esp else f4034 - 4)
    mu.reg_write(UC_X86_REG_EFLAGS, 0x202)
    for kv in filter(None, args.regs.split(',')):
        k, v = kv.split('=')
        val = live(int(v[1:], 16)) if v.startswith('s') else int(v, 16)
        mu.reg_write({'eax': UC_X86_REG_EAX, 'ebx': UC_X86_REG_EBX, 'ecx': UC_X86_REG_ECX, 'edx': UC_X86_REG_EDX, 'esi': UC_X86_REG_ESI,
                      'edi': UC_X86_REG_EDI, 'ebp': UC_X86_REG_EBP}[k], val)
    if args.retaddr:
        esp = mu.reg_read(UC_X86_REG_ESP) - 4
        mu.mem_write(esp, struct.pack('<I', live(int(args.retaddr, 16))))
        mu.reg_write(UC_X86_REG_ESP, esp)
        args.stop = args.retaddr
# --stop ADDR or ADDR#N (stop at the N-th execution of ADDR; an --entry at ADDR counts as one)
stop_addr, _, stop_n = args.stop.partition('#')
stop = live(int(stop_addr, 16))
stop_n = int(stop_n) if stop_n else 0

log = []
def L(*a):
    s = ' '.join(str(x) for x in a)
    log.append(s)
    print(s, flush=True)
def R(r): return mu.reg_read(r)
def W(r, v): mu.reg_write(r, v & 0xffffffff)
def W16(r, v): mu.reg_write(r, (mu.reg_read(r) & 0xffff0000) | (v & 0xffff))
def caller(): return mu.reg_read(UC_X86_REG_EIP)
def setcf(on):
    f = mu.reg_read(UC_X86_REG_EFLAGS)
    mu.reg_write(UC_X86_REG_EFLAGS, (f | 1) if on else (f & ~1))
def cstr(a, n=128):
    b = mu.mem_read(a, n)
    return bytes(b[:b.index(0)]).decode('latin1') if 0 in b else bytes(b).decode('latin1')
def stackstr(n=48):
    esp = mu.reg_read(UC_X86_REG_ESP)
    st = struct.unpack('<%dI' % n, mu.mem_read(esp, 4 * n))
    return ' '.join(hex(stat(x)) for x in st if 0x21f000 <= x < 0x2ce000)
ticks = [0]
# a stop at the loop head for loop-head events (see hook_loophead) runs its hooks again when the
# emulation resumes there: hooks skip that second call
lh_skip = [False]
def dup(addr): return lh_skip[0] and addr == live(0x14741)

# ---------------- CD image (ISO9660, MODE1/2352) ----------------
ISO = open(os.path.join(DR, 'game/cd/z.BIN'), 'rb')
def isosec(n, cnt=1):
    b = bytearray()
    for i in range(cnt):
        ISO.seek((n + i) * 2352 + 16); b += ISO.read(2048)
    return bytes(b)
iso_dirs = {}
def iso_walk(lba, sz, path):
    data = isosec(lba, (sz + 2047) // 2048); i = 0
    ents = {}
    while i < len(data):
        l = data[i]
        if l == 0: i = (i // 2048 + 1) * 2048; continue
        rec = data[i:i + l]; i += l
        elba, esz = struct.unpack_from('<I', rec, 2)[0], struct.unpack_from('<I', rec, 10)[0]
        name = rec[33:33 + rec[32]]
        if name in (b'\0', b'\1'): continue
        n = name.decode('latin1').split(';')[0].upper()
        ents[n] = (elba, esz, bool(rec[25] & 2))
    iso_dirs[path] = ents
pvd = isosec(16); rr = pvd[156:190]
iso_walk(struct.unpack_from('<I', rr, 2)[0], struct.unpack_from('<I', rr, 10)[0], '')
def iso_lookup(parts, want_dir=False):
    path = ''
    for k, p in enumerate(parts):
        if path not in iso_dirs: return None
        e = iso_dirs[path].get(p.upper())
        if not e: return None
        if e[2]:
            np_ = (path + '/' + p.upper()).lstrip('/')
            if np_ not in iso_dirs: iso_walk(e[0], e[1], np_)
            path = np_
            if k == len(parts) - 1: return ('dir', path) if want_dir else None
        else:
            if want_dir or k != len(parts) - 1: return None
            return ('file', isosec(e[0], (e[1] + 2047) // 2048)[:e[1]])
    return ('dir', path) if want_dir else None

# ---------------- DOS ----------------
HD = os.path.join(DR, 'game/Z')
cwd = {'C': '\\Z', 'D': '\\'}
drive = ['C']
handles = {}
def newhandle():
    h = 5
    while h in handles: h += 1
    return h
def split_path(name):
    n = name.replace('/', '\\')
    d = drive[0]
    if len(n) > 1 and n[1] == ':': d = n[0].upper(); n = n[2:]
    if not n.startswith('\\'): n = cwd[d].rstrip('\\') + '\\' + n
    parts = []
    for p in n.split('\\'):
        if not p or p == '.': continue
        if p == '..':
            if parts: parts.pop()
        else: parts.append(p)
    return d, parts
written = {}  # files created in this run (INT 21h 3Ch), by drive:\\PATH (never written to the game folder)
def read_file(name):
    d, parts = split_path(name)
    k = d + ':\\' + '\\'.join(p.upper() for p in parts)
    if k in written: return bytes(written[k])
    if args.files_in and d == 'C' and len(parts) == 2 and parts[0].upper() == 'Z':
        alt = [e for e in os.listdir(args.files_in) if e.upper() == ('C_Z_' + parts[1]).upper() or e.upper() == parts[1].upper()]
        if alt: return open(os.path.join(args.files_in, alt[0]), 'rb').read()
    if d == 'C':
        if not parts or parts[0].upper() != 'Z': return None
        p = HD
        for part in parts[1:]:
            m = [e for e in os.listdir(p) if e.upper() == part.upper()] if os.path.isdir(p) else []
            if not m: return None
            p = os.path.join(p, m[0])
        return open(p, 'rb').read() if os.path.isfile(p) else None
    if d == 'D':
        r = iso_lookup(parts)
        return r[1] if r and r[0] == 'file' else None
    return None
def is_dir(d, parts):
    if d == 'C':
        if not parts or parts[0].upper() != 'Z': return not parts
        p = HD
        for part in parts[1:]:
            m = [e for e in os.listdir(p) if e.upper() == part.upper()] if os.path.isdir(p) else []
            if not m: return False
            p = os.path.join(p, m[0])
        return os.path.isdir(p)
    if d == 'D':
        return not parts or iso_lookup(parts, True) is not None
    return False
opens = []
stdout = []
def int21():
    eax = R(UC_X86_REG_EAX); ah = (eax >> 8) & 0xff; al = eax & 0xff
    ebx, ecx, edx = R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), R(UC_X86_REG_EDX)
    if args.trace: L('int21 ah=%02x al=%02x ebx=%x ecx=%x edx=%x at %x' % (ah, al, ebx, ecx, edx, stat(caller())))
    if ah == 0x3c or (ah == 0x6c and (R(UC_X86_REG_EDX) & 0xf0) == 0x10 and read_file(cstr(R(UC_X86_REG_ESI))) is None) \
            or (ah == 0x6c and (R(UC_X86_REG_EDX) & 0x0f) == 0x02):
        name = cstr(R(UC_X86_REG_ESI)) if ah == 0x6c else cstr(edx)
        key_ = split_path(name); key_ = key_[0] + ':\\' + '\\'.join(p.upper() for p in key_[1])
        written[key_] = bytearray()
        h = newhandle(); handles[h] = [written[key_], 0, name, key_]
        opens.append((name, 'create', hex(stat(caller())), ticks[0])); L('create', name, 'at', hex(stat(caller())), 'tick', ticks[0])
        W16(UC_X86_REG_EAX, h)
        if ah == 0x6c: W16(UC_X86_REG_ECX, 2)
        setcf(False); return
    if ah in (0x3d, 0x6c):
        name = cstr(R(UC_X86_REG_ESI)) if ah == 0x6c else cstr(edx)
        data = read_file(name)
        opens.append((name, data is not None, hex(stat(caller())), ticks[0]))
        L('open', name, 'ok' if data is not None else 'FAIL', 'mode', al, 'at', hex(stat(caller())), 'tick', ticks[0], '' if data is not None else stackstr())
        if data is None: W16(UC_X86_REG_EAX, 2); setcf(True); return
        h = newhandle(); handles[h] = [data, 0, name]
        if ah == 0x3d and (al & 3) != 0: handles[h] = [bytearray(data), 0, name, name]  # written in memory
        W16(UC_X86_REG_EAX, h)
        if ah == 0x6c: W16(UC_X86_REG_ECX, 1)
        setcf(False); return
    if ah == 0x3e: handles.pop(ebx & 0xffff, None); setcf(False); return
    if ah == 0x3f:
        h = handles.get(ebx & 0xffff)
        if h is None: raise Exception('read on unknown handle %d at %x' % (ebx & 0xffff, stat(caller())))
        data = h[0][h[1]:h[1] + ecx]; h[1] += len(data)
        mu.mem_write(edx, data); W(UC_X86_REG_EAX, len(data)); setcf(False); return
    if ah == 0x42:
        h = handles[ebx & 0xffff]
        off = ((ecx & 0xffff) << 16) | (edx & 0xffff)
        if off & 0x80000000: off -= 1 << 32
        h[1] = [0, h[1], len(h[0])][al] + off
        W16(UC_X86_REG_EAX, h[1] & 0xffff); W16(UC_X86_REG_EDX, h[1] >> 16); setcf(False); return
    if ah == 0x40:
        data = bytes(mu.mem_read(edx, ecx)); L('WRITE h=%d' % (ebx & 0xffff), data[:120], 'at', hex(stat(caller())))
        if (ebx & 0xffff) in (1, 2): stdout.append(data)
        hh = handles.get(ebx & 0xffff)
        if hh is not None and len(hh) > 3:
            buf = hh[0]; pos = hh[1]
            if len(buf) < pos: buf.extend(bytes(pos - len(buf)))
            if len(data) == 0: del buf[pos:]  # INT 21h/40h with CX = 0 truncates
            buf[pos:pos + len(data)] = data; hh[1] = pos + len(data)
            if args.files_out:
                os.makedirs(args.files_out, exist_ok=True)
                open(os.path.join(args.files_out, hh[3].replace(':', '').replace('\\', '_')), 'wb').write(bytes(buf))
        W(UC_X86_REG_EAX, ecx); setcf(False); return
    if ah == 0x3b:
        d, parts = split_path(cstr(edx))
        ok = is_dir(d, parts)
        L('chdir', cstr(edx), 'ok' if ok else 'FAIL', 'at', hex(stat(caller())))
        if not ok: W16(UC_X86_REG_EAX, 3); setcf(True); return
        cwd[d] = '\\' + '\\'.join(parts); setcf(False); return
    if ah == 0x0e: drive[0] = chr(65 + (edx & 0xff)); W(UC_X86_REG_EAX, (eax & ~0xff) | 26); return
    if ah == 0x19: W(UC_X86_REG_EAX, (eax & ~0xff) | (ord(drive[0]) - 65)); return
    if ah == 0x47:
        d = drive[0] if (edx & 0xff) == 0 else chr(64 + (edx & 0xff))
        mu.mem_write(R(UC_X86_REG_ESI), cwd[d].lstrip('\\').encode() + b'\0'); setcf(False); return
    if ah == 0x44:
        h = ebx & 0xffff
        if al == 0: W16(UC_X86_REG_EDX, 0x80d3 if h < 3 else 0x0002 if h in handles else 0); setcf(False); return
        if al == 8: W16(UC_X86_REG_EAX, 1 if (ebx & 0xff) != 4 else 0); setcf(False); return  # removable?
        raise Exception('ioctl al=%x' % al)
    if ah == 0x36:
        if (edx & 0xff) == 4: W(UC_X86_REG_EAX, 1); W(UC_X86_REG_EBX, 0); W(UC_X86_REG_ECX, 2048); W(UC_X86_REG_EDX, 0xc6a0); return
        W(UC_X86_REG_EAX, 127); W(UC_X86_REG_EBX, 4031); W(UC_X86_REG_ECX, 512); W(UC_X86_REG_EDX, 16383); return
    if ah == 0x2c:  # time of day: startup 16:38:07.65 + clock() hundredths (see --clock)
        t = 0x5b619d + args.clock + ticks[0] * 100 // 70
        cs = t % 100; s = t // 100
        W16(UC_X86_REG_ECX, ((s // 3600) << 8) | ((s // 60) % 60)); W16(UC_X86_REG_EDX, ((s % 60) << 8) | cs); return
    if ah == 0x2a: W16(UC_X86_REG_ECX, 1996); W16(UC_X86_REG_EDX, 0x0101); W(UC_X86_REG_EAX, (eax & ~0xff) | 1); return
    if ah == 0x35:
        v = PM_VECTORS.get(al, (0x80, 0x1000 + al)); mu.reg_write(UC_X86_REG_ES, v[0]); W(UC_X86_REG_EBX, v[1])
        L('get vector %x' % al, 'at', hex(stat(caller()))); return
    if ah == 0x25:
        L('set vector %x -> %x:%x at %x' % (al, R(UC_X86_REG_DS), edx, stat(caller())))
        if al == 0x08: isr[0] = edx
        PM_VECTORS[al] = (R(UC_X86_REG_DS), edx); return
    if ah == 0x09:
        m = bytes(mu.mem_read(edx, 200)); m = m[:m.index(b'$')] if b'$' in m else m
        raise Exception('DOS print (fatal path?) %r stack %s' % (m, stackstr()))
    if ah == 0x62: W16(UC_X86_REG_EBX, 0x28); return  # PSP selector [obs: 0xf3fe4 = 0x00270028]
    if ah == 0x4c: raise Exception('exit %d stack %s' % (al, stackstr()))
    if ah == 0x48: raise Exception('DOS alloc at %x' % stat(caller()))
    raise Exception('int21 ah=%02x eax=%x at %x stack %s' % (ah, eax, stat(caller()), stackstr()))
PM_VECTORS = {0x02: (0x80, 0xd49), 0x09: (0x80, 0xd49), 0x24: (0x80, 0x5d36)}  # DOS/4GW defaults [obs: 0x144fa0, 0x1d59f4, 0x1c543f]

# ---------------- DPMI ----------------
trace = json.load(open(os.path.join(DR, 'local/traces/dpmi.json')))['calls']
dpmi_queue = collections.defaultdict(collections.deque)
for c in trace[7:]:  # 0..6 happen before main (emu_boot.py)
    dpmi_queue[c['in']['eax'] & 0xffff].append(c)
dpmi_log = []
rm_vectors = {0x09: (0x0188, 0x0020), 0x10: (0x0ab1, 0x1127), 0x2f: (0x0ab1, 0x11e9), 0x1b: (0x062e, 0x1168), 0x23: (0x062e, 0x1188)}
free_pages = [0xbf6]
dpmi_last855 = [False]
# DPMI memory answers by rule (observed values, local/traces/dpmi.json and the captures)
DPMI_BLOCKS = {0x441300: (0x40a000, 0x9897), 0x9000: (0x84c000, 0x9898)}
def int31():
    eax = R(UC_X86_REG_EAX); ax = eax & 0xffff
    if ax == 0x0501:
        size = ((R(UC_X86_REG_EBX) & 0xffff) << 16) | (R(UC_X86_REG_ECX) & 0xffff)
        if size in DPMI_BLOCKS: addr, di = DPMI_BLOCKS[size]
        elif stat(caller()) == 0xb40df: addr, di = 0x84c000, 0x9898  # C heap growth (0x9000 in DOSBox)
        elif size <= 0x4000: addr, di = 0x1a0000, 0x9899
        elif size in (0x10520, 0x10d00): addr, di = 0x855000, 0x9899
        else: raise Exception('DPMI 0501h size %x at %x' % (size, stat(caller())))
        if addr >= 0x402000 and size > 0x4000 and addr != 0x855000: free_pages[0] -= (size + 0xfff) >> 12
        W16(UC_X86_REG_EBX, addr >> 16); W16(UC_X86_REG_ECX, addr & 0xffff); W16(UC_X86_REG_ESI, 1); W16(UC_X86_REG_EDI, di)
        L('dpmi alloc %x -> %x at %x tick %d' % (size, addr, stat(caller()), ticks[0])); setcf(False); return
    if ax == 0x0502:
        if (R(UC_X86_REG_EDI) & 0xffff) == 0x9899 and dpmi_last855[0]:
            pass
        setcf(False); return
    if ax == 0x0500:
        fp = free_pages[0]
        buf = struct.pack('<12I', fp * 0x1000, fp, fp, 0xe90, fp, fp + 8, 0xe90, fp + 8, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff)
        mu.mem_write(R(UC_X86_REG_EDI), buf); setcf(False); return
    if ax == 0x0100:
        bx = R(UC_X86_REG_EBX) & 0xffff
        if bx == 0xffff: W16(UC_X86_REG_EAX, 8); W16(UC_X86_REG_EBX, 0x924b); setcf(True); return
        if bx == 0x105: W16(UC_X86_REG_EAX, 0xdad); W16(UC_X86_REG_EDX, 0x1f8); sel_base[0x1f8] = 0xdad0; gdt_build(); setcf(False); return
        raise Exception('DPMI 0100h %x paragraphs at %x stack %s' % (bx, stat(caller()), stackstr()))
    if ax == 0x0101:
        L('dpmi free DOS sel %x at %x' % (R(UC_X86_REG_EDX) & 0xffff, stat(caller()))); setcf(False); return
    if False:
        if not dpmi_queue[ax]: raise Exception('no traced answer left for INT 31h/%04x at %x' % (ax, stat(caller())))
        c = dpmi_queue[ax].popleft(); o = c['out']
        L('int31 %04x at %x (trace at %x) in ebx=%x ecx=%x -> eax=%x ebx=%x ecx=%x edx=%x si=%x di=%x cf=%d tick %d' % (
            ax, stat(caller()), stat(c['eip']), R(UC_X86_REG_EBX), R(UC_X86_REG_ECX), o['eax'], o['ebx'], o['ecx'], o['edx'], o['esi'], o['edi'], o['flags'] & 1, ticks[0]))
        dpmi_log.append((ax, hex(stat(caller())), ticks[0]))
        if ax == 0x500:
            # free-memory information at ES:EDI (not in the trace): DOS/4GW had 0xbf6 free pages
            # at main entry [obs: free block header at 0x40a005; the buffer 0x10cc53 in the
            # level_load capture holds 0x7b4 = 0xbf6 - 0x442 after the pool allocation]
            fp = free_pages[0]
            buf = struct.pack('<12I', fp * 0x1000, fp, fp, 0xe90, fp, fp + 8, 0xe90, fp + 8, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff)
            mu.mem_write(R(UC_X86_REG_EDI), buf)
        if ax == 0x501 and not (o['flags'] & 1):
            size = ((c['in']['ebx'] & 0xffff) << 16) | (c['in']['ecx'] & 0xffff)
            addr = ((o['ebx'] & 0xffff) << 16) | (o['ecx'] & 0xffff)
            if addr >= 0x402000 and size > 0x4000: free_pages[0] -= (size + 0xfff) >> 12
        for rr, k in ((UC_X86_REG_EAX, 'eax'), (UC_X86_REG_EBX, 'ebx'), (UC_X86_REG_ECX, 'ecx'), (UC_X86_REG_EDX, 'edx'), (UC_X86_REG_ESI, 'esi'), (UC_X86_REG_EDI, 'edi')):
            W16(rr, o[k])
        setcf(o['flags'] & 1)
        if ax == 0x100 and not (o['flags'] & 1):
            sel_base[o['edx'] & 0xffff] = (o['eax'] & 0xffff) << 4; gdt_build()
        return
    if ax == 0x0300:
        st_ = R(UC_X86_REG_EDI); st = bytearray(mu.mem_read(st_, 0x32)); intno = R(UC_X86_REG_EBX) & 0xff
        rax = struct.unpack_from('<I', st, 0x1c)[0]; rbx = struct.unpack_from('<I', st, 0x10)[0]
        res = struct.unpack_from('<H', st, 0x22)[0]; rdi = struct.unpack_from('<I', st, 0)[0]
        if args.trace: L('RM int %x ax=%x bx=%x at %x' % (intno, rax & 0xffff, rbx & 0xffff, stat(caller())))
        if intno == 0x10 and (rax & 0xffff) == 0x4f01:
            mu.mem_write(res * 16 + (rdi & 0xffff), VBE_MODEINFO); struct.pack_into('<I', st, 0x1c, 0x0400004f)
        elif intno == 0x10 and (rax & 0xff00) == 0x4f00:
            if (rax & 0xffff) == 0x4f00: mu.mem_write(res * 16 + (rdi & 0xffff), VBE_INFO); struct.pack_into('<I', st, 0x1c, (rax & 0xffff0000) | 0x4f)
            else: struct.pack_into('<I', st, 0x1c, 0x0400004f)
            if (rax & 0xffff) == 0x4f03: struct.pack_into('<I', st, 0x10, VBE_MODE[0])
            if (rax & 0xffff) == 0x4f02:
                VBE_MODE[0] = rbx & 0x3fff
                if svga and vga and vga_on[0]:  # back to SVGA: the window shows the current bank of video memory again
                    vga_on[0] = False
                    mu.mem_write(0xa0000, bytes(svga.vram[svga.cur << 16:(svga.cur + 1) << 16]))
            if (rax & 0xffff) == 0x4f05 and svga is not None: svga.bank(struct.unpack_from('<I', st, 0x14)[0] & 0xffff)
        elif intno == 0x10:
            L('  RM int 10 ax=%x (no effect modelled)' % (rax & 0xffff))
        else:
            raise Exception('RM int %x ax=%x at %x stack %s' % (intno, rax, stat(caller()), stackstr()))
        struct.pack_into('<H', st, 0x20, 0x0002)
        mu.mem_write(st_, bytes(st)); setcf(False); return
    if ax in (0x0200, 0x0204):
        bl = R(UC_X86_REG_EBX) & 0xff
        v = rm_vectors.get(bl, (0xf000, 0xff53)) if ax == 0x200 else PM_VECTORS.get(bl, (0x80, 0x1000 + bl))
        W16(UC_X86_REG_ECX, v[0])
        if ax == 0x200: W16(UC_X86_REG_EDX, v[1])
        else: W(UC_X86_REG_EDX, v[1])
        L('int31 %04x bl=%x at %x' % (ax, bl, stat(caller()))); setcf(False); return
    if ax == 0x0201:
        rm_vectors[R(UC_X86_REG_EBX) & 0xff] = (R(UC_X86_REG_ECX) & 0xffff, R(UC_X86_REG_EDX) & 0xffff); setcf(False); return
    if ax == 0x0205:
        bl = R(UC_X86_REG_EBX) & 0xff
        L('set PM vector %x -> %x:%x at %x' % (bl, R(UC_X86_REG_ECX) & 0xffff, R(UC_X86_REG_EDX), stat(caller())))
        PM_VECTORS[bl] = (R(UC_X86_REG_ECX) & 0xffff, R(UC_X86_REG_EDX))
        if bl == 0x08: isr[0] = R(UC_X86_REG_EDX)
        setcf(False); return
    if ax in (0x0203, 0x0600, 0x0601, 0x0507, 0x0009, 0x0007, 0x0008):
        if ax == 0x0007:
            sel_base[R(UC_X86_REG_EBX) & 0xffff] = ((R(UC_X86_REG_ECX) & 0xffff) << 16) | (R(UC_X86_REG_EDX) & 0xffff); gdt_build()
        setcf(False); return
    if ax == 0x0006:
        b = sel_base.get(R(UC_X86_REG_EBX) & 0xffff, 0)
        W16(UC_X86_REG_ECX, b >> 16); W16(UC_X86_REG_EDX, b & 0xffff); setcf(False); return
    if ax == 0x0000:
        s = 0x1f0
        while s in sel_base: s += 8
        sel_base[s] = 0; gdt_build(); W16(UC_X86_REG_EAX, s); setcf(False); L('int31 0000 -> %x (model)' % s); return
    if ax == 0x0400:
        W16(UC_X86_REG_EAX, 0x005a); W16(UC_X86_REG_EBX, 5); W16(UC_X86_REG_EDX, 0x0870); setcf(False); return
    raise Exception('int31 ax=%04x at %x stack %s' % (ax, stat(caller()), stackstr()))
_lso = open(os.path.join(DR, 'local/captures/calls/level_start/call0.out.bin'), 'rb').read()
VBE_MODEINFO = _lso[0x1e6773 + D3 - CAP_LO:][:256]
VBE_INFO = inp[0x1e6530 + D3 - LO:][:256]
VBE_MODE = [3]

# ---------------- mouse (INT 33h) ----------------
mouse = {'x': 0, 'y': 0, 'b': 0, 'handler': None, 'mask': 0}
def int33():
    eax = R(UC_X86_REG_EAX); ax = eax & 0xffff
    if args.trace: L('int33 ax=%x at %x' % (ax, stat(caller())))
    if ax == 0x0000: W(UC_X86_REG_EAX, 0xffffffff); W(UC_X86_REG_EBX, 0xffff); return  # driver present, 2 buttons
    if ax == 0x0003: W16(UC_X86_REG_EBX, mouse['b']); W16(UC_X86_REG_ECX, mouse['x']); W16(UC_X86_REG_EDX, mouse['y']); return
    if ax == 0x0004: mouse['x'] = R(UC_X86_REG_ECX) & 0xffff; mouse['y'] = R(UC_X86_REG_EDX) & 0xffff; return
    if ax == 0x000c:
        mouse['handler'] = R(UC_X86_REG_EDX); mouse['mask'] = R(UC_X86_REG_ECX) & 0xffff
        L('mouse handler %x mask %x' % (stat(mouse['handler']), mouse['mask'])); return
    if ax == 0x0024: W16(UC_X86_REG_EBX, 0x0626); W16(UC_X86_REG_ECX, 0x0400); return  # version 6.26, PS/2 [model]
    if ax in (0x0001, 0x0002, 0x0007, 0x0008, 0x000a, 0x000f, 0x0013, 0x001a, 0x001d, 0x0021, 0x0010, 0x001f, 0x0020): return
    if ax == 0x000b: W16(UC_X86_REG_ECX, 0); W16(UC_X86_REG_EDX, 0); return
    raise Exception('int33 ax=%x at %x stack %s' % (ax, stat(caller()), stackstr()))

def int10():
    eax = R(UC_X86_REG_EAX); ah = (eax >> 8) & 0xff
    if args.trace: L('int10 ax=%x bx=%x at %x' % (eax & 0xffff, R(UC_X86_REG_EBX) & 0xffff, stat(caller())))
    if ah == 0x0f: W16(UC_X86_REG_EAX, 0x5000 | mu.mem_read(0x449, 1)[0]); return
    if ah == 0x00:
        mu.mem_write(0x449, bytes([eax & 0x7f]))
        if vga:
            if svga and vga_on[0] is False: svga.flush()  # leaving SVGA: the window's bank back to video memory
            vga.set_mode(eax & 0xff)
            vga_on[0] = True
        return
    if ah == 0x4f:
        if (eax & 0xffff) == 0x4f02 and svga and vga and vga_on[0]:  # VBE mode set in protected mode: back to SVGA, the window shows the current bank
            vga_on[0] = False
            mu.mem_write(0xa0000, bytes(svga.vram[svga.cur << 16:(svga.cur + 1) << 16]))
        if (eax & 0xffff) == 0x4f05 and svga is not None and (R(UC_X86_REG_EBX) & 0xff00) == 0: svga.bank(R(UC_X86_REG_EDX) & 0xffff)
        W16(UC_X86_REG_EAX, 0x004f); return
    if (eax & 0xffff) == 0x1a00: W16(UC_X86_REG_EAX, 0x1a); W16(UC_X86_REG_EBX, 0x0008); return
    if ah == 0x12 and (R(UC_X86_REG_EBX) & 0xff) == 0x10: W16(UC_X86_REG_EBX, 0x0003); return
    if (eax & 0xffff) == 0x1130: W16(UC_X86_REG_ECX, 0x10); W(UC_X86_REG_EDX, (R(UC_X86_REG_EDX) & ~0xff) | 0x18); return
    if ah in (0x01, 0x02, 0x05, 0x10, 0x0b, 0x11): return
    if args.exc and ah == 0x12: return  # fatal error screen: alternate select (screen refresh off / on), no effect modelled
    raise Exception('int10 ax=%x at %x stack %s' % (eax & 0xffff, stat(caller()), stackstr()))

def hook_intr(uc, intno, ud):
    if args.exc and intno in (0, 6, 0xd, 0xe):  # a CPU exception: delivered to the game's handler by the run loop
        pending_exc[0] = intno; mu.emu_stop(); return
    if intno == 0x21: return int21()
    if intno == 0x31: return int31()
    if intno == 0x33: return int33()
    if intno == 0x10: return int10()
    eax = R(UC_X86_REG_EAX)
    if intno == 0x16:
        if (eax >> 8) & 0xff == 0x02: W(UC_X86_REG_EAX, eax & ~0xff); return  # shift flags: none
        if args.exc and (eax >> 8) & 0xff in (0x01, 0x11): mu.reg_write(UC_X86_REG_EFLAGS, mu.reg_read(UC_X86_REG_EFLAGS) | 0x40); return  # fatal error screen: key status, no key (ZF)
    if intno == 0x2f and (eax & 0xffff) == 0x1600: return
    raise Exception('INT %x eax=%x at %x stack %s' % (intno, eax, stat(caller()), stackstr()))

pending_exc = [None]
ports = collections.Counter()
want_tick = [False]
port60 = [0]
def hook_in(uc, port, size, ud):
    ports[('in', port)] += 1
    if port == 0x3da:
        n = ports[('in', port)]; f = n % args.polls
        if f == 0 and args.swapticks is None: want_tick[0] = True; mu.emu_stop()
        if f >= args.polls * 9 // 10: return 0x09
        return 0x01 if (f % 40) >= 34 else 0
    if port == 0x60: return port60[0]
    if port == 0x3cc: return 0x67
    if vga and port in (0x3c5, 0x3cf, 0x3d5): return vga.inp(port)
    return 0
def hook_out(uc, port, size, value, ud):
    ports[('out', port)] += 1
    if svga: svga.out(port, value, size)
    if vga:
        vga_writers[('out', port, stat(mu.reg_read(UC_X86_REG_EIP)))] += 1
        vga.out(port, value, size)

# ---------------- VGA model (--vga; dev oracle, mirrors no port code) ----------------
class VgaModel:
    def __init__(self):
        self.planes = [bytearray(0x10000) for _ in range(4)]
        self.latch = [0, 0, 0, 0]
        self.seq = bytearray(8); self.gc = bytearray(9); self.crtc = bytearray(0x19); self.attr = bytearray(0x15)
        self.si = self.gi = self.ci = self.ai = 0; self.aflip = False
        self.dac = bytearray(768); self.dacw = 0
        self.set_mode(3)
    def set_mode(self, al):
        if not (al & 0x80):
            for p in self.planes: p[:] = bytes(0x10000)
        self.seq[:] = bytes(8); self.gc[:] = bytes(9); self.crtc[:] = bytes(0x19)
        self.seq[2] = 0xf; self.gc[8] = 0xff; self.crtc[0x13] = 0x28
        self.seq[4] = 0x0e if (al & 0x7f) == 0x13 else 0x02
    def out(self, port, v, size):
        if size == 2: self.out(port, v & 0xff, 1); self.out(port + 1, (v >> 8) & 0xff, 1); return
        v &= 0xff
        if port == 0x3c4: self.si = v & 7
        elif port == 0x3c5: self.seq[self.si] = v
        elif port == 0x3ce: self.gi = v & 0xf
        elif port == 0x3cf:
            if self.gi <= 8: self.gc[self.gi] = v
        elif port == 0x3d4: self.ci = v & 0x1f
        elif port == 0x3d5:
            if self.ci < 0x19: self.crtc[self.ci] = v
        elif port == 0x3c0:
            if not self.aflip: self.ai = v & 0x3f
            elif (self.ai & 0x1f) < 0x15: self.attr[self.ai & 0x1f] = v
            self.aflip = not self.aflip
        elif port == 0x3c8: self.dacw = v * 3
        elif port == 0x3c9: self.dac[self.dacw % 768] = v & 0x3f; self.dacw += 1
    def inp(self, port):
        if port == 0x3c5: return self.seq[self.si]
        if port == 0x3cf: return self.gc[self.gi] if self.gi <= 8 else 0
        if port == 0x3d5: return self.crtc[self.ci] if self.ci < 0x19 else 0
        return 0
    def chain4(self): return (self.seq[4] & 8) != 0
    def write8(self, off, v):
        if self.chain4(): self.planes[off & 3][off & ~3] = v; return
        mode = self.gc[5] & 3; mask = self.seq[2] & 0xf
        if mode == 1:
            for p in range(4):
                if mask & (1 << p): self.planes[p][off] = self.latch[p]
            return
        if mode != 0 or self.gc[1] or (self.gc[3] & 0x1f): raise Exception('VGA: write mode %d sr %x rot %x' % (mode, self.gc[1], self.gc[3]))
        bm = self.gc[8]
        for p in range(4):
            if mask & (1 << p): self.planes[p][off] = v if bm == 0xff else ((v & bm) | (self.latch[p] & ~bm)) & 0xff
    def read8(self, off):
        if self.chain4(): return self.planes[off & 3][off & ~3]
        for p in range(4): self.latch[p] = self.planes[p][off]
        return self.planes[self.gc[4] & 3][off]
    def display(self):
        start = (self.crtc[0xc] << 8) | self.crtc[0xd]
        out = bytearray(64000)
        if self.chain4():
            for i in range(64000):
                a = (start * 4 + i) & 0xffff; out[i] = self.planes[a & 3][a & ~3]
            return out
        stride = self.crtc[0x13] * 2
        for y in range(200):
            row = start + y * stride
            for x in range(320): out[y * 320 + x] = self.planes[x & 3][(row + (x >> 2)) & 0xffff]
        return out
vga = VgaModel() if args.vga else None

# ---------------- in-game SVGA model (--svga; dev oracle, mirrors no port code) ----------------
class SvgaModel:
    def __init__(self):
        self.vram = bytearray(0x200000); self.cur = 0
        self.dac = bytearray(768); self.dacw = 0
        if args.vram:
            v = open(args.vram, 'rb').read()
            self.vram[:len(v)] = v
        self.cur = struct.unpack('<H', mu.mem_read(live(0x1e6652), 2))[0]
        if self.cur == 0xffff: self.cur = 0
        rd = lambda a: struct.unpack('<I', mu.mem_read(live(a), 4))[0]
        if args.svgaseed:  # SHOWN,BACK DOSBox frames (RGB mapped to the first DAC index of the colour)
            for pre, page in zip(args.svgaseed.split(','), (rd(0x131369), rd(0x131365))):
                rgb = open(pre + '.rgb', 'rb').read(); dac_ = open(pre + '.dac', 'rb').read()
                inv = {}
                for i in range(255, -1, -1):
                    inv[tuple(((dac_[i * 3 + c] & 63) * 255 + 31) // 63 for c in range(3))] = i
                self.vram[page << 16:(page << 16) + 256000] = bytes(inv[tuple(rgb[j * 3:j * 3 + 3])] for j in range(256000))
        # the DAC before the first upload: the fade state 0x1fb7dc (current value 9.7 fixed point)
        fs_ = mu.mem_read(live(0x1fb7dc), 256 * 12)
        self.dac = bytearray((struct.unpack_from('<H', fs_, i * 12 + c * 2)[0] >> 7) & 0x3f for i in range(256) for c in range(3))
        mu.mem_write(0xa0000, bytes(self.vram[self.cur << 16:(self.cur + 1) << 16]))
    def flush(self):
        self.vram[self.cur << 16:(self.cur + 1) << 16] = mu.mem_read(0xa0000, 0x10000)
    def bank(self, b):
        if b == self.cur: return
        self.flush(); self.cur = b
        mu.mem_write(0xa0000, bytes(self.vram[b << 16:(b + 1) << 16]))
    def display(self):
        self.flush()
        page = struct.unpack('<I', mu.mem_read(live(0x131369), 4))[0] << 16
        return bytes(self.vram[page:page + 640 * 400])
    def snap(self, path):
        open(path, 'wb').write(self.display() + bytes(self.dac))
    def out(self, port, v, size):
        if size == 2: self.out(port, v & 0xff, 1); self.out(port + 1, (v >> 8) & 0xff, 1); return
        if port == 0x3c8: self.dacw = (v & 0xff) * 3
        elif port == 0x3c9: self.dac[self.dacw % 768] = v & 0x3f; self.dacw += 1
svga = SvgaModel() if args.svga else None
if svga:
    def mkssnap(a, n):
        seen = [0]
        def h(uc, addr, size, ud):
            if dup(addr): return
            seen[0] += 1
            if seen[0] != n: return
            open('%s.svga_%x_%d.bin' % (args.out, a, n), 'wb').write(svga.display() + bytes(svga.dac))
            L('SVGASNAP %x#%d tick %d page %x' % (a, n, ticks[0], svga.cur))
        return h
    for x in args.svgasnap.split(','):
        if x:
            a, _, n = x.partition('#'); a = int(a, 16)
            mu.hook_add(UC_HOOK_CODE, mkssnap(a, int(n or 1)), None, live(a), live(a))
vga_writers = collections.Counter()
# with --svga and --vga together (a level that switches between SVGA and VGA, Game Control): the model of the active mode
# answers the 0xa0000 window; INT 10h AH=0 (mode 13h etc.) makes VGA active, VBE 4F02 SVGA
vga_on = [vga is not None and (svga is None or args.vgainit is not None)]  # with both models: --vgainit = the run starts in VGA mode
def hook_vga_write(uc, access, addr, size, value, ud):
    if not vga_on[0]: return
    vga_writers[('mem', stat(mu.reg_read(UC_X86_REG_EIP)))] += 1
    for i in range(size): vga.write8(addr - 0xa0000 + i, (value >> (8 * i)) & 0xff)
def hook_vga_read(uc, access, addr, size, value, ud):
    if not vga_on[0]: return
    vga_writers[('read', stat(mu.reg_read(UC_X86_REG_EIP)))] += 1
    mu.mem_write(addr, bytes(vga.read8(addr - 0xa0000 + i) for i in range(size)))
if vga:
    mu.hook_add(UC_HOOK_MEM_WRITE, hook_vga_write, None, 0xa0000, 0xaffff)
    mu.hook_add(UC_HOOK_MEM_READ, hook_vga_read, None, 0xa0000, 0xaffff)
    def mkvsnap(a, n):
        seen = [0]  # executions of ADDR counted by this hook
        def h(uc, addr, size, ud):
            if dup(addr): return
            seen[0] += 1
            if seen[0] != n: return
            open('%s.vga_%x_%d.bin' % (args.out, a, n), 'wb').write(bytes(vga.display()) + bytes(vga.dac))
            L('VGASNAP %x#%d tick %d start %x' % (a, n, ticks[0], (vga.crtc[0xc] << 8) | vga.crtc[0xd]))
        return h
    for x in args.vgasnap.split(','):
        if x:
            a, _, n = x.partition('#'); a = int(a, 16)
            mu.hook_add(UC_HOOK_CODE, mkvsnap(a, int(n or 1)), None, live(a), live(a))
    def vgastate():
        v = vga
        return (b''.join(bytes(p) for p in v.planes) + bytes(v.seq) + bytes(v.gc) + bytes(v.crtc) + bytes(v.attr)
                + bytes([v.mode if hasattr(v, 'mode') else 0]) + bytes(v.dac))
    if args.vgainit:
        raw = open(args.vgainit, 'rb').read(); o_ = 0
        for p in vga.planes: p[:] = raw[o_:o_ + 0x10000]; o_ += 0x10000
        for arr in (vga.seq, vga.gc, vga.crtc, vga.attr): arr[:] = raw[o_:o_ + len(arr)]; o_ += len(arr)
        o_ += 1
        vga.dac[:] = raw[o_:o_ + 768]
    def mkvdump(a, n):
        seen = [0]
        def h(uc, addr, size, ud):
            seen[0] += 1
            if seen[0] != n: return
            open('%s.vgastate_%x_%d.bin' % (args.out, a, n), 'wb').write(vgastate())
            L('VGADUMP %x#%d tick %d' % (a, n, ticks[0]))
        return h
    for x in args.vgadump.split(','):
        if x:
            a, _, n = x.partition('#'); a = int(a, 16)
            mu.hook_add(UC_HOOK_CODE, mkvdump(a, int(n or 1)), None, live(a), live(a))
    jv_want = set(tuple(int(v, 0) for v in x.split(':')) for x in args.jvsnap.split(',') if x)
    def hook_jvsnap(uc, addr, size, ud):
        rd = lambda a: struct.unpack('<I', mu.mem_read(live(a), 4))[0]
        k = (rd(0x10cc39), rd(0x1e0f98))
        if k in jv_want:
            jv_want.discard(k)
            open('%s.jv_%d_%d.bin' % (args.out, k[0], k[1]), 'wb').write(bytes(vga.display()) + bytes(vga.dac))
            L('JVSNAP scene %d frame %d tick %d' % (k[0], k[1], ticks[0]))
    if jv_want: mu.hook_add(UC_HOOK_CODE, hook_jvsnap, None, live(0x20fa3), live(0x20fa3))
mu.hook_add(UC_HOOK_INTR, hook_intr)
mu.hook_add(UC_HOOK_INSN, hook_in, None, 1, 0, UC_X86_INS_IN)
mu.hook_add(UC_HOOK_INSN, hook_out, None, 1, 0, UC_X86_INS_OUT)

# clock() at main (RNG seed): FUN_0001185d returns ticks since startup in EDX
NA = HI - LO
attr = np.full(NA, 0xffffffff, dtype=np.uint32) if args.attr else None
def hook_write(uc, access, addr, size, value, ud):
    if LO <= addr < HI: attr[addr - LO:addr - LO + size] = mu.reg_read(UC_X86_REG_EIP)
if args.attr: mu.hook_add(UC_HOOK_MEM_WRITE, hook_write)
blocks = collections.Counter()
def hook_block(uc, addr, size, ud): blocks[addr] += 1
if args.blocks: mu.hook_add(UC_HOOK_BLOCK, hook_block)
def mkwatch(a):
    def h(uc, addr, size, ud):
        if dup(addr): return
        L('WATCH %x tick %d' % (a, ticks[0]), ' '.join('%s=%x' % (n, mu.reg_read(rg)) for n, rg in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP))), 'stack', stackstr(24), 'raw', ' '.join('%x' % v for v in struct.unpack('<16I', bytes(mu.mem_read(mu.reg_read(UC_X86_REG_ESP), 64)))))
    return h
for x in args.watch.split(','):
    if x: a = int(x, 16); mu.hook_add(UC_HOOK_CODE, mkwatch(a), None, live(a), live(a))
snapped = set()
def mksnap(a):
    def h(uc, addr, size, ud):
        if dup(addr): return
        if a in snapped: return
        snapped.add(a)
        open('%s.snap_%x.bin' % (args.out, a), 'wb').write(bytes(mu.mem_read(LO, NA)))
        L('SNAP %x tick %d' % (a, ticks[0]))
    return h
for x in args.snap.split(','):
    if x: a = int(x, 16); mu.hook_add(UC_HOOK_CODE, mksnap(a), None, live(a), live(a))
def mksnapn(a, n):
    seen = [0]
    def h(uc, addr, size, ud):
        if dup(addr): return
        seen[0] += 1
        if seen[0] != n: return
        open('%s.snap_%x_%d.bin' % (args.out, a, n), 'wb').write(bytes(mu.mem_read(LO, NA)))
        L('SNAPN %x#%d tick %d' % (a, n, ticks[0]))
    return h
for x in args.snapn.split(','):
    if x:
        a, _, n = x.partition('#'); a = int(a, 16)
        mu.hook_add(UC_HOOK_CODE, mksnapn(a, int(n or 1)), None, live(a), live(a))
head_want = set(int(x) for x in args.headsnaps.split(',') if x)
svga_want = set()
for x in args.svgaheads.split(','):
    if '-' in x:
        x, _, st_ = x.partition(':'); a_, b_ = x.split('-'); svga_want.update(range(int(a_), int(b_) + 1, int(st_ or 1)))
    elif x: svga_want.add(int(x))
head_hits = [0]
import hashlib
def active_shot():
    # 1 byte (0 = SVGA 640x400, 1 = VGA 320x200) + the displayed picture + the DAC of the active mode
    if vga is not None and vga_on[0]: return b'\x01' + bytes(vga.display()) + bytes(vga.dac)
    return b'\x00' + svga.display() + bytes(svga.dac)
shot_want = set(int(x) for x in args.shots.split(',') if x)
fh_file = open('%s.framehash.txt' % args.out, 'w') if args.framehash else None
def hook_headsnap(uc, addr, size, ud):
    if dup(addr): return  # a stop at the loop head for loop-head events re-runs the hooks when it resumes
    n = head_hits[0]; head_hits[0] += 1
    if fh_file and (svga or vga):
        fh_file.write('%d %s\n' % (n, hashlib.sha1(active_shot()[1:]).hexdigest())); fh_file.flush()
    if n in head_want:
        head_want.discard(n)
        open('%s.head_%d.bin' % (args.out, n), 'wb').write(bytes(mu.mem_read(LO, NA)))
        if svga: svga.snap('%s.svga_%d.bin' % (args.out, n))
    elif svga and n in svga_want:
        svga.snap('%s.svga_%d.bin' % (args.out, n))
    if n in shot_want:
        open('%s.shot_%d.bin' % (args.out, n), 'wb').write(active_shot())
        L('SHOT %d tick %d mode %s' % (n, ticks[0], 'VGA' if (vga is not None and vga_on[0]) else 'SVGA'))
if head_want or svga_want or fh_file or shot_want: mu.hook_add(UC_HOOK_CODE, hook_headsnap, None, live(0x14741), live(0x14741))
code_writes = collections.OrderedDict()
def hook_codewrite(uc, access, addr, size, value, ud):
    k = (stat(addr), size)
    if k not in code_writes: code_writes[k] = []
    if len(code_writes[k]) < 3: code_writes[k].append((hex(stat(mu.reg_read(UC_X86_REG_EIP))), hex(value)))
mu.hook_add(UC_HOOK_MEM_WRITE, hook_codewrite, None, 0x21f000, 0x2ce000 - 1)
def hook_bad(uc, access, addr, size, value, ud):
    L('BAD access', access, hex(addr), 'pc', hex(stat(mu.reg_read(UC_X86_REG_EIP)))); return False
mu.hook_add(UC_HOOK_MEM_INVALID, hook_bad)
# clock(): the run-time's clock() (FUN_0001185d wraps it) is answered by --clock at the seed call
def hook_clock(uc, addr, size, ud):
    pass

# ---------------- Miles AIL API (not emulated: audio driver) ----------------
# cdecl entry points the game's sound module calls (list from emu_call.py); return a fake handle
# for allocators, 0 otherwise. The game's 70 Hz callback 0x6e84c is driven by the harness once
# the game has registered it (AIL_register_timer); see tick().
AIL = [0x9f909, 0x9fa85, 0x9fb18, 0xa0372, 0xa05c6, 0xa06b2, 0xa0790, 0xa092e, 0xa0c42, 0xa0e8d, 0xa1071,
       0xa10de, 0xa1251, 0xa12d3, 0xa1355, 0xa149c, 0xa1509, 0xa157f, 0xa15f5, 0xa166b, 0xa16e1, 0xa1b5a,
       0xa1ea7, 0xa1f8c, 0xa2091, 0xa2263, 0xa277e, 0xa29bd, 0xa2aa2, 0xa2b0f, 0xa2c08, 0xa2c75, 0xa2d4f,
       0xa2e3e, 0xa32ca, 0xa351e, 0xa3d39, 0xa3e9c]
# [obs] values the game stored (boot level_load-entry capture): DIG 0x19f1b8 at 0x1e4888, MDI
# 0x19f430 at 0x1e4890, timer 8 at 0x1e488c, divisor 0x174e at 0x1e4894, sequence 0x404040
AIL_RET = {0xa29bd: 0x404040, 0xa351e: 2, 0xa0372: 8, 0xa06b2: 0x174e, 0xa0e8d: 0x84c100}
AIL_OUT = {0xa0c42: 0x19f1b8, 0xa277e: 0x19f430}  # *arg0 = driver handle, result 0 = success
ail_calls = []
import json as _json
ail_script = _json.load(open(args.ail_returns)) if args.ail_returns else None
ail_pos = [0]
ail_desync = []
audio = {'t0': 0, 'rate': 22050}
def mkail(a):
    def h(uc, addr, size, ud):
        esp = mu.reg_read(UC_X86_REG_ESP)
        st = struct.unpack('<6I', mu.mem_read(esp, 24))
        ail_calls.append((hex(a), [hex(x) for x in st[1:5]], ticks[0]))
        if args.trace: L('AIL %x args %s from %x' % (a, ' '.join(hex(x) for x in st[1:5]), stat(st[0])))
        for x in st[1:5]:
            pass
        if a in (0xa0c42, 0xa277e) and ail_handle[0] is None: ail_handle[0] = newhandle(); handles[ail_handle[0]] = [b'', 0, 'AIL driver file']; L('AIL holds DOS handle', ail_handle[0])
        if a == 0x9fa85 and ail_handle[0] is not None: handles.pop(ail_handle[0], None); L('AIL releases DOS handle', ail_handle[0]); ail_handle[0] = None
        if a == 0xa0790: timer_on[0] = True; L('AIL_start_timer: 70 Hz callback on at tick', ticks[0])
        mu.reg_write(UC_X86_REG_ESP, esp + 4)
        if a in AIL_OUT: mu.mem_write(st[1], struct.pack('<I', AIL_OUT[a]))
        ret = AIL_RET.get(a, 0)
        if ail_script is not None and a in (0xa0e8d, 0xa16e1):
            kind = 0 if a == 0xa0e8d else 1
            if ail_pos[0] < len(ail_script) and ail_script[ail_pos[0]][0] == kind:
                ret = ail_script[ail_pos[0]][1]
                ail_pos[0] += 1
            else:
                ail_desync.append((ail_pos[0], kind, ticks[0]))
                if len(ail_desync) == 1: L('AIL answer script out of step at call', ail_pos[0], 'kind', kind, 'tick', ticks[0])
        # streamed audio (JV player): the sample position advances with time (rate/70 bytes per
        # tick from the last start or buffer load) [model]
        if a in (0xa1355, 0xa1f8c): audio['t0'] = ticks[0]
        if a == 0xa1509: audio['rate'] = st[2]
        if a == 0xa2091: ret = (ticks[0] - audio['t0']) * audio['rate'] // 70
        if a == 0xa1ea7: ret = 0  # a buffer is always ready
        mu.reg_write(UC_X86_REG_EAX, ret & 0xffffffff)
        mu.reg_write(UC_X86_REG_EIP, st[0])
    return h
for a in AIL: mu.hook_add(UC_HOOK_CODE, mkail(a), None, live(a), live(a))
timer_on = [False]
ail_handle = [None]  # [obs] a DOS handle stays open while AIL drivers are installed (6 at level start)

# ---------------- interrupts delivered by the harness ----------------
MAGIC = 0x8f8000
mu.mem_write(MAGIC, b'\xf4')
isr = [None]
def run_sub(entry, regs=None, iret=False, far=False):
    saved = [(c, mu.reg_read(c)) for c in (UC_X86_REG_EAX, UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_EDX, UC_X86_REG_ESI, UC_X86_REG_EDI, UC_X86_REG_EBP, UC_X86_REG_ESP, UC_X86_REG_EFLAGS, UC_X86_REG_EIP, UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_FS, UC_X86_REG_GS)]
    esp = mu.reg_read(UC_X86_REG_ESP)
    if iret:  # interrupt frame: EIP, CS, EFLAGS
        esp -= 12; mu.mem_write(esp, struct.pack('<III', MAGIC, 0x160, mu.reg_read(UC_X86_REG_EFLAGS)))
    elif far:
        esp -= 8; mu.mem_write(esp, struct.pack('<II', MAGIC, 0x160))
    else:
        esp -= 4; mu.mem_write(esp, struct.pack('<I', MAGIC))
    mu.reg_write(UC_X86_REG_ESP, esp)
    for k, v in (regs or {}).items(): mu.reg_write(k, v)
    mu.emu_start(entry, MAGIC, count=50_000_000)
    for c, v in saved: mu.reg_write(c, v)
def tick():
    ticks[0] += 1
    if timer_on[0] and (mu.reg_read(UC_X86_REG_EFLAGS) & 0x200):
        run_sub(live(0x6e84c))
    deliver()

# input script
events = []
for e in args.script.split(';'):
    if not e: continue
    when, kind, val = e.split(':', 2)
    events.append([when, kind, val, False])
hits = collections.Counter()
want_deliver = [False]
skip_hit = [None]
def mkhit(a):
    def h(uc, addr, size, ud):
        if skip_hit[0] == addr: skip_hit[0] = None; return  # the restart after the stop below
        if dup(addr): return
        hits[a] += 1
        # --swapticks: no regular ticks deliver the events, so an event due at this hit stops here
        # (before the instruction) and the harness delivers it
        if args.swapticks is not None and any(not ev[3] and ev[0].startswith('@') and due(ev[0]) for ev in events):
            want_deliver[0] = True; skip_hit[0] = addr; mu.emu_stop()
    return h
for ev in events:
    if ev[0].startswith('@'):
        a = int(ev[0][1:].split('#')[0], 16)
        if a not in hits: hits[a] = 0; mu.hook_add(UC_HOOK_CODE, mkhit(a), None, live(a), live(a))
loop_heads = [0]
def hook_loophead(uc, addr, size, ud):
    # events 'L<n>:...' go in at the n-th execution of the loop head 0x14741 (the --entry is the
    # first), before its first instruction, as the DOSBox scenario captures deliver them
    if dup(addr): return
    loop_heads[0] += 1
    if any(not ev[3] and ev[0].startswith('L') and int(ev[0][1:]) <= loop_heads[0] for ev in events):
        lh_pending[0] = True; mu.emu_stop()
lh_pending = [False]
def hook_lhclear(uc, addr, size, ud): lh_skip[0] = False
mu.hook_add(UC_HOOK_CODE, hook_lhclear, None, live(0x14747), live(0x14747))
def loophead_events():
    lh_pending[0] = False
    for ev in events:
        if not ev[3] and ev[0].startswith('L') and int(ev[0][1:]) <= loop_heads[0]:
            ev[3] = True; fire(ev)
def due(when):
    if when.startswith('L'): return False
    if when.startswith('@'):
        a, n = when[1:].split('#'); return hits[int(a, 16)] >= int(n)
    return ticks[0] >= int(when)
pending_release = []
def deliver():
    for sc in list(pending_release):
        key(sc | 0x80); pending_release.remove(sc)
    for ev in events:
        if ev[3] or not due(ev[0]): continue
        ev[3] = True
        fire(ev)
def fire(ev):
    if True:
        if ev[1] in ('make', 'brk'):  # raw scan code, no automatic release
            sc = int(ev[2], 0); key(sc); L('SCAN %x at tick %d' % (sc, ticks[0]))
        elif ev[1] == 'key':
            sc = int(ev[2], 0); key(sc); pending_release.append(sc)
            L('KEY %x at tick %d' % (sc, ticks[0]))
        elif ev[1] == 'poke':  # static ADDR=VALUE[:SIZE] items, ',' separated: memory writes at this moment
            for it in ev[2].split(','):
                a, v = it.split('=')
                v, _, n = v.partition(':')
                mu.mem_write(live(int(a, 16)), int(v, 16).to_bytes(int(n or 1), 'little'))
            L('POKE %s at tick %d' % (ev[2], ticks[0]))
        elif ev[1] == 'mouse':
            ax, bx, cx, dx = (int(v, 0) for v in ev[2].split(','))
            mouse_event(ax, bx, cx, dx)
def key(sc):
    v = PM_VECTORS.get(9)
    if not v: L('key %x dropped: no INT 9 handler' % sc); return
    port60[0] = sc
    run_sub(v[1], iret=True)
def mouse_event(ax, bx, cx, dx):
    mouse['x'], mouse['y'], mouse['b'] = cx, dx, bx
    if mouse['handler'] is None: L('mouse event dropped: no handler'); return
    L('MOUSE ax=%x bx=%x cx=%x dx=%x tick %d' % (ax, bx, cx, dx, ticks[0]))
    run_sub(mouse['handler'], {UC_X86_REG_EAX: ax, UC_X86_REG_EBX: bx, UC_X86_REG_ECX: cx, UC_X86_REG_EDX: dx}, far=True)

stop_hits = [0]
reached = [False]
if stop_n:
    def hook_stop(uc, addr, size, ud):
        if dup(addr): return
        stop_hits[0] += 1
        if stop_hits[0] >= stop_n: reached[0] = True; mu.emu_stop()
    mu.hook_add(UC_HOOK_CODE, hook_stop, None, stop, stop)
    stop = 0  # never reached as an address: the hook stops
if args.ingame:
    PM_VECTORS[9] = (0x160, live(0x6e5c7))
    mouse['handler'] = live(0x11ec3); mouse['mask'] = 0x7f
    timer_on[0] = True
    cwd['D'] = '\\Z'  # [obs] after the boot (docs/re/NOTES.md, Boot)
    handles[5] = [read_file('C:\\Z\\SPRITES.RSC'), 0, 'SPRITES.RSC']
    handles[6] = [b'', 0, 'AIL driver file']; ail_handle[0] = 6

swap_pending = [0]
if args.swapticks is not None:
    swap_armed = [False]
    def hook_swap_entry(uc, addr, size, ud): swap_armed[0] = True
    tickseq = [int(x) for x in args.tickseq.split(',') if x]
    swap_hits = [0]
    def hook_swap_wait(uc, addr, size, ud):
        if swap_armed[0]:
            swap_armed[0] = False
            swap_pending[0] = tickseq[swap_hits[0]] if swap_hits[0] < len(tickseq) else args.swapticks
            swap_hits[0] += 1
            mu.emu_stop()
    def hook_swap_loop(uc, addr, size, ud):
        if (mu.reg_read(UC_X86_REG_EAX) & 0xff) >= mu.mem_read(live(0xfe96a), 1)[0]:
            swap_pending[0] = 1; mu.emu_stop()
    mu.hook_add(UC_HOOK_CODE, hook_swap_entry, None, live(0x816a4), live(0x816a4))
    mu.hook_add(UC_HOOK_CODE, hook_swap_wait, None, live(0x816dc), live(0x816dc))
    mu.hook_add(UC_HOOK_CODE, hook_swap_loop, None, live(0x816f7), live(0x816f7))
    # the VGA swap wait FUN_00081712 (results screen, front end): as the port without a frame
    # environment (src/game/screen.js fn81712), [0xfe96a] = AL + 1 without ticks
    def hook_vga_swap_loop(uc, addr, size, ud):
        al = mu.reg_read(UC_X86_REG_EAX) & 0xff
        if args.vgaswap:  # in-game VGA swap wait: ticks as the SVGA one (--swapticks N, then one per iteration)
            if al >= mu.mem_read(live(0xfe96a), 1)[0]: swap_pending[0] = 1; mu.emu_stop()
            return
        if al >= mu.mem_read(live(0xfe96a), 1)[0]: mu.mem_write(live(0xfe96a), bytes([(al + 1) & 0xff]))
    mu.hook_add(UC_HOOK_CODE, hook_vga_swap_loop, None, live(0x817e9), live(0x817e9))
    if args.vgaswap:
        vsw_armed = [False]
        def hook_vswap_entry(uc, addr, size, ud): vsw_armed[0] = True
        def hook_vswap_wait(uc, addr, size, ud):
            if vsw_armed[0]:
                vsw_armed[0] = False; swap_pending[0] = args.swapticks; mu.emu_stop()
        mu.hook_add(UC_HOOK_CODE, hook_vswap_entry, None, live(0x81712), live(0x81712))
        mu.hook_add(UC_HOOK_CODE, hook_vswap_wait, None, live(0x817cf), live(0x817cf))

# ---------------- run ----------------
# registered last: its stop must come after every other hook at the loop head ran (they skip the
# second call when the emulation resumes there, see dup)
mu.hook_add(UC_HOOK_CODE, hook_loophead, None, live(0x14741), live(0x14741))
pc = start
executed = 0
last_tick_ins = 0
crashinfo = {}
EXC_HANDLERS = {0: 0x647a0, 6: 0x6473d, 0xe: 0x64803, 0xd: 0x64866}
def hook_crash_wait(uc, addr, size, ud):
    if 'text' in crashinfo: return
    base = struct.unpack('<I', bytes(mu.mem_read(live(0x67197), 4)))[0]
    crashinfo['text_base'] = hex(base)
    crashinfo['text'] = bytes(mu.mem_read(base, 8000)).hex()
    crashinfo['code'] = mu.mem_read(live(0xff330), 1)[0]
    crashinfo['eip_word'] = hex(struct.unpack('<I', bytes(mu.mem_read(live(0x6592c), 4)))[0])
    crashinfo['regdump'] = {n: hex(struct.unpack('<I', bytes(mu.mem_read(live(a), 4)))[0]) for n, a in (('eax', 0x671a0), ('ebx', 0x671a4), ('ecx', 0x671a8), ('edx', 0x671ac), ('esi', 0x671b0), ('edi', 0x671b4), ('ebp', 0x671b8), ('esp', 0x671bc))}
    mu.emu_stop()
def fault_snapshot(kind, regs):
    open(args.out + '.fault.bin', 'wb').write(bytes(mu.mem_read(LO, NA)))
    crashinfo['kind'] = kind
    if regs: crashinfo['fault_regs'] = regs
def hook_fatal_entry(uc, addr, size, ud):  # the game's own error JMP (0x646f2: the handler entry without an exception)
    if 'vector' in crashinfo or 'kind' in crashinfo: return
    fault_snapshot('fatal', {n: hex(mu.reg_read(r)) for n, r in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP))})
def hook_low(uc, addr, size, ud):  # a jump into low memory (the real-mode vector table / BIOS data): the code is whatever DOSBox keeps there, the run stops at the landing
    if 'kind' in crashinfo: return
    fault_snapshot('wild', {n: hex(mu.reg_read(r)) for n, r in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP))})
    crashinfo['landing'] = hex(addr)
    mu.emu_stop()
if args.exc:
    mu.hook_add(UC_HOOK_CODE, hook_crash_wait, None, live(0x64c5f), live(0x64c5f))
    mu.hook_add(UC_HOOK_CODE, hook_low, None, 0, 0xfff)
    for fe in (0x64597, 0x645e1, 0x6462b, 0x64675, 0x646b7, 0x646f2): mu.hook_add(UC_HOOK_CODE, hook_fatal_entry, None, live(fe), live(fe))
def deliver_exc(vec, err):
    # a CPU exception of the original: the registers at the fault, the memory at the fault, and the DPMI 32-bit exception frame (return EIP, return CS, error code, EIP, CS,
    # EFLAGS, ESP, SS) on the extender stack; returns the handler's address (None: no handler for this vector)
    eip = mu.reg_read(UC_X86_REG_EIP)
    crashinfo.update({'vector': vec, 'error': err, 'pc': hex(stat(eip)), 'eip': hex(eip),
                      'regs': {n: hex(mu.reg_read(r)) for n, r in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP))},
                      'flags': hex(mu.reg_read(UC_X86_REG_EFLAGS)), 'stack': stackstr(16)})
    fault_snapshot('exception', None)
    if vec not in EXC_HANDLERS: return None
    fesp = mu.reg_read(UC_X86_REG_ESP)
    mu.mem_write(args.exc_esp, struct.pack('<8I', 0, 0, 0, eip, 0x160, mu.reg_read(UC_X86_REG_EFLAGS) & 0xffffffff, fesp, 0x168))
    mu.reg_write(UC_X86_REG_ESP, args.exc_esp)
    return live(EXC_HANDLERS[vec])
while True:
    try:
        mu.emu_start(pc, stop, count=args.tickins)
    except UcError as e:
        eip = mu.reg_read(UC_X86_REG_EIP)
        L('UcError', e, 'pc', hex(stat(eip)))
        if not args.exc or 'vector' in crashinfo: break
        vec = {UC_ERR_INSN_INVALID: 6, UC_ERR_EXCEPTION: 0}.get(e.errno, 0xd if e.errno in (UC_ERR_FETCH_PROT, UC_ERR_READ_PROT, UC_ERR_WRITE_PROT) else 0xe)
        pc = deliver_exc(vec, str(e))
        if pc is None: break
        continue
    except Exception as e:
        L('STOP', e); break
    if pending_exc[0] is not None:  # an exception Unicorn reports as an interrupt hook call (#DE, #UD, #GP, #PF)
        vec, pending_exc[0] = pending_exc[0], None
        L('exception', vec, 'pc', hex(stat(mu.reg_read(UC_X86_REG_EIP))))
        if 'vector' in crashinfo: break
        pc = deliver_exc(vec, 'INT %x' % vec)
        if pc is None: break
        continue
    pc = mu.reg_read(UC_X86_REG_EIP)
    if 'text' in crashinfo: L('fatal error screen reached, code', crashinfo['code']); break
    if crashinfo.get('kind') == 'wild': L('wild jump: landing', crashinfo['landing']); break
    if lh_pending[0]:
        if pc != live(0x14741): raise Exception('loop-head stop at %x' % stat(pc))
        loophead_events(); lh_skip[0] = True
        continue
    executed += args.tickins
    if pc == stop or reached[0]: L('reached stop at tick', ticks[0]); L('AIL answers used', ail_pos[0], 'of', len(ail_script) if ail_script is not None else 0, 'out of step', len(ail_desync)); break
    if args.swapticks is not None:
        while swap_pending[0] > 0: swap_pending[0] -= 1; tick()
        if want_deliver[0]: want_deliver[0] = False; deliver()
    else:
        if want_tick[0]: want_tick[0] = False
        tick()
    if ticks[0] % 500 == 0:
        L('tick', ticks[0], 'pc', hex(stat(pc)), 'stack', stackstr(24))
    if executed >= args.maxins: L('maxins reached at', hex(stat(pc))); break

L('ticks', ticks[0], 'opens', len(opens))
if vga:
    json.dump(sorted(([k[0], hex(k[-1])] + ([hex(k[1])] if k[0] == 'out' else []) + [v] for k, v in vga_writers.items()), key=lambda r: r[1]),
              open(args.out + '.vga.json', 'w'), indent=0)
out = bytes(mu.mem_read(LO, NA))
open(args.out + '.emu.bin', 'wb').write(out)
if attr is not None: np.save(args.out + '.attr.npy', attr)
json.dump({'crash': crashinfo, 'regs': {n: hex(mu.reg_read(r)) for n, r in (('eax', UC_X86_REG_EAX), ('ebx', UC_X86_REG_EBX), ('ecx', UC_X86_REG_ECX), ('edx', UC_X86_REG_EDX), ('esi', UC_X86_REG_ESI), ('edi', UC_X86_REG_EDI), ('ebp', UC_X86_REG_EBP), ('esp', UC_X86_REG_ESP), ('eflags', UC_X86_REG_EFLAGS))},
           'opens': opens, 'dpmi': dpmi_log, 'ticks': ticks[0], 'stdout': [s.decode('latin1') for s in stdout],
           'code_writes': [[hex(a), n, w] for (a, n), w in code_writes.items()],
           'ports': {f'{k[0]}:{k[1]:x}': v for k, v in ports.items()},
           'blocks': {hex(stat(k)): v for k, v in blocks.items()}}, open(args.out + '.emu.json', 'w'), indent=0)
if args.entry and not args.expect:
    sys.exit(0)
exp = np.frombuffer(open(args.expect or os.path.join(capdir, 'call0.out.bin'), 'rb').read(), dtype=np.uint8)
a = np.frombuffer(out, dtype=np.uint8)
L('diff bytes vs', args.expect or 'boot level_load-entry capture:', int(np.sum(a != exp)))
