#!/bin/bash
set -eu
store=$(pnpm store path -C "$1")
case "$store" in
  "$2"/*) ;;
  *)
    echo "pnpm store path $store is not under $2" >&2
    exit 1
    ;;
esac
echo store
