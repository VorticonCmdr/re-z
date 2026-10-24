#!/usr/bin/env python3
"""Reproducible original-game setup: fresh working copy -> DOSBox mounts -> ZED.EXE -> stage.

Usage: boot.py [menu|level1]   (DOSBox must already be started via the MCP bridge_start)

Working copy: local/dosrun/Z is re-copied from game/Z on every run, so the game never
writes into the original install and every run starts from identical files.
"""
import os, shutil, sys, time, hashlib
sys.path.insert(0, os.path.dirname(__file__))
import zdos as z

ROOT = z.ROOT


def fresh_copy():
    dst = os.path.join(ROOT, 'local/dosrun')
    if os.path.exists(dst):
        shutil.rmtree(dst)
    shutil.copytree(os.path.join(ROOT, 'game/Z'), os.path.join(dst, 'Z'))
    if os.environ.get('OPTIONS_SVGA0'):
        # OPTIONS_SVGA0=1: the menu's "SVGA Off" as saved (OPTIONS.CFG byte 196, src/formats/options.js): the level runs in VGA mode (320x200, mode X)
        p = os.path.join(dst, 'Z', 'OPTIONS.CFG')
        b = bytearray(open(p, 'rb').read())
        b[196] = 0
        open(p, 'wb').write(bytes(b))


def shot(name):
    os.makedirs(os.path.join(ROOT, 'local/captures'), exist_ok=True)
    p = os.path.join(ROOT, 'local/captures', name + '.png')
    open(p, 'wb').write(z.frame_png())
    return p


def frame():
    return z.status().get('frame')


def prepare():
    """Fresh working copy, mounts and CPU settings; leaves the DOS prompt at C:\\Z."""
    fresh_copy()
    z.req('POST', '/drive/mount', {'drive': 'C', 'path': os.path.realpath(os.path.join(ROOT, 'local/dosrun')), 'readonly': False})
    z.req('POST', '/drive/mount', {'drive': 'X', 'path': os.path.realpath(os.path.join(ROOT, 'game')), 'readonly': True})
    z.type_text('imgmount d x:\\cd\\z.cue -t iso\n')
    # normal core: execute breakpoints are not honoured mid-block by the dynamic core
    z.type_text('config -set cpu core normal\n')
    z.type_text('config -set cpu cycles fixed 60000\n')
    z.type_text('c:\ncd \\z\n')


def launch():
    # PRELAUNCH_FRAMES=n: n extra frames at the DOS prompt before the game starts. The level's RNG seed is clock() at main (centiseconds of the
    # DOS time of day since the C run-time's start stamp, FUN_000aa0ca): it follows the emulated time of the boot, so a boot that took longer
    # gives another seed (another game: map decor, RNG stream); the same boot sequence gives the same seed every time (docs/re/NOTES.md "Verify phase").
    if os.environ.get('PRELAUNCH_FRAMES'):
        z.wait_frames(int(os.environ['PRELAUNCH_FRAMES']))
    z.type_text('z\n')


def skip_intro():
    # logo + intro videos: skip with Esc until the main menu is up
    z.wait_frames(400)
    for i in range(6):
        z.key('KBD_esc')
        z.wait_frames(150)
    z.wait_frames(200)


def boot_to_menu():
    prepare()
    launch()
    # logo + intro videos: skip with Esc until the main menu is up
    z.wait_frames(400)
    for i in range(6):
        z.key('KBD_esc')
        z.wait_frames(150)
    z.wait_frames(200)
    return shot('menu')


def menu_to_level1():
    # menu runs at 320x200, game cursor = driver position / 8
    z.mouse_to(68 * 8, 62 * 8)
    z.click()
    z.wait_frames(300)
    for i in range(4):
        z.key('KBD_esc')
        z.wait_frames(200)
    z.wait_frames(300)
    return shot('level1_start')


if __name__ == '__main__':
    stage = sys.argv[1] if len(sys.argv) > 1 else 'menu'
    t = time.time()
    print('menu', boot_to_menu(), frame())
    if stage == 'level1':
        print('level1', menu_to_level1(), frame())
    print('deltas', z.locate(), 'elapsed %.1fs' % (time.time() - t))
