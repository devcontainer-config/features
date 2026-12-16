#!/bin/sh
set -eu
version=$(node -p "require('/opt/devcontainer-config/features/node/lib/node_modules/npm/package.json').version")
for command in npm npx; do
  reported=$("$command" --version)
  if [ "$reported" != "$version" ]; then
    echo "$command reports $reported, the staged npm is $version" >&2
    exit 1
  fi
done
echo match
