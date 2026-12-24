#!/bin/sh
set -eu
cd "$(dirname "$0")"
export FORMCUT_EXAMPLE="${1:-$HOME/Downloads/311001slate-1660259598.jpg}"
if ! test -f "$FORMCUT_EXAMPLE"; then unset FORMCUT_EXAMPLE; fi
export HOME="$PWD" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
exec ../.venv/bin/python v11.py
