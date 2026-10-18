#!/usr/bin/env python3
"""Boot segment capture: memory at main() entry (static 0x137b8) and at the start-level
function (0x5637a) after the scripted menu input (intro skips, Scenes Off, New Game).
Also records the RNG seed consumed at 0x1386c (environment input: clock() at startup).
Output: local/captures/calls/boot/call0.{in,out}.bin + call0.json. Fresh DOSBox required."""
import hashlib, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LO, HI = 0x2ce000, 0x860000
D1 = 0x20f000  # obj1 static->live (validated after the first stop by code bytes)


def wait_stop(since, timeout_ms=15000):
    for _ in range(8):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
        if r.get('satisfied'):
            return r
    return None


def main():
    out = os.path.join(z.ROOT, 'local/captures/calls/boot')
    os.makedirs(out, exist_ok=True)
    flat = open(os.path.join(z.ROOT, 'local/le/ZED.flat'), 'rb').read()
    boot.prepare()
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(0x137b8 + D1, segment=0)
    z.req('POST', '/debug/continue')
    boot.launch()
    st = wait_stop(sid)
    assert st and st['registers']['eip'] == 0x137b8 + D1, st
    live_code = z.mem(0x137b8 + D1, 64)
    fx = json.load(open(os.path.join(z.ROOT, 'local/le/ZED.fixups.json')))
    sites = set(s_ + k for s_, t, o, off in fx for k in range(4))
    same = all(live_code[i] == flat[0x137b8 - 0x10000 + i] for i in range(64) if 0x137b8 + i not in sites)
    assert same, 'obj1 not at +0x20f000 (non-relocated bytes differ)'
    regs_in = z.req('GET', '/cpu/state')
    mem_in = z.mem(LO, HI - LO)
    z.req('DELETE', '/debug/breakpoints')
    seed_bp = z.bp_add(0x1386c + D1)
    end_bp = z.bp_add(0x5637a + D1)
    sid = st['stop_id']
    z.req('POST', '/debug/continue')
    st = wait_stop(sid)
    assert st['registers']['eip'] == 0x1386c + D1
    seed = int.from_bytes(z.mem(0xf3cdf + 0x1fe000, 2), 'little')
    clock_dx = st['registers']['edx']
    print('RNG seed at 0x1386c: %04x (EDX %08x)' % (seed, clock_dx))
    z.req('DELETE', '/debug/breakpoints', {'id': seed_bp['id']})
    sid = st['stop_id']
    z.req('POST', '/debug/continue')
    boot.skip_intro()
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    st = wait_stop(sid)
    assert st and st['registers']['eip'] == 0x5637a + D1, st
    regs_out = z.req('GET', '/cpu/state')
    mem_out = z.mem(LO, HI - LO)
    open(os.path.join(out, 'call0.in.bin'), 'wb').write(mem_in)
    open(os.path.join(out, 'call0.out.bin'), 'wb').write(mem_out)
    meta = {'func': '0x137b8', 'until': '0x5637a', 'hit': 0, 'deltas': {'obj1': hex(D1), 'obj3': '0x1fe000'},
            'regs_in': regs_in, 'regs_out': regs_out, 'range': [hex(LO), hex(HI)],
            'environment': {'rng_seed_0x1386c': seed, 'clock_edx': clock_dx},
            'input': 'intro: Esc x6 at 150-frame spacing after 400 frames; menu: Scenes Off (267,118), New Game (68,62)',
            'in_sha256': hashlib.sha256(mem_in).hexdigest(), 'out_sha256': hashlib.sha256(mem_out).hexdigest()}
    json.dump(meta, open(os.path.join(out, 'call0.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('done')


if __name__ == '__main__':
    main()
