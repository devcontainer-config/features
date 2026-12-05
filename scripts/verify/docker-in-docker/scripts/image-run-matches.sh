#!/bin/sh
set -eu

tag=$1
docker=$2

test "$(docker run --rm "$tag")" = "$("$docker" --version)"
echo matched
