#!/bin/sh
set -eu
for command in node npm npx; do
  command -v "$command"
done
