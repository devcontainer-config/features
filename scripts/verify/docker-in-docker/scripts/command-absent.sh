#!/bin/sh
set -u
if "$@" > /dev/null 2>&1; then
  echo present
else
  echo absent
fi
