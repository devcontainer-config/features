#!/bin/sh
set -u
for path in "$@"; do
  test ! -e "$path" || {
    echo "residue $path" >&2
    exit 1
  }
done
echo clean
