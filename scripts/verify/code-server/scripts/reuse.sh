#!/bin/sh
set -eu

pid=$1
node=$2
shift 2

before=$(cat "$pid")
output=$(mktemp)
if ! "$@" > "$output" 2>&1; then
  cat "$output"
  exit 1
fi
rm -f "$output"
after=$(cat "$pid")
if [ "$before" != "$after" ]; then
  echo "pid changed from $before to $after" >&2
  exit 1
fi
count=$(pgrep -P 1 -c -f "^$node ")
if [ "$count" != 1 ]; then
  echo "process count: $count" >&2
  exit 1
fi
echo reused
