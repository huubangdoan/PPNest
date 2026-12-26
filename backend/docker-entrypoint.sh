#!/bin/bash
set -eu

app_root="${APP_ROOT:-/app}"

(cd "$app_root/backend/formcut/tee/studio" && exec "${PYTHON_BIN:-python}" v11.py) &
(cd "$app_root/frontend" && exec node dist-server/production.js) &

trap 'kill $(jobs -p) 2>/dev/null || true; wait; exit 0' TERM INT
set +e
wait -n
exit_code=$?
kill $(jobs -p) 2>/dev/null
wait
exit "$exit_code"
