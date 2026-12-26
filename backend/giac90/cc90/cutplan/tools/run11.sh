#!/bin/sh
# DATA=THU_MUC_DU_LIEU sh tools/run11.sh THU_MUC_RA [tham so cho cutplan]   -> chay lan luot cac file va kiem tra
O=$1; shift; mkdir -p "$O"; PY="${PY:-python3}"; DATA="${DATA:-../dataset-final}"; export PYTHONUTF8=1
for f in ${FILES:-228 232161 282626 44720 54304 9968 IN51 V3207-BLUE Z80252 dev3-105-pcs PPJ-QJM-002-100CT}; do
  p="$DATA/$f.json"
  bin/cutplan plan "$p" "$O/$f.json" --report "$O/$f.rep.json" "$@" && echo "$f $("$PY" tools/check.py "$p" "$O/$f.json" | tail -1)"
done
