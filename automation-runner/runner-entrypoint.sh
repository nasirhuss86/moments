#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
  data_dir="${AUTOMATION_DATA_DIR:-/data}"
  mkdir -p "$data_dir/jobs"
  chown node:node "$data_dir" "$data_dir/jobs"
  exec gosu node /usr/local/bin/runner-entrypoint.sh "$@"
fi

if [ "${AUTOMATION_HEADFUL:-0}" = "1" ]; then
  display_num="${AUTOMATION_X_DISPLAY:-99}"
  display=":$display_num"
  auth_file="$(mktemp)"
  app_pid=''
  xvfb_pid=''

  cleanup() {
    if [ -n "$app_pid" ]; then kill "$app_pid" 2>/dev/null || true; fi
    if [ -n "$xvfb_pid" ]; then
      kill "$xvfb_pid" 2>/dev/null || true
      wait "$xvfb_pid" 2>/dev/null || true
    fi
    rm -f "$auth_file"
  }

  trap cleanup EXIT
  trap 'exit 143' TERM
  trap 'exit 130' INT
  trap ':' USR1

  xauth -f "$auth_file" add "$display" MIT-MAGIC-COOKIE-1 "$(mcookie)"
  Xvfb "$display" -screen 0 1280x1024x24 -nolisten tcp -auth "$auth_file" &
  xvfb_pid=$!

  socket="/tmp/.X11-unix/X$display_num"
  attempts=0
  while [ ! -S "$socket" ]; do
    if ! kill -0 "$xvfb_pid" 2>/dev/null; then
      wait "$xvfb_pid" || true
      echo "Xvfb exited before its display became ready." >&2
      exit 1
    fi
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 100 ]; then
      echo "Timed out waiting for the Xvfb display socket." >&2
      exit 1
    fi
    sleep 0.1
  done

  export DISPLAY="$display"
  export XAUTHORITY="$auth_file"
  "$@" &
  app_pid=$!
  set +e
  wait "$app_pid"
  status=$?
  set -e
  app_pid=''
  exit "$status"
fi

exec "$@"
