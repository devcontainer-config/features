#!/bin/sh
set -u

log=$1
url=$2
socket=${3:-}

deadline=$(($(date +%s) + 30))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if [ -n "$socket" ]; then
    status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 --noproxy '*' --unix-socket "$socket" "$url" || true)
  else
    status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 --noproxy '*' "$url" || true)
  fi
  if [ "$status" = 200 ]; then
    echo "$status"
    exit 0
  fi
  sleep 0.1
done
echo "last status: ${status:-}" >&2
tail -n 50 "$log" >&2
exit 1
