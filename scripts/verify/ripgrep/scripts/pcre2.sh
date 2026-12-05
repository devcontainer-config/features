#!/bin/sh
set -eu
rg --version | grep -Fx 'features:+pcre2'
