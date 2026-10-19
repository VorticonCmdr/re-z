#!/usr/bin/env python3
"""Minimal REST client for the dosbox-automation webserver plus Z-specific helpers.

The DOSBox instance itself is started by the dosbox MCP bridge (bridge_start);
this module only talks to its REST API (default http://127.0.0.1:8386).
Only one owner should drive a live session at a time.
"""
import base64, json, os, sys, time, urllib.request, urllib.error

BASE = os.environ.get('ZDOS_BASE', 'http://127.0.0.1:8386/api/v1')
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

# Static (LE preferred base) -> live linear address deltas, validated per launch by locate().
OBJ1_STATIC = (0x10000, 0xC0000)
OBJ3_STATIC = (0xD0000, 0x203630)
CODE_SEL = 0x160


def req(method, path, body=None, raw=False, timeout=30):
    data = None if body is None else json.dumps(body).encode()
    for attempt in range(40):
        r = urllib.request.Request(BASE + path, data=data, method=method,
                                   headers={'content-type': 'application/json'})
        try:
            with urllib.request.urlopen(r, timeout=timeout) as f:
                b = f.read()
            break
        except urllib.error.HTTPError as e:
            msg = e.read()[:400].decode('latin1')
            # 503 not_pumping: the emulation thread was briefly busy; the server marks it retryable
            if e.code == 503 and '"retryable": true' in msg and attempt < 39:
                time.sleep(0.25)
                continue
            raise RuntimeError('%s %s -> %d %s' % (method, path, e.code, msg))
    return b if raw else json.loads(b or b'{}')


def mem(addr, n):
    out = bytearray()
    while n > 0:
        k = min(n, 65536)
        out += req('GET', '/memory/%d/%d' % (addr, k), raw=True)
        addr += k; n -= k
    return bytes(out)


def scan(pattern, start=0, end=16 << 20):
    return req('POST', '/memory/scan', {'pattern': pattern, 'start': start, 'end': end})['matches']


def wait(**kw):
    kw.setdefault('timeout_ms', 15000)
    return req('POST', '/wait', kw, timeout=kw['timeout_ms'] / 1000 + 10)


def wait_frames(n):
    """Wait until n more frames have been rendered. Robust against breakpoint pauses:
    /wait returns early with 'emulator_stopped' while paused, so re-check the counter."""
    target = status()['frame'] + n
    while True:
        left = target - status()['frame']
        if left <= 0:
            return
        r = wait(**{'for': 'frames', 'count': min(left, 800)})
        if r.get('reason') == 'emulator_stopped':
            time.sleep(0.05)


def type_text(text, cps=200):
    req('POST', '/input/type', {'text': text, 'cps': cps})
    wait_frames(int(len(text) / cps * 70) + 10)


def sequence(events):
    req('POST', '/input/sequence', {'events': events})
    for _ in range(2400):
        s = req('GET', '/input/replay/status')
        if not s.get('active'):
            return s
        time.sleep(0.05)
    raise RuntimeError('input sequence did not finish')


def key(name, hold_ms=80):
    return sequence([{'key': name, 'pressed': True}, {'key': name, 'pressed': False, 'delay_ms': hold_ms}])


def mouse_to(x, y):
    req('POST', '/input/mouse', {'x': x, 'y': y})


def click(button='left', hold_ms=200):
    # a 1-mickey nudge makes the driver fire the move callback before the press
    return sequence([{'type': 'mouse_move', 'x_rel': 1, 'y_rel': 0},
                     {'type': 'mouse_button', 'button': button, 'pressed': True, 'delay_ms': 100},
                     {'type': 'mouse_button', 'button': button, 'pressed': False, 'delay_ms': hold_ms}])


def frame_png():
    return req('GET', '/video/frame?format=png', raw=True)


def regs():
    return req('GET', '/cpu/state')


def status():
    return req('GET', '/status')


# ---------------------------------------------------------------- Z helpers

def _masked_sig(img, sites, va, n=24):
    return ' '.join('??' if va + i in sites else '%02x' % img[va - 0x10000 + i] for i in range(n))


def locate():
    """Find live load addresses of LE objects 1 and 3 by masked signature scan.
    Returns {'obj1': delta, 'obj3': delta}; raises if not found uniquely."""
    flat = open(os.path.join(ROOT, 'local/le/ZED.flat'), 'rb').read()
    fx = json.load(open(os.path.join(ROOT, 'local/le/ZED.fixups.json')))
    sites = set()
    for s, t, o, off in fx:
        for k in range(4 if t != 2 else 2):
            sites.add(s + k)
    res = {}
    for name, va in (('obj1', 0x9EBB0), ('obj3', 0xD0100)):
        m = scan(_masked_sig(flat, sites, va, 24))
        if len(m) != 1:
            raise RuntimeError('signature for %s matched %r' % (name, m))
        res[name] = m[0] - va
    return res


def live(static, deltas):
    if OBJ1_STATIC[0] <= static < OBJ1_STATIC[1]:
        return static + deltas['obj1']
    if OBJ3_STATIC[0] <= static < OBJ3_STATIC[1]:
        return static + deltas['obj3']
    raise ValueError('address %x not in obj1/obj3' % static)


def bp_add(addr_live, segment=CODE_SEL, **kw):
    # segment 0 = plain linear address; required when the breakpoint is created before the
    # program runs in protected mode (the location is resolved at creation time)
    body = {'type': 'execute', 'segment': segment, 'offset': addr_live}
    body.update(kw)
    return req('POST', '/debug/breakpoints', body)


if __name__ == '__main__':
    print(json.dumps(locate()))


def read_dac():
    """Read the 256-entry VGA DAC (6-bit values) via ports 0x3C7/0x3C9.
    The game must be paused so it cannot touch the DAC index mid-read."""
    out = []
    z = sys.modules[__name__]
    for start in range(0, 256, 21):
        n = min(21, 256 - start)
        ops = [{'op': 'port_write', 'port': 0x3C7, 'value': start}]
        ops += [{'op': 'port_read', 'port': 0x3C9} for _ in range(n * 3)]
        r = req('POST', '/batch', {'ops': ops})
        out += [x['value'] for x in r['results'][1:]]
    return bytes(out)


def write(addr, data):
    return req('POST', '/batch', {'ops': [{'op': 'mem_write', 'offset': addr,
                                          'data': base64.b64encode(bytes(data)).decode()}]})


def capture_frame():
    """Returns (width, height, rgb bytes) of the raw (pre-scaler) frame."""
    import struct
    raw = req('GET', '/video/frame?format=raw', raw=True)
    w, h, pitch = struct.unpack_from('<III', raw, 0)
    hdr = len(raw) - h * pitch
    rgb = bytearray(w * h * 3)
    for y in range(h):
        row = raw[hdr + y * pitch: hdr + y * pitch + w * 4]
        rgb[y * w * 3:(y + 1) * w * 3] = bytes(b for i in range(0, w * 4, 4) for b in (row[i + 2], row[i + 1], row[i]))
    return w, h, bytes(rgb)
