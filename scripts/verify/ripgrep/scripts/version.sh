#!/bin/sh
set -eu
rg --version | awk 'NR == 1 { print $1, $2 }'
