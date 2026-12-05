#!/bin/sh
set -eu
printf 'alpha\nbeta\n' | rg beta
