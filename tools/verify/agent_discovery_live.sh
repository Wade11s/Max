#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
AGENT="${1:?usage: agent_discovery_live.sh <pi|fx> [provider/model]}"
MODEL="${2:-openrouter/meta/muse-ember-1.1:free}"
RUN="$(mktemp -d "${TMPDIR:-/tmp}/max-agent-discovery-live.XXXXXX")"
RUN="$(cd "$RUN" && pwd -P)"
PORT="${MAX_LIVE_FIXTURE_PORT:-8941}"
SERVER_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
  rm -rf "$RUN"
}
trap cleanup EXIT
cat >"$RUN/alpha.html" <<'HTML'
<!doctype html><html><head><title>Alpha local-first sync</title></head><body><article><h1>Alpha local-first sync</h1><p>Alpha describes a local-first sync engine with citation target and offline updates. The engine keeps a durable local copy and reconciles changes when peers meet.</p><p>This article explains the rebuild of a synchronization backend. It covers conflict resolution, citation target passages, and the operational lessons from a production migration.</p></article></body></html>
HTML
cat >"$RUN/beta.html" <<'HTML'
<!doctype html><html><head><title>Beta ecosystem</title></head><body><article><h1>Beta ecosystem</h1><p>Beta discusses local-first ecosystem components with citation target and shared infrastructure. The piece surveys storage, sync, and collaboration tools.</p><p>It compares several architectural approaches and identifies the citation target tradeoffs that teams face when they adopt local-first software.</p></article></body></html>
HTML
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$RUN" >"$RUN/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  if curl -fsS "http://127.0.0.1:$PORT/alpha.html" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
HOME_DIR="$RUN/home"
DATA_DIR="$HOME_DIR/Library/Application Support/Max Reader"
mkdir -p "$DATA_DIR"
bun run "$ROOT/tools/verify/seed_live_discovery.ts" "$DATA_DIR" "http://127.0.0.1:$PORT"
cd "$ROOT/nsh"
nsh package Agent.live-entry.tsx --target macos --out "$RUN/package" >/dev/null
APP="$RUN/package/Max Reader.app"
/usr/bin/open -n "$APP" \
  --env "HOME=$HOME_DIR" \
  --env "MAX_READER_DATA_DIR=$DATA_DIR" \
  --env "MAX_AGENT_HOME_DIR=$HOME" \
  --env "MAX_AGENT_DIR=${MAX_AGENT_DIR:-$HOME/.pi/agent}" \
  --env "MAX_LIVE_AGENT=$AGENT" \
  --env "MAX_LIVE_MODEL=$MODEL" \
  --env "MAX_LIVE_FIXTURE_BASE=http://127.0.0.1:$PORT"
python3 - "$DATA_DIR/live-result.json" <<'PY'
import json
import sys
import time
from pathlib import Path

path = Path(sys.argv[1])
deadline = time.time() + 300
while time.time() < deadline:
    if path.exists():
        report = json.loads(path.read_text())
        print(json.dumps(report, indent=2, sort_keys=True))
        raise SystemExit(0 if report.get("ok") else 1)
    time.sleep(0.5)
raise SystemExit("timed out waiting for live discovery result")
PY
