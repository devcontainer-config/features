#!/bin/sh
set -eu

source_man=$1
installed_man=$2
source_license=$3
installed_license=$4

diff -r "$source_man" "$installed_man"
cmp "$source_license" "$installed_license"
echo copied
