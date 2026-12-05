#!/bin/sh
set -eu

context=$1
tag=$2

docker buildx build --network=none --quiet --load --tag "$tag" "$context" > /dev/null
docker image inspect "$tag" > /dev/null
echo built
