#!/bin/sh
set -eu
test "$(stat -c %a /tmp)" = 1777
echo preserved
