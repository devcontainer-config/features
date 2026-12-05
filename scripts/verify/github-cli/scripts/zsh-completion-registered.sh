#!/bin/zsh
set -eu
autoload -Uz compinit
compinit -D
print -r -- ${_comps[gh]:-NONE}
