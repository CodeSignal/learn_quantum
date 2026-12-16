#!/bin/sh
# Packs the files the simulator serves into the release asset that learner sessions download.
# Usage: sh base-task/pack.sh release.tar.gz
set -eu
cd "$(dirname "$0")/.."
output=$1
case "$output" in /*) ;; *) output="$OLDPWD/$output" ;; esac
# macOS tar would otherwise add ._ metadata files; GNU tar ignores this variable.
COPYFILE_DISABLE=1 tar -czf "$output" -T base-task/runtime-files.txt
