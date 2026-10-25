#!/usr/bin/env python3
"""Stop the running level at a main-loop head (static 0x14741) for the crash experiment of docs/re/NOTES.md "Crashes of the original" (item 3: a CALL through a table entry 0xffffffff):
prints the live deltas and the registers of the stop. The experiment itself (set ECX / EIP / ESP, continue, read the text screen and the handler's register dump) is done with the
dosbox MCP tools, then tools/dosbox/crash_read.py saves the evidence. Usage: crash_stop.py   (DOSBox started with bridge_start, the game in a level, see boot.py)"""
import os, sys, time, json
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z

d = z.locate()
print('deltas', json.dumps(d))
head = z.live(0x14741, d)
z.req('POST', '/debug/pause')
time.sleep(0.3)
z.bp_add(head)
z.req('POST', '/debug/continue')
for _ in range(200):
    r = z.regs()
    if r.get('eip') == head or (isinstance(r.get('registers'), dict) and r['registers'].get('eip') == head):
        break
    time.sleep(0.1)
print(json.dumps(z.regs()))
