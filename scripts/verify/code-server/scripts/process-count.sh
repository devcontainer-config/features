#!/bin/sh
set -eu
pgrep -P 1 -c -f "^$1 "
