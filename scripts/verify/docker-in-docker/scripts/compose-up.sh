#!/bin/sh
set -eu

file=$1

docker compose --progress quiet --file "$file" up --exit-code-from hello > /dev/null
echo up
