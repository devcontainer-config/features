#!/bin/sh
set -eu
staged=/opt/devcontainer-config/features/node
for command in node npm npx; do
  if [ ! -L "/usr/local/bin/$command" ]; then
    echo "/usr/local/bin/$command is not a symlink" >&2
    exit 1
  fi
  link=$(readlink "/usr/local/bin/$command")
  if [ "$link" != "$staged/bin/$command" ]; then
    echo "/usr/local/bin/$command points at $link, expected $staged/bin/$command" >&2
    exit 1
  fi
  resolved=$(readlink -f "/usr/local/bin/$command")
  case "$resolved" in
    "$staged"/*) ;;
    *)
      echo "/usr/local/bin/$command resolves to $resolved, outside $staged" >&2
      exit 1
      ;;
  esac
done
echo linked
