#!/bin/sh
set -eu
grep -qxF 'export GH_TELEMETRY=false' /etc/profile.d/gh.sh
