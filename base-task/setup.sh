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

# Every session downloads the runtime from an immutable GitHub release instead of storing it in the
# workspace: Learn empties workspace files over 100 KB when it saves a session, so a stored copy
# would not survive a recreated session.
# Immutable GitHub revision: @COMMIT@
url="${QUANTUM_RUNTIME_URL:-https://github.com/CodeSignal/learn_quantum/releases/download/release-@COMMIT@/release.tar.gz}"
node - "$url" "$runtime" '@SHA256@' <<'NODE'
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const [url, destination, expected] = process.argv.slice(2);
const attempts = 5;

async function download() {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {signal: AbortSignal.timeout(20000)});
      if (!response.ok) throw Error('HTTP ' + response.status);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === attempts) throw Error(`Quantum runtime download failed: ${error.message}`);
      console.error(`Quantum runtime download attempt ${attempt} failed: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, attempt * 2000));
    }
  }
}

download().then(archive => {
  const digest = crypto.createHash('sha256').update(archive).digest('hex');
  if (digest !== expected) throw Error('Quantum runtime checksum mismatch.');
  execFileSync('tar', ['-xzf', '-', '-C', destination], {input: archive});
}).catch(error => {
  console.error(error.message);
  process.exit(1);
});
NODE
QUANTUM_RUNTIME_DIR="$runtime" HOST="${HOST:-0.0.0.0}" PORT="${PORT:-3000}" sh "$workspace/setup.sh" &
child=$!
wait "$child"
