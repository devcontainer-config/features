#!/bin/sh
set -eu
staged=/opt/devcontainer-config/features/node
if [ -e "$staged/bin/corepack" ]; then
  if [ ! -L /usr/local/bin/corepack ]; then
    echo "/usr/local/bin/corepack is not a symlink" >&2
    exit 1
  fi
  actual=$(readlink -f /usr/local/bin/corepack)
  expected=$(readlink -f "$staged/bin/corepack")
  if [ "$actual" != "$expected" ]; then
    echo "/usr/local/bin/corepack resolves to $actual, expected $expected" >&2
    exit 1
  fi
elif [ -e /usr/local/bin/corepack ] || [ -L /usr/local/bin/corepack ]; then
  echo "/usr/local/bin/corepack exists but $staged/bin/corepack does not" >&2
  exit 1
fi
echo consistent
