#!/bin/sh
set -eu
for name in "$@"; do
  command -v "$name"
done
