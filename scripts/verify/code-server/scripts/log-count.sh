#!/bin/sh
set -eu
grep -Fc -- "$2" "$1"
