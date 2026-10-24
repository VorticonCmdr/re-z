#!/usr/bin/env python3
"""Real DOSBox pictures of the in-game dialogs on level 1 (poke-free): the in-game menu (M), the pause sign (P, two animation
frames), the quit confirmation (Ctrl+Q) and Game Control (menu button), each from the loop head of pass START (default 100),
plus the full memory dump of the start state (tick<START>.mem/.rgb/.dac as capture_scenario.py) so the port / the oracle
can start from it.  Frames: dialog_<name>.rgb (640x400 RGB, raw pre-scaler) + .dac (6-bit).
Usage: capture_dialog.py NAME [START]    -> local/captures/dialogs/NAME/    (fresh DOSBox required)
Keys are sent while the emulator runs (the dialogs are modal loops); the game returns to the loop head after each one
(the breakpoint there is the sync point)."""
import hashlib, json, os, sys, time
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z
import boot
from capture_scenario import wait_stop, LOOP, LO, HI


def head_pass(d):
    return int.from_bytes(z.mem(0xf3f78 + d['obj3'], 2), 'little')


def main():
    name = sys.argv[1]
    start = int(sys.argv[2]) if len(sys.argv) > 2 else 100
    out = os.path.join(z.ROOT, 'local/captures/dialogs', name)
    os.makedirs(out, exist_ok=True)
    boot.boot_to_menu()
    d = z.locate()
    loop_live = z.live(LOOP, d)
    z.req('POST', '/debug/pause')
    sid = z.req('GET', '/debug/status')['stop']['stop_id']
    z.bp_add(loop_live)
    z.req('POST', '/debug/continue')
    z.mouse_to(267 * 8, 118 * 8); z.click(); z.wait_frames(30)
    z.mouse_to(68 * 8, 62 * 8); z.click()
    stop = wait_stop(sid)
    if os.environ.get('DUMP0'):  # DUMP0=1: the first head (pass 0) too, so a port session can run the passes up to the dialogs itself (VGA pages)
        mem0 = z.mem(LO, HI - LO)
        open(os.path.join(out, 'tick0.mem'), 'wb').write(mem0)
        w0, h0, rgb0 = z.capture_frame()
        open(os.path.join(out, 'tick0.rgb'), 'wb').write(rgb0)
        open(os.path.join(out, 'tick0.dac'), 'wb').write(z.read_dac())
    while head_pass(d) < start:
        sid = stop['stop_id']; z.req('POST', '/debug/continue'); stop = wait_stop(sid)
    log = {'start_pass': head_pass(d)}

    def dump_start():
        mem = z.mem(LO, HI - LO)
        open(os.path.join(out, 'tick%d.mem' % start), 'wb').write(mem)
        w, h, rgb = z.capture_frame()
        open(os.path.join(out, 'tick%d.rgb' % start), 'wb').write(rgb)
        open(os.path.join(out, 'tick%d.dac' % start), 'wb').write(z.read_dac())
        log['start_mem_sha256'] = hashlib.sha256(mem).hexdigest()

    def dump_head(tag):
        # the full state at the head the next dialog starts from (the menu ran before it: the page history and the 70 Hz phases moved on)
        mem = z.mem(LO, HI - LO)
        open(os.path.join(out, tag + '.mem'), 'wb').write(mem)
        w, h, rgb = z.capture_frame()
        open(os.path.join(out, tag + '.rgb'), 'wb').write(rgb)
        open(os.path.join(out, tag + '.dac'), 'wb').write(z.read_dac())
        log[tag + '_mem_sha256'] = hashlib.sha256(mem).hexdigest()

    def shot(tag):
        """pause, save the raw frame + DAC, resume"""
        z.req('POST', '/debug/pause')
        w, h, rgb = z.capture_frame()
        open(os.path.join(out, 'dialog_%s.rgb' % tag), 'wb').write(rgb)
        open(os.path.join(out, 'dialog_%s.dac' % tag), 'wb').write(z.read_dac())
        log[tag] = {'rgb_sha256': hashlib.sha256(rgb).hexdigest(), 'size': [w, h]}
        z.req('POST', '/debug/continue')

    def key_event(k, pressed):
        z.req('POST', '/input/sequence', {'events': [{'key': k, 'pressed': pressed, 'delay_ms': 0}]})

    def tap(*names, frames=4):
        """key make, a few frames while the game runs (the dialogs poll the key state each frame), key break"""
        for k in names:
            key_event(k, True)
        z.wait_frames(frames)
        for k in reversed(names):
            key_event(k, False)

    def back_at_head():
        """the next stop at the loop head (the shots' pauses are stops too: wait for eip == the loop head)"""
        nonlocal stop
        for _ in range(40):
            last = (z.req('GET', '/debug/status').get('stop') or {}).get('stop_id', 0)
            r = z.req('GET', '/debug/wait?since_stop_id=%d&timeout_ms=5000' % last, timeout=20)
            if r.get('satisfied') and r['registers']['eip'] == loop_live:
                stop = r
                return True
        return False

    dump_start()
    # --- the in-game menu (M): the key is made while paused at the head, so the dialog starts at once
    key_event('KBD_m', True)
    z.req('POST', '/debug/continue')
    z.wait_frames(150)
    shot('menu')
    key_event('KBD_m', False)
    tap('KBD_esc')
    log['menu_closed'] = back_at_head()
    # --- the quit confirmation (Ctrl+Q); done before the pause: a P released right after the unpause leaves the next Ctrl+Q unseen
    log['quit_start_pass'] = head_pass(d)
    dump_head('quithead')
    # one request with both makes (a second /input/sequence while the first waits for the emulator to run answers 409)
    z.req('POST', '/input/sequence', {'events': [{'key': 'KBD_leftctrl', 'pressed': True, 'delay_ms': 0}, {'key': 'KBD_q', 'pressed': True, 'delay_ms': 0}]})
    z.req('POST', '/debug/continue')
    # real time, not frames: the quit box is a static picture and the frame counter only counts changed frames (wait_frames would never return)
    time.sleep(0.4)
    z.req('POST', '/input/sequence', {'events': [{'key': 'KBD_q', 'pressed': False, 'delay_ms': 0}, {'key': 'KBD_leftctrl', 'pressed': False, 'delay_ms': 0}]})
    time.sleep(3)
    shot('quit')
    key_event('KBD_esc', True)
    time.sleep(0.4)
    key_event('KBD_esc', False)
    log['quit_closed'] = back_at_head()
    json.dump(log, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    # --- the pause sign (P): animation frames (the dialog starts at the head of pass pause_start_pass, not at START: the menu ran before it)
    # one more pass first: the Esc release of the quit box may still wait for the emulator to run (a new /input/sequence would answer 409)
    sid_ = stop['stop_id']
    z.req('POST', '/debug/continue')
    stop = wait_stop(sid_)
    log['pause_start_pass'] = head_pass(d)
    dump_head('pausehead')
    key_event('KBD_p', True)
    z.req('POST', '/debug/continue')
    z.wait_frames(4)
    key_event('KBD_p', False)
    z.wait_frames(100)
    shot('pause_a')
    z.wait_frames(18)
    shot('pause_b')
    z.wait_frames(18)
    shot('pause_c')
    json.dump(log, open(os.path.join(out, 'index.json'), 'w'), indent=1)
    z.req('DELETE', '/debug/breakpoints')
    z.req('POST', '/debug/continue')
    print(json.dumps(log, indent=1))


if __name__ == '__main__':
    main()
