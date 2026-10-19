#!/usr/bin/env python3
"""Repair a run capture made by capture_run.py before the duplicate-loop-head fix: a mouse
interrupt taken right at the paused loop head (a move; button events come after the loop head
instruction) stopped at the handler 0x11ec3 and then at the
same loop head again, which the old script counted as a pass of its own ([handler, loop head])
and which shifted every later pass and checkpoint by one. Writes NAME_fixed with those entries
merged, checkpoints renumbered (dumps hard-linked) and events.json rebuilt from the ACTIONS
spec (the old script did not save the handler's registers; reconstructed as
capture_scenario.py records them: AX 1 move / 2 press / 4 release, BX buttons, CX/DX = screen
x/y * 4), every event marked as reconstructed.

Usage: fix_run_duplicates.py NAME ACTIONS.json"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z

HANDLER = '0x11ec3'


def main():
    name, spec = sys.argv[1], sys.argv[2]
    src = os.path.join(z.ROOT, 'local/captures/runs', name)
    dst = src + '_fixed'
    os.makedirs(dst, exist_ok=True)
    schedule = json.load(open(os.path.join(src, 'schedule.json')))
    index = json.load(open(os.path.join(src, 'index.json')))
    actions = {int(k): v for k, v in json.load(open(spec)).items()}
    out = []
    old_to_new = {0: 0}  # old loop-head index -> real loop-head index
    dup_at = []  # real passes whose start took a handler call
    for i, entry in enumerate(schedule):
        if [x[0] for x in entry] == [HANDLER, '0x14741']:
            dup_at.append(len(out))
        else:
            if entry[0][0] == HANDLER:  # a button event: taken after the loop head instruction
                dup_at.append(len(out))
            out.append(entry)
        old_to_new[i + 1] = len(out)
    # actions were applied at old loop head k (after p += 1), i.e. at real loop head old_to_new[k]
    events = []
    x = y = 0
    btn = 0
    for k in sorted(actions):
        for a in actions[k]:
            if a[0] == 'move':
                x, y, ax = a[1], a[2], 1
            elif a[0] == 'press':
                btn, ax = 1, 2
            elif a[0] == 'release':
                btn, ax = 0, 4
            else:
                raise SystemExit('unsupported action %r' % (a,))
            events.append({'pass': old_to_new[k], 'ax': ax, 'bx': btn, 'cx': x * 4, 'dx': y * 4, 'reconstructed': True})
    if sorted(e['pass'] for e in events) != sorted(dup_at):
        raise SystemExit('handler stops %r do not match the actions %r' % (dup_at, [e['pass'] for e in events]))
    cps = {}
    for k, h in index['checkpoints'].items():
        n = old_to_new[int(k)]
        if n in cps:
            continue  # the duplicate loop head: same state
        cps[n] = h
        tgt = os.path.join(dst, 'dump%d.bin' % n)
        if not os.path.exists(tgt):
            os.link(os.path.join(src, 'dump%s.bin' % k), tgt)
    for f in ('start.bin',):
        if not os.path.exists(os.path.join(dst, f)):
            os.link(os.path.join(src, f), os.path.join(dst, f))
    index['checkpoints'] = cps
    index['passes'] = len(out)
    index['fixed_from'] = name
    json.dump(out, open(os.path.join(dst, 'schedule.json'), 'w'))
    json.dump(events, open(os.path.join(dst, 'events.json'), 'w'), indent=1)
    json.dump(index, open(os.path.join(dst, 'index.json'), 'w'), indent=1)
    # watch hits: renumber the pass
    hits = json.load(open(os.path.join(src, 'watch.json')))
    json.dump([[old_to_new[p] if p in old_to_new else p] + h[1:] for h in hits for p in [h[0]]],
              open(os.path.join(dst, 'watch.json'), 'w'))
    print('passes', len(out), 'events at', dup_at, 'checkpoints', len(cps))


if __name__ == '__main__':
    main()
