#!/usr/bin/env python3
"""Quit / pause capture (docs/re/NOTES.md "Leaving a level"): one DOSBox run of idle level 1
(Scenes Off, New Game, no input) up to loop head Q, then the keyboard path out of the level,
recorded so the port can replay it from the run's own loop head Q-1:

  quit   Ctrl+Q at loop head Q, Q/Ctrl released at the first dialog swap, Enter at the fourth
         (released at the fifth); the teardown 0x892cf, the new-game loop head 0x13ae4, the front
         end with the New Game click (as soon as the menu is ready), the level set-up and the new
         level's loop heads 0..2
  esc    as quit, Esc instead of Enter: the CLC path 0x8b480 and loop heads Q+1..Q+3
  pause  P at loop head Q (released at the first pause swap 0x181b0), P again at the sixth
         pause swap (released at 0x18223, where the inkey after that swap leads): 0x18223 and loop heads Q+1..Q+3

From loop head Q-1 on every stop is logged in order in stops.json as
  [static eip, [0xfe96a], [0xfe96d], slot-2 accumulator, [0xf3f13], extra]
at: every main-loop call site (0x14741..0x17d93, as capture_run.py), the loop head, the dialog
and pause sites (DIALOG), the frame waits (vertical retrace waits 0x82445/0x82476/0x814a5),
the menu loop 0x5159c, the dump sites, the INT 9 handler after its IN AL,0x60 (0x6e5d4: extra
= {al, pass [0xf3f78], last: the last logged non-interrupt site}) and the INT 33h callback
0x11ec3 (extra = {ax, bx, cx, dx}). Stops right after an input injection that repeat the stop
the input was injected at (the interrupt is taken at the paused instruction, which then stops
again) carry extra {'repeat': 1}. extra.hs (SAMPLES=1, default) = the playing HSAMPLEs'
[index, status, position] (as capture_run.py SAMPLES). Input injected at a stop is logged as
extra.inject on that stop. Breakpoint stops freeze emulated time, so recording does not change
the run.

Dumps (0x21f000..0x860000, registers in index.json) at the sites in DUMPS (first hit each, the
loop heads by their pass) and the VGA DAC at the new level's loop head 0.

Usage: capture_quit.py VARIANT NAME [Q=120]     Output: local/captures/quit/NAME/.
Fresh DOSBox required (bridge_start)."""
import hashlib, json, os, sys, time
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot
from capture_run import call_sites, wait_stop, LOOP, HANDLER, LO, HI, FE96A, ACC2

KEYIRQ = 0x6e5d4  # INT 9 handler 0x6e5c7 after IN AL,0x60 / CMP AL,0xe0
PASS = 0xf3f78 + 0x1fe000  # live pass counter
MENU = 0x5159c
# frame waits: the retrace waits (entry and RET), the swap waits after their wait loop (SVGA
# 0x816ff, VGA entry 0x81712 and 0x817f1), AIL_delay's retrace loop 0xacad5 (extra n) and RET
FRAMEWAITS = [0x82445, 0x82475, 0x82476, 0x824a6, 0x814a5, 0x814bb, 0x816ff, 0x81712, 0x817f1,
              0xacad5, 0xacb11]
F3F13 = 0xf3f13 + 0x1fe000  # live: the ISR's monotonic tick counter
DIALOG = [0x178a0, 0x178bc, 0x178cf, 0x178d4, 0x17902, 0x17911, 0x17916, 0x1791b, 0x17948,
          0x8b317, 0x8b33a, 0x8b341, 0x8b347, 0x8b355, 0x8b3f4, 0x8b400, 0x8b441, 0x8b448,
          0x8b44e, 0x8b47e, 0x8b480,
          0x180ed, 0x1811a, 0x1814f, 0x181b0, 0x181b6, 0x181ca, 0x181ed, 0x181f2, 0x18223,
          0x892cf, 0x893a6, 0x893ac, 0x893d3, 0x893e5,
          0x81c9b, 0x81d36,  # FUN_00081c84 stops / restarts the level clock ([0x1d5b05])
          0x14360,  # level start: [0x10cbfa] = 0 (a tick counter)
          0x2cee9,  # FUN_0002cebe copies [0xf3f13] to 0x129dac
          0x1811f, 0x18249,  # the pause stops / restarts the level clock
          0x36b1f,  # FUN_00036b19 (step 0x170a2) reads [0x10cbfa]
          # AIL_start_sample, AIL_end_sample, AIL_start/stop/end_sequence (the API wrappers)
          0xa1355, 0xa149c, 0xa2c08, 0xa2c75, 0xa2d4f,
          0x13ae4, 0x5130d, 0x515c6, 0x55e16, 0x56018]  # 0x515c6: the menu's check_hotspots call
DUMPS = {'quit': [0x8b317, 0x8b47e, 0x892cf, 0x17916, 0x13ae4, 0x5130d, MENU, 0x55e16, 0x56018],
         'esc': [0x8b317, 0x8b480],
         'pause': [0x180ed, 0x18223]}
SAMPLES = os.environ.get('SAMPLES', '1') == '1'
HS = 0x84c038  # HSAMPLE records (16 x 0x894)
TT, TT_N = 0x14410c + 0x1fe000, 0x164  # Miles timer table .. PIT period (live)


def wait_stop_long(since, minutes=20):
    # the heavy debugger with many breakpoints runs the loaders slowly: allow long gaps
    for _ in range(minutes * 4):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=15000' % since, timeout=30)
        if r.get('satisfied'):
            return r
    return None


def key_names():
    # DOSBox mapper names -> the set-1 make codes the game must see (checked against the
    # logged AL at 0x6e5d4 by the tests)
    return {'ctrl': ('KBD_leftctrl', 0x1d), 'q': ('KBD_q', 0x10), 'enter': ('KBD_enter', 0x1c),
            'esc': ('KBD_esc', 0x01), 'p': ('KBD_p', 0x19)}


def inject(events):
    """Input while paused: dispatched now, the interrupt is taken when the CPU runs again."""
    z.req('POST', '/input/sequence', {'events': events})
    for _ in range(40):
        s = z.req('GET', '/input/replay/status')
        if not s.get('active'):
            return True
        time.sleep(0.025)
    return False


def keyev(name, pressed):
    return {'key': key_names()[name][0], 'pressed': pressed, 'delay_ms': 0}


def main():
    variant, name = sys.argv[1], sys.argv[2]
    Q = int(sys.argv[3]) if len(sys.argv) > 3 else 120
    assert variant in DUMPS
    out = os.path.join(z.ROOT, 'local/captures/quit', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    assert d['obj1'] == 0x20f000 and d['obj3'] == 0x1fe000, d
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(z.live(LOOP, d))
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    meta = {'variant': variant, 'Q': Q, 'range': [hex(LO), hex(HI)],
            'deltas': {k: hex(v) for k, v in d.items()}, 'dumps': {}, 'keys': key_names(),
            'scenario': 'idle level 1, Scenes Off, New Game, no input before loop head Q'}
    # free run to loop head Q-1 (only the loop-head breakpoint)
    while True:
        p = int.from_bytes(z.mem(PASS, 4), 'little')
        if p == Q - 1:
            break
        assert p < Q - 1, p
        sid = stop['stop_id']
        z.req('POST', '/debug/continue')
        stop = wait_stop(sid)
        assert stop and stop['registers']['eip'] - d['obj1'] == LOOP, stop

    def dump(tag):
        blob = z.mem(LO, HI - LO)
        fn = 'dump_%s.bin' % tag
        open(os.path.join(out, fn), 'wb').write(blob)
        meta['dumps'][tag] = {'file': fn, 'sha256': hashlib.sha256(blob).hexdigest(),
                              'regs': z.regs(), 'stop': len(stops)}
        json.dump(meta, open(os.path.join(out, 'index.json'), 'w'), indent=1)
        print('dump', tag, flush=True)

    stops = []
    dump('lh%d' % (Q - 1))
    sites = set(call_sites()) | set(DIALOG) | set(FRAMEWAITS) | {MENU, KEYIRQ, HANDLER}
    loop_only = set(call_sites()) - set(DIALOG) - set(FRAMEWAITS) - {MENU, KEYIRQ, HANDLER}
    loop_bps = {}
    for a in sorted(sites):
        bp = z.bp_add(z.live(a, d))
        if a in loop_only:
            loop_bps[a] = bp['id']
    dumpsites = set(DUMPS[variant])
    dumped = set()
    hits = {}
    injected_at = None  # (eip) of the stop input was injected at
    last_site = LOOP
    phase = 'level'  # level -> left (after 0x13ae4) -> menu -> newlevel
    newlevel_heads = 0
    menu_ready_at = None
    released = False
    click_step = 0
    after_heads = 0
    done = False
    # stop at loop head Q-1 itself
    first = True
    while not done:
        if first:
            eip = LOOP
            r = stop['registers']
            first = False
        else:
            sid = stop['stop_id']
            z.req('POST', '/debug/continue')
            stop = wait_stop_long(sid)
            if not stop:
                raise SystemExit('no stop after %d stops' % len(stops))
            r = stop['registers']
            eip = r['eip'] - d['obj1']
        t4 = z.mem(FE96A, 4)
        acc = int.from_bytes(z.mem(ACC2, 4), 'little')
        extra = {}
        if eip == KEYIRQ:
            extra = {'al': r['eax'] & 0xff, 'pass': int.from_bytes(z.mem(PASS, 4), 'little'), 'last': hex(last_site)}
        elif eip == HANDLER:
            extra = {k[1:]: r[k] & 0xffff for k in ('eax', 'ebx', 'ecx', 'edx')}
        else:
            if injected_at is not None and eip == injected_at:
                extra['repeat'] = 1
            injected_at = None
            last_site = eip
        if eip not in (KEYIRQ, HANDLER):
            # the Miles timer table: status 0x14410c, accumulators 0x14414c, periods 0x14418c..,
            # PIT period [0x14425a] (places PIT interrupts while the 70 Hz slot is not running)
            extra['tt'] = z.mem(TT, TT_N).hex()
            # the first MIDI sequence record's head (status, pointers, interval counter): where
            # the sequencer state is placed between stops
            extra['sq'] = z.mem(0x404040, 0x40).hex()
        if SAMPLES and eip not in (KEYIRQ, HANDLER):
            hs = z.mem(HS, 16 * 0x894)
            extra['hs'] = [[i, hs[i * 0x894 + 4], int.from_bytes(hs[i * 0x894 + 0x18:i * 0x894 + 0x1c], 'little')]
                           for i in range(16) if hs[i * 0x894 + 4] not in (0, 1)]
        if eip == 0xacad5:
            extra['n'] = int.from_bytes(z.mem(r['esp'] + 4, 4), 'little')
        if eip in (0xa1355, 0xa149c, 0xa2c08, 0xa2c75, 0xa2d4f):
            # the caller (static return address) and the handle argument
            extra['ret'] = hex(int.from_bytes(z.mem(r['esp'], 4), 'little') - d['obj1'])
            extra['arg'] = hex(int.from_bytes(z.mem(r['esp'] + 4, 4), 'little'))
        rec = [hex(eip), t4[0], t4[3], acc, int.from_bytes(z.mem(F3F13, 4), 'little'), extra]
        stops.append(rec)
        if eip in (KEYIRQ, HANDLER) or extra.get('repeat'):
            if eip == KEYIRQ:
                print('  key AL %02x pass %d after %s' % (extra['al'], extra['pass'], extra['last']), flush=True)
            continue
        n = hits[eip] = hits.get(eip, 0) + 1
        ev = []
        # ---- dumps
        if eip == LOOP:
            p = int.from_bytes(z.mem(PASS, 4), 'little')
            if phase == 'level' and p == Q:
                dump('lh%d' % Q)
            elif phase == 'level' and Q < p <= Q + 3:
                dump('lh%d' % p)
                after_heads += 1
                if after_heads == 3:
                    done = True
            elif phase == 'newlevel':
                dump('new%d' % newlevel_heads)
                if newlevel_heads == 0:
                    open(os.path.join(out, 'dac_new0.bin'), 'wb').write(z.read_dac())
                newlevel_heads += 1
                if newlevel_heads == 3:
                    done = True
        elif eip in dumpsites and eip not in dumped:
            dumped.add(eip)
            dump('%x' % eip)
        if eip == 0x13ae4:
            phase = 'left'
        if eip == 0x5130d:
            phase = 'menu'
        if eip == 0x56018:
            phase = 'newlevel'
            for a in sorted(loop_only):  # the main loop again
                loop_bps[a] = z.bp_add(z.live(a, d))['id']
        if eip == 0x892cf:
            # out of the main loop until the new level: its call-site breakpoints only slow the
            # heavy debugger down (none of them is executed in between)
            for a, i in list(loop_bps.items()):
                z.req('DELETE', '/debug/breakpoints', {'id': i})
            loop_bps.clear()
        # ---- input
        if eip == LOOP and phase == 'level' and int.from_bytes(z.mem(PASS, 4), 'little') == Q:
            ev = [keyev('ctrl', True), keyev('q', True)] if variant != 'pause' else [keyev('p', True)]
        if variant in ('quit', 'esc') and eip == 0x8b448:
            k = 'enter' if variant == 'quit' else 'esc'
            if n == 1:
                ev = [keyev('q', False), keyev('ctrl', False)]
            elif n == 4:
                ev = [keyev(k, True)]
            elif n == 5:
                ev = [keyev(k, False)]
        if variant == 'pause' and eip == 0x181b0:
            if n == 1:
                ev = [keyev('p', False)]
            elif n == 6:
                ev = [keyev('p', True)]
        if variant == 'pause' and eip == 0x18223:
            ev = [keyev('p', False)]
        if variant == 'quit' and phase == 'menu' and eip == MENU:
            ready = (z.mem(0xfe974 + 0x1fe000, 1)[0] == 1 and
                     int.from_bytes(z.mem(0x1b10b8 + 0x1fe000 + 0xc, 4), 'little') == 0x54307 + 0x20f000 and
                     int.from_bytes(z.mem(0x1fc3dc + 0x1fe000, 2), 'little') == 0)
            if menu_ready_at is None and ready:
                menu_ready_at = n
                meta['menu_ready_pass'] = n
            if menu_ready_at is not None:
                k = n - menu_ready_at
                if k > 300:
                    raise SystemExit('menu: the New Game click was not taken')
                if k == 0:
                    z.mouse_to(68 * 8, 62 * 8)
                    ev = [{'type': 'mouse_move', 'x_rel': 1, 'y_rel': 0, 'delay_ms': 0}]
                elif k == 1:
                    ev = [{'type': 'mouse_button', 'button': 'left', 'pressed': True, 'delay_ms': 0}]
                elif k == 2:
                    ev = [{'type': 'mouse_button', 'button': 'left', 'pressed': False, 'delay_ms': 0}]
                    released = True
        if variant == 'quit' and eip == 0x55e16 and menu_ready_at is not None and not released:
            # the press already started the game (the menu left its loop): release the button
            ev = [{'type': 'mouse_button', 'button': 'left', 'pressed': False, 'delay_ms': 0}]
            released = True
        if ev:
            ok = inject(ev)
            rec[5]['inject'] = ev
            if not ok:
                rec[5]['inject_pending'] = 1
            injected_at = eip
            print('stop %d %x: inject %r%s' % (len(stops) - 1, eip, ev, '' if ok else ' (pending)'), flush=True)
        if len(stops) % 500 == 0:
            print('stops', len(stops), phase, flush=True)
            json.dump(stops, open(os.path.join(out, 'stops.json'), 'w'))
        if len(stops) > 100000:
            raise SystemExit('too many stops')
    json.dump(stops, open(os.path.join(out, 'stops.json'), 'w'))
    meta['stops_sha256'] = hashlib.sha256(open(os.path.join(out, 'stops.json'), 'rb').read()).hexdigest()
    json.dump(meta, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('done', len(stops), 'stops')


if __name__ == '__main__':
    main()
