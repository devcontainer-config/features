#!/bin/sh
set -eu
getent group docker > /dev/null
echo present
