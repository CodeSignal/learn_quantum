#!/bin/sh
set -eu
workspace=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
runtime=$(mktemp -d)
child=
cleanup() {
  if [ -n "$child" ]; then kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; fi
  rm -rf "$runtime" "$runtime.tar.gz"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# Every session downloads the runtime from an immutable GitHub release instead of storing it in the
# workspace: Learn empties workspace files over 100 KB when it saves a session, so a stored copy
# would not survive a recreated session.
# Immutable GitHub revision: @COMMIT@
url="${QUANTUM_RUNTIME_URL:-https://github.com/CodeSignal/learn_quantum/releases/download/release-@COMMIT@/release.tar.gz}"
expected='@SHA256@'
archive="$runtime.tar.gz"

# Download with wget, as the production geometry lab does: unlike Node's fetch it uses the
# environment's proxy settings. curl is the fallback where wget is missing.
fetch_release() {
  if command -v wget >/dev/null 2>&1; then
    wget -q -T 20 -O "$archive" "$url"
  else
    curl -fsSL --max-time 60 -o "$archive" "$url"
  fi
}
attempt=1
until fetch_release; do
  if [ "$attempt" -ge 5 ]; then
    echo "Quantum runtime download failed: $url" >&2
    exit 1
  fi
  echo "Quantum runtime download attempt $attempt failed" >&2
  sleep $((attempt * 2))
  attempt=$((attempt + 1))
done
digest=$(node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" "$archive")
if [ "$digest" != "$expected" ]; then
  echo "Quantum runtime checksum mismatch." >&2
  exit 1
fi
tar -xzf "$archive" -C "$runtime"
rm -f "$archive"
QUANTUM_RUNTIME_DIR="$runtime" HOST="${HOST:-0.0.0.0}" PORT="${PORT:-3000}" sh "$workspace/setup.sh" &
child=$!
wait "$child"
