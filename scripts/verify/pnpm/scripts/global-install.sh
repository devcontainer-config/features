#!/bin/bash
set -eu
pnpm add --global --offline --silent "$1"
exec "$2/verify-cli"
