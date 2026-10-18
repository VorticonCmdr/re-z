#!/usr/bin/env python3
"""Direct-call reachability from given roots over local/le/zed.asm (indirect calls not followed).
Usage: callgraph.py ROOT[-END] ...   (hex; ROOT-END restricts the root to an address range)"""
import re, sys, json, os, bisect
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
ins = []
fstarts = []
pending = False
for l in open(os.path.join(ROOT, 'local/le/zed.asm')):
    if l.startswith(';---- '):
        pending = True
        continue
    m = re.match(r'([0-9a-f]{8})  (.*)', l)
    if m:
        a = int(m.group(1), 16)
        ins.append((a, m.group(2)))
        if pending:
            fstarts.append(a); pending = False
addrs = [a for a, _ in ins]
idx = {a: i for i, (a, _) in enumerate(ins)}
names = {}
try:
    names = {v: k for k, v in json.load(open(os.path.join(ROOT, 'local/le/named_functions.json'))).items()}
except FileNotFoundError:
    pass

def body(start, end=None):
    """Follow straight-line + jumps within a function body; return (instruction count, call targets).
    Jumps leaving [start, next function start) are treated as tail calls."""
    if end is None:
        j = bisect.bisect_right(fstarts, start)
        end = fstarts[j] if j < len(fstarts) else start + 0x10000
    seen = set(); work = [start]; calls = set(); n = 0
    while work:
        a = work.pop()
        if a in seen or a not in idx:
            continue
        i = idx[a]
        while i < len(ins):
            a, t = ins[i]
            if a in seen or (end and not (start <= a < end)):
                break
            seen.add(a); n += 1
            m = re.match(r'CALL 0x([0-9a-f]+)$', t)
            if m:
                calls.add(int(m.group(1), 16))
            m = re.match(r'J\w+ 0x([0-9a-f]+)$', t)
            if m:
                tg = int(m.group(1), 16)
                if start <= tg < end:
                    work.append(tg)
                else:
                    calls.add(tg)
                if t.startswith('JMP '):
                    break
            if t.startswith('RET') or t.startswith('JMP dword') or t.startswith('IRET'):
                break
            i += 1
    return n, calls, seen

def reach(roots):
    total = 0; done = {}; work = list(roots)
    while work:
        r = work.pop()
        key = r if isinstance(r, tuple) else (r, None)
        if key in done:
            continue
        n, calls, _ = body(*key)
        done[key] = n; total += n
        for c in calls:
            if 0x10000 <= c < 0x9d000:  # stop at the C runtime/library area
                work.append((c, None))
    return total, done

if __name__ == '__main__':
    roots = []
    for a in sys.argv[1:]:
        if '-' in a:
            s, e = (int(x, 16) for x in a.split('-'))
            roots.append((s, e))
        else:
            roots.append((int(a, 16), None))
    total, done = reach(roots)
    print('functions', len(done), 'instructions', total)
    top = sorted(done.items(), key=lambda kv: -kv[1])[:25]
    for (a, e), n in top:
        print('  %06x %6d %s' % (a, n, names.get(a, '')))
