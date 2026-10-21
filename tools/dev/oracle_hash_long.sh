#!/bin/bash
# EXPLORATORY: the oracle's per-pass frame hashes (emu_m2.py --framehash: "N sha1" per main-loop head, sha1 of the
# displayed picture + DAC) for the long runs, so that the port's picture can be compared at EVERY pass, not
# only at the sampled loop heads. Same start states as tools/dev/oracle_frames_long.sh (svga) and
# tools/dev/oracle_vga_long.sh (vga) in OUT (their startNN.mem / startNN.vga are reused or made).
# Output OUT/sNN.framehash.txt (svga) or OUT/oNN.framehash.txt (vga); node tools/dev/mkframes_long.mjs /
# mkvga_long.mjs OUT then adds them to the fixtures.
# Usage: PY=... Z_DATA_ROOT=... OUT=dir tools/dev/oracle_hash_long.sh svga|vga "L:N L:N ..." [JOBS=4]
set -e
cd "$(dirname "$0")/../.."
: "${PY:?python with unicorn and numpy}" "${OUT:?output directory}"
MODE=$1; PLAN=$2; JOBS=${3:-4}
mkdir -p "$OUT"
[ -f "$OUT/image.bin" ] || node tools/oracle/build_image.mjs "$OUT/image.bin"
one() {
  L=$1; N=$2; NN=$(printf %02d "$L")
  if [ "$MODE" = svga ]; then
    [ -f "$OUT/start$NN.mem" ] || node tools/dev/level_run.mjs "$L" 0 1 0 "$OUT/start$NN.mem" > /dev/null
    $PY ${ORC:-tools/oracle/emu_m2.py} --image "$OUT/image.bin" --start-mem "$OUT/start$NN.mem" --lo 21f000 --entry 14741 --ingame \
      --swapticks 4 --tickins 2000000 --svga --framehash --stop "14741#$((N + 1))" --out "$OUT/s$NN" > "$OUT/h$NN.log" 2>&1
  else
    if [ ! -f "$OUT/start$NN.mem" ]; then
      if [ "$L" = 1 ]; then DUMP="$OUT/start$NN" node tools/dev/vga_run.mjs 0 > /dev/null
      else LEVEL=$L DUMP="$OUT/start$NN" node tools/dev/vga_run.mjs 0 > /dev/null; fi
    fi
    $PY ${ORC:-tools/oracle/emu_m2.py} --image "$OUT/image.bin" --vga --vgaswap --vgainit "$OUT/start$NN.vga" --start-mem "$OUT/start$NN.mem" \
      --lo 21f000 --entry 14741 --ingame --swapticks 4 --tickins 2000000 --framehash --stop "14741#$((N + 1))" \
      --out "$OUT/o$NN" > "$OUT/h$NN.log" 2>&1
  fi
  echo "$MODE level $L hashed ($N passes)"
}
for item in $PLAN; do
  one "${item%%:*}" "${item##*:}" &
  while [ "$(jobs -r | wc -l)" -ge "$JOBS" ]; do sleep 2; done
done
wait
