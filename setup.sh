#!/bin/sh
set -eu

# The inherited base-task script lives at the root of the practice workspace.
workspace=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
runtime="${QUANTUM_RUNTIME_DIR:-$workspace/.codesignal/quantum-runtime}"
config=${QUANTUM_CONFIG-.codesignal/quantum.config.json}
case "$config" in
  /*) ;;
  *) config="$workspace/$config" ;;
esac

if [ ! -f "$config" ] || [ ! -r "$config" ]; then
  echo "Cannot read Quantum practice config: $config" >&2
  exit 1
fi
if [ ! -f "$runtime/server.js" ]; then
  echo "Quantum runtime missing: $runtime/server.js" >&2
  exit 1
fi

export QUANTUM_CONFIG="$config"
export QUANTUM_SESSION_DIR="${QUANTUM_SESSION_DIR:-$workspace/.quantum-session}"
exec node "$runtime/server.js"
