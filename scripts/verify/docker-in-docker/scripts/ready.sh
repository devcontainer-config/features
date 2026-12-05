#!/bin/sh
set -u

log=$1

deadline=$(($(date +%s) + 30))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if version=$(docker info --format '{{.ServerVersion}}' 2> /dev/null); then
    echo "$version"
    exit 0
  fi
  sleep 0.1
done
docker info --format '{{.ServerVersion}}' >&2
tail -n 50 "$log" >&2
exit 1
