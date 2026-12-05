#!/bin/sh
set -eu
id -nG | tr ' ' '\n' | grep -qx docker
echo member
