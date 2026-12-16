#!/bin/bash
set -eu
actual=$(pnpm bin -g)
if [ "$actual" != "$1" ]; then
  echo "pnpm bin -g reports $actual, expected $1" >&2
  exit 1
fi
case ":${PATH}:" in
  *":$1:"*) ;;
  *)
    echo "PATH does not contain $1: $PATH" >&2
    exit 1
    ;;
esac
printf '%s\n' "$actual"
