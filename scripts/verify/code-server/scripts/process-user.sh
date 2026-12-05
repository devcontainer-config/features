#!/bin/sh
set -eu
pid=$(cat "$1")
ps -o user= -p "$pid"
