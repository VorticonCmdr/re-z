#!/bin/sh
# Oracle (tools/oracle/emu_m2.py) from a real DOSBox loop-head dump (capture_scenario.py tick<k>.mem, range 0x2ce000..)
# with the events of a script file, 4 ticks per pass (or --tickseq).  Needs python with unicorn + numpy (ORACLE_PYTHON) and
# an image built by tools/oracle/build_image.mjs (IMAGE).
# usage: [TICKSEQFILE=ticks.txt (tools/dev/tickseq.py)] orun.sh START.mem OUT STOPHEAD SCRIPTFILE HEADSNAPS [extra emu_m2 args]
#   head 1 = the dump's loop head; STOPHEAD = the head to stop at; HEADSNAPS = N,.. writes OUT.head_N.bin at head N + 1
cd "$(dirname "$0")/../.."
PY=${ORACLE_PYTHON:-python3}
IMG=${IMAGE:-local/oracle_image.bin}
START=$1; OUT=$2; STOP=$3; SCRIPT=$4; SNAPS=$5
shift 5
TS=""; [ -n "$TICKSEQFILE" ] && TS=$(cat "$TICKSEQFILE")
$PY tools/oracle/emu_m2.py ${TS:+--tickseq "$TS"} --image "$IMG" --start-mem "$START" --lo 2ce000 --entry 14741 --esp 4015ac --ingame --swapticks 4 \
  --tickins 2000000 --script "$(cat "$SCRIPT")" --headsnaps "$SNAPS" --stop "14741#$STOP" --out "$OUT" "$@" 2>&1 | tail -3
