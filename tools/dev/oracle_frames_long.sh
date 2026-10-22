#!/bin/bash
# EXPLORATORY: oracle SVGA runs for the "long" fixtures of tests/unit/frames.test.js. For each level: the
# start state (tools/dev/level_run.mjs L 0 1 0), then tools/oracle/emu_m2.py --svga with the loop heads
# every STEP passes (offset 7) up to the level's strict stop N (docs/STATUS.md levels table; the port
# runs strictly to N). Output OUT/sNN.svga_K.bin; then node tools/dev/mkframes_long.mjs OUT.
# Usage: PY=python-with-unicorn-and-numpy Z_DATA_ROOT=... OUT=dir tools/dev/oracle_frames_long.sh "L:N L:N ..." [STEP=53] [JOBS=4]
set -e
cd "$(dirname "$0")/../.."
: "${PY:?python with unicorn and numpy}" "${OUT:?output directory}"
PLAN=$1; STEP=${2:-53}; JOBS=${3:-4}
mkdir -p "$OUT"
[ -f "$OUT/image.bin" ] || node tools/oracle/build_image.mjs "$OUT/image.bin"
one() {
  L=$1; N=$2; NN=$(printf %02d "$L")
  [ -f "$OUT/start$NN.mem" ] || node tools/dev/level_run.mjs "$L" 0 1 0 "$OUT/start$NN.mem" > /dev/null
  HEADS=$(seq 7 "$STEP" "$N" | paste -sd, -),$N
  # AIL=1: the Miles answers the game's own code received in the port's run (tools/dev/ail_script.mjs) are replayed (--ail-returns)
  AILARG=""
  if [ -n "$AIL" ]; then
    node tools/dev/ail_script.mjs "$L" "$N" "$OUT/ail$NN.json" > /dev/null
    AILARG="--ail-returns $OUT/ail$NN.json"
  fi
  $PY ${ORC:-tools/oracle/emu_m2.py} --image "$OUT/image.bin" --start-mem "$OUT/start$NN.mem" --lo 21f000 --entry 14741 --ingame \
    --swapticks 4 --tickins 2000000 --svga --svgaheads "$HEADS" --framehash $AILARG --stop "14741#$((N + 1))" --out "$OUT/s$NN" > "$OUT/s$NN.log" 2>&1
  echo "level $L done ($N passes)"
}
for item in $PLAN; do
  one "${item%%:*}" "${item##*:}" &
  while [ "$(jobs -r | wc -l)" -ge "$JOBS" ]; do sleep 2; done
done
wait
