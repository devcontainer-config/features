#!/bin/sh
set -eu

entrypoint=$1

before=$(docker info --format '{{.ID}}')
"$entrypoint"
after=$(docker info --format '{{.ID}}')
test "$before" = "$after"
echo stable
