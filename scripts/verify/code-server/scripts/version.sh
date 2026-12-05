#!/bin/sh
set -eu
code-server --version | awk 'NR == 1 { print $1 }'
