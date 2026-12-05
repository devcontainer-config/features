#!/bin/sh
set -eu
gh --version | awk 'NR == 1 { print $1, $2, $3 }'
