#!/bin/sh
set -eu
workspace=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
runtime=$(mktemp -d)
child=
cleanup() {
  if [ -n "$child" ]; then kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; fi
  rm -rf "$runtime"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# Immutable GitHub revision: @COMMIT@
node - "$workspace/.codesignal/quantum-runtime.tar.gz.b64" "$runtime" <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const [source, destination] = process.argv.slice(2);
const archive = Buffer.from(fs.readFileSync(source, 'utf8'), 'base64');
const digest = crypto.createHash('sha256').update(archive).digest('hex');
if (digest !== '@SHA256@') throw Error('Quantum runtime checksum mismatch.');
execFileSync('tar', ['-xzf', '-', '-C', destination], {input: archive});
NODE
QUANTUM_RUNTIME_DIR="$runtime" HOST="${HOST:-0.0.0.0}" PORT="${PORT:-3000}" sh "$workspace/setup.sh" &
child=$!
wait "$child"
