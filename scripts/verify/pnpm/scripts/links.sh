#!/bin/sh
set -eu
staged=/opt/devcontainer-config/features/pnpm
for command in pnpm pn pnpx pnx; do
  if [ ! -L "/usr/local/bin/$command" ]; then
    echo "/usr/local/bin/$command is not a symlink" >&2
    exit 1
  fi
  link=$(readlink "/usr/local/bin/$command")
  if [ "$link" != "$staged/$command" ]; then
    echo "/usr/local/bin/$command points at $link, expected $staged/$command" >&2
    exit 1
  fi
  if [ ! -e "$staged/$command" ]; then
    echo "$staged/$command does not exist" >&2
    exit 1
  fi
done
echo linked
