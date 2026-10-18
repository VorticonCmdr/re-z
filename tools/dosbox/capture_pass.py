#!/usr/bin/env python3
"""Segment the main-loop pass P of level 1 at every executed CALL in the loop body
(0x14741..0x17d93, except the profiling helpers 0x1b08c/0x47546): full capture-range dump
at the pass start, then sparse diffs at each call site, plus the next loop head.

Usage: capture_pass.py NAME PASS
Output: local/captures/passes/NAME/start.bin (range 0x21f000..0x860000, older captures 0x2ce000..), segments.npz-like
files seg<i>.diff (u32 offset, u32 len, bytes...) and index.json (site, eip, registers).
Scenario: fresh working copy, Scenes Off, New Game, no input. Fresh DOSBox required."""
import hashlib, json, os, re, struct, sys, zlib
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot

LOOP = 0x14741
LO, HI = 0x21f000, 0x860000  # obj1 (code object: profiling names, flags like 0x466a7, draw locals) .. DPMI blocks
SKIP = {0x1b08c, 0x47546}


def wait_stop(since, timeout_ms=15000):
    for _ in range(8):
        r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=%d' % (since, timeout_ms), timeout=timeout_ms / 1000 + 10)
        if r.get('satisfied'):
            return r
    return None


def call_sites():
    out = []
    for l in open(os.path.join(z.ROOT, 'local/le/zed.asm')):
        m = re.match(r'([0-9a-f]{8})  CALL (0x([0-9a-f]+)|.*)', l)
        if m:
            a = int(m.group(1), 16)
            tgt = int(m.group(3), 16) if m.group(3) else None
            if 0x14741 <= a < 0x17d93 and tgt not in SKIP:
                out.append(a)
    return out


def sparse_diff(a, b):
    """list of (offset, bytes) runs where b differs from a (runs merged across 1-byte gaps)"""
    import numpy as np
    A = np.frombuffer(a, np.uint8); B = np.frombuffer(b, np.uint8)
    idx = np.nonzero(A != B)[0]
    runs = []
    if len(idx) == 0:
        return runs
    s = e = int(idx[0])
    for i in idx[1:]:
        i = int(i)
        if i > e + 2:
            runs.append((s, b[s:e + 1])); s = i
        e = i
    runs.append((s, b[s:e + 1]))
    return runs


def main():
    name, P = sys.argv[1], int(sys.argv[2])
    out = os.path.join(z.ROOT, 'local/captures/passes', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    loop_bp = z.bp_add(z.live(LOOP, d))
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    for k in range(P):
        sid = stop['stop_id']; z.req('POST', '/debug/continue'); stop = wait_stop(sid)
    # at loop head of pass P
    start = z.mem(LO, HI - LO)
    open(os.path.join(out, 'start.bin'), 'wb').write(start)
    sites = call_sites()
    ids = [z.bp_add(z.live(a, d))['id'] for a in sites]
    index = {'pass': P, 'deltas': {k: hex(v) for k, v in d.items()}, 'range': [hex(LO), hex(HI)],
             'start_sha256': hashlib.sha256(start).hexdigest(), 'start_regs': stop['registers'], 'segments': []}
    prev = start
    seg = 0
    while True:
        sid = stop['stop_id']; z.req('POST', '/debug/continue'); stop = wait_stop(sid)
        if not stop:
            raise SystemExit('no stop')
        eip = stop['registers']['eip'] - d['obj1']
        cur = z.mem(LO, HI - LO)
        runs = sparse_diff(prev, cur)
        blob = b''.join(struct.pack('<II', o, len(b)) + b for o, b in runs)
        open(os.path.join(out, 'seg%d.diff' % seg), 'wb').write(zlib.compress(blob, 6))
        index['segments'].append({'seg': seg, 'stop_at': hex(eip), 'regs': stop['registers'],
                                  'changed_runs': len(runs), 'changed_bytes': sum(len(b) for _, b in runs),
                                  'sha256': hashlib.sha256(cur).hexdigest()})
        print('seg %3d stop %06x runs %4d bytes %6d' % (seg, eip, len(runs), sum(len(b) for _, b in runs)))
        prev = cur
        seg += 1
        if eip == LOOP:
            break
    json.dump(index, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print('segments', seg)


if __name__ == '__main__':
    main()
