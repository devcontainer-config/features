#!/bin/sh
set -eu

file=$1

docker compose --progress quiet --file "$file" down > /dev/null
echo down
