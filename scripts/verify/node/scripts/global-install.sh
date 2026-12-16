#!/bin/bash
set -eu
npm install --global --no-audit --no-fund --silent "$1"
exec "${NPM_CONFIG_PREFIX:?NPM_CONFIG_PREFIX is not set}/bin/verify-cli"
