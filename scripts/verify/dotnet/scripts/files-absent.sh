#!/bin/sh
set -u
for file in "$@"; do
  test ! -e "$file" || {
    echo "unexpected $file" >&2
    exit 1
  }
done
echo absent
