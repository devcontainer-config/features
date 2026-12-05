#!/bin/sh
set -eu
docker buildx version | awk '{ print $2 }'
