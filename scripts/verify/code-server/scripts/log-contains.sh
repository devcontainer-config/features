#!/bin/sh
set -eu
grep -Fq -- "$2" "$1"
