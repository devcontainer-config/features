#!/bin/sh
set -eu

project=$1

count() {
  printf '%s\n' "$1" | grep -c . || true
}

containers=$(docker ps --all --filter "label=com.docker.compose.project=$project" --quiet)
networks=$(docker network ls --filter "label=com.docker.compose.project=$project" --quiet)

if [ "$(count "$containers")" -ne 1 ] || [ "$(count "$networks")" -ne 1 ]; then
  printf 'project %s is incomplete: containers [%s] networks [%s]\n' "$project" "$containers" "$networks" >&2
  exit 1
fi

echo present
