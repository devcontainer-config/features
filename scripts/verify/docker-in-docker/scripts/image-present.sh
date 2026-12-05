#!/bin/sh
set -eu
docker image inspect "$1" > /dev/null
echo present
