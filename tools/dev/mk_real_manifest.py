#!/usr/bin/env python3
"""Writes the committed manifests (numbers and hashes only) of the real DOSBox captures the verify-phase test
tests/unit/realmix.test.js loads: docs/evidence/scenarios/real_mix.json, real_hover.json, real_win1.json, real_endgame.json.
The captures stay in git-ignored local/captures; each manifest holds the sha256 of every artifact used and the recipe.
Usage: mk_real_manifest.py"""
import hashlib, json, os


def build(name, dirpath, files, description, recreate, extra=None):
    out = {}
    for key, rel in files:
        b = open(os.path.join(dirpath, rel), 'rb').read()
        out[key] = {'file': rel, 'sha256': hashlib.sha256(b).hexdigest(), 'bytes': len(b)}
    m = {'description': description, 'artifacts': {'dir': dirpath, 'files': out}, 'recreate': recreate}
    if extra:
        m.update(extra)
    json.dump(m, open('docs/evidence/scenarios/%s.json' % name, 'w'), indent=1)
    print(name, len(out), 'artifacts')


# ---- real_mix: F-keys, selection, radar scroll, move order, the walk to the enemy (stop indexes: see description)
D = 'local/captures/scenarios/v3_mix'
f = [('rgb%d' % k, 'tick%d.rgb' % k) for k in range(101, 115)] + [('mem101', 'tick101.mem'), ('mem196', 'tick196.mem')]
for k in (230, 300, 400, 500, 600, 700, 800, 880):
    f += [('mem%d' % k, 'tick%d.mem' % k), ('rgb%d' % k, 'tick%d.rgb' % k)]
idx = json.load(open(os.path.join(D, 'index.json')))
build('real_mix', D, f,
      'Level 1 in real DOSBox (Scenes Off, New Game): idle to pass 100, F1 F1 F3 F5 F2 F4 (make at pass p, break at p + 1, p = 101..112), then the combat.json actions: select unit 0\'s squad, radar scroll, a move order at the enemy squad. Dumps tick<k>.mem (0x2ce000..0x860000), tick<k>.rgb (640x400 RGB, raw frame) at loop-head stops k. A pointer move makes the loop head stop twice, so the stop index differs from the pass after stop 196: the pass is [0xf3f78] (index.json pass_counter_f3f78): stops 230 / 300 / 400 / 500 / 600 / 700 / 800 / 880 = passes 227 / 297 / 397 / 497 / 597 / 697 / 797 / 877.',
      'python3 tools/dev/mk_v3.py spec.json; (fresh DOSBox via MCP bridge_start) python3 tools/dosbox/capture_scenario.py v3_mix spec.json (about 15 minutes); python3 tools/dev/mk_real_manifest.py. Two real runs differ only in timers, the Miles / mixer state and sound buffers (docs/re/NOTES.md "Verify phase").',
      {'passes': {str(k): idx['pass_counter_f3f78'][str(k)] for k in (101, 114, 196, 230, 300, 400, 500, 600, 700, 800, 880)}})

# ---- real_hover: the grenade squad poke and the pointer over twelve kinds of target
D = 'local/captures/game/hover_real'
f = []
for k in (149, 206, 263, 320, 377, 434, 491, 548, 605, 662, 699):
    f += [('mem%d' % k, 'tick%d.mem' % k), ('rgb%d' % k, 'tick%d.rgb' % k)]
build('real_hover', D, f,
      'Level 1 in real DOSBox: units 0..5 +0x95 poked to 5 at the first loop head (a grenade squad: POKE=162ee9=5,162fa1=5,163059=5,163111=5,1631c9=5,163281=5), docs/evidence/scenarios/level1/hover.script delivered by pass ([0xf3f78]; the script\'s pointer moves make heads stop twice). Dumps at passes 149 .. 699 (every 57th).',
      'POKE=162ee9=5,162fa1=5,163059=5,163111=5,1631c9=5,163281=5 DUMPS=149,206,263,320,377,434,491,548,605,662,699 SHOTS=0 python3 tools/dosbox/capture_game.py hover_real docs/evidence/scenarios/level1/hover.script 700 (fresh DOSBox, about 5 minutes after the boot); python3 tools/dev/mk_real_manifest.py')

# ---- real_win1: the win1 script's first 3000 passes (two real runs: the first one's 2000 / 3000 dumps, the second one's start / 500 / 1000)
D = 'local/captures/game/win1_both'
f = [('mem%d' % k, 'tick%d.mem' % k) for k in (0, 500, 1000, 2000, 3000)]
build('real_win1', D, f,
      'docs/evidence/scenarios/level1/win1.script (the port\'s scripted win) replayed in real DOSBox: tick0 / 500 / 1000 of run win1_real2, tick2000 / 3000 of run win1_real (symlinks in win1_both; the real runs of one script stay equal outside timers and sound until about pass 1000 and differ later: docs/re/NOTES.md "Verify phase"). The real game does not win with the script (the radar shows the enemy fort red at pass 6000).',
      'DUMPS=0,500,1000 SHOTS=0 python3 tools/dosbox/capture_game.py win1_real2 docs/evidence/scenarios/level1/win1.script 1000 and DUMPS=2000,3000 python3 tools/dosbox/capture_game.py win1_real ... 6000 (fresh DOSBox each; about 35 minutes for the second); mkdir local/captures/game/win1_both and symlink the five tick<k>.mem; python3 tools/dev/mk_real_manifest.py')

# ---- real_endgame: the poked win: results screen and level 2's first loop head
D = 'local/captures/endgame/win1poke2'
f = [('head0', 'head0.mem'), ('end150', 'end_150.rgb'), ('end150dac', 'end_150.dac'), ('next', 'next.mem'), ('hisc', 'HISC.DAT')]
build('real_endgame', D, f,
      'Level 1 in real DOSBox, the oracle\'s win1 poke at the first loop head (162e80=1f0:2,162e82=c0:2: unit 0 on fort 2\'s cell): the fort sequence (168 loop heads), the results screen (end_150.rgb: 320x200 RGB, + DAC), Enter, level 2\'s first loop head (next.mem), and the HISC.DAT the game wrote (360 bytes).',
      'python3 tools/dosbox/capture_endgame.py win1poke2 162e80=1f0:2,162e82=c0:2 KBD_enter (fresh DOSBox, about 5 minutes); python3 tools/dev/mk_real_manifest.py')

# ---- real_lose: the poked defeat: mission report, R, level 1 again
D = 'local/captures/endgame/lose1poke'
f = [('head0', 'head0.mem'), ('end150', 'end_150.rgb'), ('next', 'next.mem')]
build('real_lose', D, f,
      'Level 1 in real DOSBox, the oracle\'s lose1 poke at the first loop head (1635b0=1f0:2,1635b2=450:2,1634fd=0: unit 10 of team 1 on fort 1\'s cell, unit 9 inactive): the defeat after 168 loop heads, the mission report (end_150.rgb: 320x200 RGB), R (retry), level 1\'s first loop head again (next.mem). HISC.DAT stays unchanged.',
      'python3 tools/dosbox/capture_endgame.py lose1poke 1635b0=1f0:2,1635b2=450:2,1634fd=0 KBD_r (fresh DOSBox, about 5 minutes); python3 tools/dev/mk_real_manifest.py')

# ---- real_win2: the win1 script won in real DOSBox (second verify pass: the game is deterministic from its boot; the RNG seed class of the boot decides the game)
D = 'local/captures/game/win1_new'
f = [('mem%d' % k, 'tick%d.mem' % k) for k in (0, 500, 1000, 2000, 3000, 4000, 4100, 4144, 4200, 4250, 4300, 4313)]
f += [('end150', 'end_150.rgb'), ('end150dac', 'end_150.dac'), ('next', 'next.mem'), ('hisc', 'HISC.DAT')]
idx = json.load(open(os.path.join(D, 'index.json')))
build('real_win2', D, f,
      'docs/evidence/scenarios/level1/win1.script (the scripted win of tools/dev/strat.mjs) played in real DOSBox with the events delivered at the loop heads (capture_game.py: the pass is [0xf3f78]): the real game wins level 1 at pass 4313 exactly as the port does (the loop is left after pass 4313; the port\'s level end is the 4314th loop head). Dumps tick<k>.mem (0x2ce000..0x860000) at passes 0 / 500 / 1000 / 2000 / 3000 / 4000 / 4100 / 4144 / 4200 / 4250 / 4300 / 4313, the results screen (end_150.rgb 320x200 RGB + DAC: YOU WON, BATTLE LASTED 0:03:57, UNITS LOST 005, UNITS KILLED 010, SCORE 007612, RANK WARLORD), Enter, level 2\'s first loop head (next.mem) and the HISC.DAT the game wrote. HISC.DAT +0x7c / +0x7e = 4:08 = the shown 3:57 plus the 11 s the real results screen stayed up (the level clock runs).',
      'DUMPS=0,500,1000,2000,3000,4000,4100,4144,4200,4250,4300,4313 SHOTS=500 ENDKEY=KBD_enter python3 tools/dosbox/capture_game.py win1_new docs/evidence/scenarios/level1/win1.script 9000 (fresh DOSBox via MCP bridge_start, mute / headless as the bridge config; about 30 minutes); python3 tools/dev/mk_real_manifest.py',
      {'win_pass': idx['passes'], 'left_loop': idx['left_loop']})

# ---- real_dialogs: the in-game dialogs in SVGA from the heads they started from (second verify pass)
D = 'local/captures/dialogs/dlg5'
f = [('tick100', 'tick100.mem'), ('quithead', 'quithead.mem'), ('pausehead', 'pausehead.mem')]
f += [(n, n + '.rgb') for n in ('dialog_menu', 'dialog_quit', 'dialog_pause_a', 'dialog_pause_b', 'dialog_pause_c')]
idx = json.load(open(os.path.join(D, 'index.json')))
build('real_dialogs', D, f,
      'Level 1 in real DOSBox (SVGA, Scenes Off, New Game): the in-game menu (M) at pass 100, the quit box (Ctrl+Q) at pass 101 and the pause sign (P) at pass 102, each from its own loop-head dump (the dialogs before it moved the page history and the 70 Hz phase on: the first pass-100 comparison of the pause sign differed at the animated building light because the port started the pause at pass 100). dialog_*.rgb = the raw 640x400 frame, taken while the dialog is up.',
      'python3 tools/dosbox/capture_dialog.py dlg5 100 (fresh DOSBox, about 5 minutes); python3 tools/dev/mk_real_manifest.py',
      {'start_passes': {k: idx[k] for k in ('start_pass', 'quit_start_pass', 'pause_start_pass')}})

# ---- real_vgadialogs: the same dialogs with SVGA Off (VGA mode, 320x200)
D = 'local/captures/dialogs/vgadlg'
f = [('tick0', 'tick0.mem'), ('tick100rgb', 'tick100.rgb'), ('quithead', 'quithead.rgb'), ('pausehead', 'pausehead.rgb')]
f += [(n, n + '.rgb') for n in ('dialog_menu', 'dialog_quit', 'dialog_pause_a', 'dialog_pause_b', 'dialog_pause_c')]
f += [(n + 'dac', n + '.dac') for n in ('dialog_menu', 'dialog_quit', 'dialog_pause_a', 'dialog_pause_b', 'dialog_pause_c')] + [('tick100dac', 'tick100.dac'), ('quitheaddac', 'quithead.dac'), ('pauseheaddac', 'pausehead.dac')]
idx = json.load(open(os.path.join(D, 'index.json')))
build('real_vgadialogs', D, f,
      'Level 1 in real DOSBox with SVGA Off (OPTIONS.CFG byte 196 = 0: VGA mode, 320x200): the first loop head (tick0.mem), the displayed frame at passes 100 / 101 / 103 (heads before the menu, the quit box, the pause sign) and the dialogs\' raw 320x200 frames + DAC.',
      'OPTIONS_SVGA0=1 DUMP0=1 python3 tools/dosbox/capture_dialog.py vgadlg 100 (fresh DOSBox, about 5 minutes); python3 tools/dev/mk_real_manifest.py',
      {'start_passes': {k: idx[k] for k in ('start_pass', 'quit_start_pass', 'pause_start_pass')}})
