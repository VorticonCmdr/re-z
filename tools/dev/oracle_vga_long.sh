#!/bin/bash
# EXPLORATORY: oracle VGA runs (SVGA Off) for the "long" fixtures of tests/unit/vga.test.js. For each level:
# the port's start state (the first loop head after SVGA Off, Scenes Off and New Game / Replay Level:
# tools/dev/vga_run.mjs with DUMP), then tools/oracle/emu_m2.py --vga --vgaswap --vgainit with the
# displayed picture + DAC after every STEP-th pass (offset 7) up to the level's VGA strict stop N
# (tools/dev/vga_stops.mjs) and the memory at the end. Output OUT/oNN.vga_14741_J.bin (J = passes + 1),
# OUT/oNN.emu.bin; then node tools/dev/mkvga_long.mjs OUT.
# Usage: PY=python-with-unicorn-and-numpy Z_DATA_ROOT=... OUT=dir tools/dev/oracle_vga_long.sh "L:N L:N ..." [STEP=53] [JOBS=4]
set -e
cd "$(dirname "$0")/../.."
: "${PY:?python with unicorn and numpy}" "${OUT:?output directory}"
PLAN=$1; STEP=${2:-53}; JOBS=${3:-4}
mkdir -p "$OUT"
[ -f "$OUT/image.bin" ] || node tools/oracle/build_image.mjs "$OUT/image.bin"
one() {
  L=$1; N=$2; NN=$(printf %02d "$L")
  if [ ! -f "$OUT/start$NN.mem" ]; then
    if [ "$L" = 1 ]; then DUMP="$OUT/start$NN" node tools/dev/vga_run.mjs 0 > /dev/null
    else LEVEL=$L DUMP="$OUT/start$NN" node tools/dev/vga_run.mjs 0 > /dev/null; fi
  fi
  SNAPS=$(for k in $(seq 7 "$STEP" "$N") "$N"; do printf '14741#%d,' $((k + 1)); done)
  $PY ${ORC:-tools/oracle/emu_m2.py} --image "$OUT/image.bin" --vga --vgaswap --vgainit "$OUT/start$NN.vga" --start-mem "$OUT/start$NN.mem" \
    --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --vgasnap "${SNAPS%,}" --framehash --stop "14741#$((N + 1))" \
    --out "$OUT/o$NN" > "$OUT/o$NN.log" 2>&1
  echo "level $L done ($N passes)"
}
for item in $PLAN; do
  one "${item%%:*}" "${item##*:}" &
  while [ "$(jobs -r | wc -l)" -ge "$JOBS" ]; do sleep 2; done
done
wait
