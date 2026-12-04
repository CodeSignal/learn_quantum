#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec ./.codesignal/run_solution.sh
