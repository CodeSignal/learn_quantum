#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec sh ./.codesignal/run_solution.sh
