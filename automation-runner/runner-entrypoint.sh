#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
  data_dir="${AUTOMATION_DATA_DIR:-/data}"
  mkdir -p "$data_dir/jobs"
  chown node:node "$data_dir" "$data_dir/jobs"
  exec gosu node "$@"
fi

exec "$@"
