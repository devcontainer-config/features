#!/bin/sh
set -eu

engine=$1
buildx=$2
compose=$3

bin=/usr/local/bin
libexec=/usr/local/libexec/docker
plugins=$libexec/cli-plugins

expect_link() {
  destination=$1
  source=$2
  target=$(readlink -e "$destination") || target=
  if [ "$target" != "$source" ]; then
    printf '%s -> %s, expected %s\n' "$destination" "${target:-nothing}" "$source" >&2
    exit 1
  fi
}

for file in "$engine"/*; do
  name=${file##*/}
  expect_link "$bin/$name" "$file"
  expect_link "$libexec/$name" "$file"
done

for directory in "$buildx" "$compose"; do
  for file in "$directory"/*; do
    name=${file##*/}
    expect_link "$plugins/$name" "$file"
  done
done

echo linked
