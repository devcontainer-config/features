#!/bin/bash
set -eu

source /usr/share/bash-completion/bash_completion

# The dynamic loader sources the completion file and then returns 124: a request
# for bash to retry the completion, not a failure.
status=0
_completion_loader dotnet || status=$?
if [ "$status" -ne 0 ] && [ "$status" -ne 124 ]; then
  echo "completion loader failed with status $status" >&2
  exit 1
fi

complete -p dotnet
