#!/bin/sh
set -eu

project=$1

containers=$(docker ps --all --filter "label=com.docker.compose.project=$project" --quiet)
networks=$(docker network ls --filter "label=com.docker.compose.project=$project" --quiet)

if [ -n "$containers" ] || [ -n "$networks" ]; then
  printf 'project %s remains: containers [%s] networks [%s]\n' "$project" "$containers" "$networks" >&2
  exit 1
fi

echo removed
