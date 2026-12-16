#!/bin/bash
set -eu
if [ "${NPM_CONFIG_PREFIX:-}" != "$1" ]; then
  echo "NPM_CONFIG_PREFIX is ${NPM_CONFIG_PREFIX:-unset}, expected $1" >&2
  exit 1
fi
if [ "${NPM_CONFIG_CACHE:-}" != "$2" ]; then
  echo "NPM_CONFIG_CACHE is ${NPM_CONFIG_CACHE:-unset}, expected $2" >&2
  exit 1
fi
case ":${PATH}:" in
  *":$1/bin:"*) ;;
  *)
    echo "PATH does not contain $1/bin: $PATH" >&2
    exit 1
    ;;
esac
printf '%s\n%s\n' "$NPM_CONFIG_PREFIX" "$NPM_CONFIG_CACHE"
