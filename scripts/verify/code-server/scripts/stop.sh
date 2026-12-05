#!/bin/sh
set -eu

pid=$1
socket=$2

kill "$(cat "$pid")"
deadline=$(($(date +%s) + 10))
while [ -e "$socket" ] && [ "$(date +%s)" -lt "$deadline" ]; do
  sleep 0.05
done
if [ -e "$socket" ]; then
  echo "socket still present" >&2
  exit 1
fi
echo removed
