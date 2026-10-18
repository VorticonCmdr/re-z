#!/usr/bin/env python3
"""Capture full guest memory at the main-loop head (static 0x14741) for the first N passes
of level 1 after New Game. Output: local/captures/l1_ticks/tick<k>.mem (+ .json registers,
frame RGB, DAC). DOSBox must be freshly started (bridge_start). Inputs: none after the
cutscene Esc presses (which stop as soon as the loop is reached)."""
import hashlib, json, os, struct, sys, time
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LOOP = 0x14741
OUT = os.path.join(z.ROOT, os.environ.get('ZCAP_OUT', 'local/captures/l1_ticks'))


def wait_stop(since, timeout_ms):
    r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
    return r if r.get('satisfied') else None


def dump(k, stop):
    mem = z.mem(0, 16 << 20)
    w, h, rgb = z.capture_frame()
    dac = z.read_dac()
    open(os.path.join(OUT, 'tick%d.mem' % k), 'wb').write(mem)
    open(os.path.join(OUT, 'tick%d.rgb' % k), 'wb').write(rgb)
    open(os.path.join(OUT, 'tick%d.dac' % k), 'wb').write(dac)
    meta = {'tick': k, 'registers': stop['registers'], 'frame': z.status().get('frame'),
            'mem_sha256': hashlib.sha256(mem).hexdigest(), 'rgb_sha256': hashlib.sha256(rgb).hexdigest(),
            'dac_sha256': hashlib.sha256(dac).hexdigest()}
    json.dump(meta, open(os.path.join(OUT, 'tick%d.json' % k), 'w'), indent=1)
    return meta


def main(ticks):
    os.makedirs(OUT, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(z.live(LOOP, d))
    z.req('POST', '/debug/continue')
    # Menu (320x200, cursor = driver/8): Scenes "Off", then New Game. With cutscenes off no
    # key presses are needed after New Game, so nothing is pending when the loop is reached.
    z.mouse_to(267 * 8, 118 * 8)
    z.click()
    z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8)
    z.click()
    stop = wait_stop(sid, 15000) or wait_stop(sid, 15000) or wait_stop(sid, 15000)
    if not stop:
        raise SystemExit('main loop not reached')
    i = 0
    print('reached loop; frame', z.status().get('frame'))
    metas = []
    want = sorted(ticks) if isinstance(ticks, list) else list(range(ticks))
    for k in range(max(want) + 1):
        if k in want:
            metas.append(dump(k, stop))
            print('tick', k, metas[-1]['frame'], metas[-1]['mem_sha256'][:12])
        if k == max(want):
            break
        sid = stop['stop_id']
        z.req('POST', '/debug/continue')
        stop = wait_stop(sid, 10000)
        if not stop:
            raise SystemExit('loop head not hit again')
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    json.dump({'deltas': {k: hex(v) for k, v in d.items()}, 'ticks': metas, 'procedure': 'scenes off + new game, no keys after'},
              open(os.path.join(OUT, 'index.json'), 'w'), indent=1)


if __name__ == '__main__':
    # argument: N (passes 0..N-1) or a comma list of pass numbers, e.g. 0,1,60,61,400,401
    a = sys.argv[1] if len(sys.argv) > 1 else '4'
    main([int(x) for x in a.split(',')] if ',' in a else int(a))
