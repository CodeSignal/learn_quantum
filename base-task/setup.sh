#!/bin/sh
set -eu
workspace=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
runtime=$(mktemp -d)
child=
watcher=
log=
stopped=
cleanup() {
  if [ -n "$log" ] && [ -n "$stopped" ]; then note "launcher stopped by $stopped"; fi
  if [ -n "$watcher" ]; then kill "$watcher" 2>/dev/null || true; fi
  if [ -n "$child" ]; then kill "$child" 2>/dev/null || true; wait "$child" 2>/dev/null || true; fi
  rm -rf "$runtime" "$runtime.tar.gz" "$runtime.out"
}
trap cleanup EXIT
trap 'stopped=TERM; exit 143' TERM
trap 'stopped=INT; exit 130' INT

# Every session downloads the runtime from an immutable GitHub release instead of storing it in the
# workspace: Learn empties workspace files over 100 KB when it saves a session, so a stored copy
# would not survive a recreated session.
# Immutable GitHub revision: @COMMIT@
url="${QUANTUM_RUNTIME_URL:-https://github.com/CodeSignal/learn_quantum/releases/download/release-@COMMIT@/release.tar.gz}"
expected='@SHA256@'
archive="$runtime.tar.gz"

# Each launch appends timestamped steps to .quantum-session/launch.log (an ignored path, so it is
# never saved with the session) to show where a session that never loads got stuck.
log_dir="${QUANTUM_SESSION_DIR:-$workspace/.quantum-session}"
mkdir -p "$log_dir"
log="$log_dir/launch.log"
if [ -f "$log" ]; then tail -n 300 "$log" > "$log.tmp" && mv "$log.tmp" "$log"; fi
started=$(date +%s)
note() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) +$(( $(date +%s) - started ))s $*" >> "$log"; }
echo >> "$log"
note "launch: release @COMMIT@"
note "node $(node -v 2>&1); wget: $(command -v wget || echo none); curl: $(command -v curl || echo none); proxy variables: $(env | sed -n 's/^\([A-Za-z_]*[Pp][Rr][Oo][Xx][Yy]\)=.*/\1/p' | tr '\n' ' ')"

# Download with wget, as the production geometry lab does: unlike Node's fetch it uses the
# environment's proxy settings. curl is the fallback where wget is missing.
# Only a failed attempt's output is kept, without query strings (signed download links).
fetch_release() {
  if command -v wget >/dev/null 2>&1; then
    if wget --version 2>/dev/null | grep -q GNU; then
      wget -nv -T 20 -O "$archive" "$url" > "$runtime.out" 2>&1
    else
      wget -q -T 20 -O "$archive" "$url" > "$runtime.out" 2>&1
    fi
  else
    curl -fsSL --max-time 60 -o "$archive" "$url" > "$runtime.out" 2>&1
  fi || {
    fetched=$?
    sed 's/?[^ ]*//g' "$runtime.out" >> "$log"
    return "$fetched"
  }
}
attempt=1
note "download attempt 1: $url"
until fetch_release; do
  status=$?
  if [ "$attempt" -ge 5 ]; then
    note "download attempt $attempt failed (exit $status); giving up"
    echo "Quantum runtime download failed: $url" >&2
    exit 1
  fi
  note "download attempt $attempt failed (exit $status)"
  echo "Quantum runtime download attempt $attempt failed" >&2
  sleep $((attempt * 2))
  attempt=$((attempt + 1))
  note "download attempt $attempt"
done
note "downloaded $(wc -c < "$archive" | tr -d ' ') bytes"
digest=$(node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(process.argv[1])).digest('hex'))" "$archive")
if [ "$digest" != "$expected" ]; then
  note "checksum mismatch: got $digest"
  echo "Quantum runtime checksum mismatch." >&2
  exit 1
fi
tar -xzf "$archive" -C "$runtime"
rm -f "$archive"
note "checksum ok, runtime extracted; starting server"
port="${PORT:-3000}"
QUANTUM_RUNTIME_DIR="$runtime" HOST="${HOST:-0.0.0.0}" PORT="$port" sh "$workspace/setup.sh" &
child=$!
# Record when the simulator first answers (or that it never did) without delaying startup.
if [ "$port" != 0 ]; then
  node -e '
const [port, log, started] = process.argv.slice(1);
const fs = require("node:fs");
const note = text => fs.appendFileSync(log, `${new Date().toISOString().slice(0, 19)}Z +${Math.round(Date.now() / 1000) - started}s ${text}\n`);
const deadline = Date.now() + 120000;
(async () => {
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/view`)).ok) return note("server ready"); } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  note("server not answering after 120s");
})();' "$port" "$log" "$started" &
  watcher=$!
fi
status=0
wait "$child" || status=$?
note "server exited (status $status)"
exit "$status"
