#!/bin/sh
set -eu
grep -qxF 'export DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK=true' /etc/profile.d/dotnet.sh
