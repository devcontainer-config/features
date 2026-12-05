#!/bin/sh
set -eu
dotnet nuget locals all --list > /dev/null
