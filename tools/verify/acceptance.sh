#!/usr/bin/env bash
# Final NSH acceptance: every gate from the migration frame in one rerunnable run.
#
# Usage:
#   tools/verify/acceptance.sh            # full acceptance, packages the app
#   tools/verify/acceptance.sh --skip-perf
#   tools/verify/acceptance.sh --app <path to .app>
#
# Every step logs under .scratch/nsh-migration/runs/acceptance/<stamp>/ and a
# failure never stops the later independent steps. The process exits 1 when any
# gate fails or blocks. It never pushes, publishes or opens real user data.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RUN="$ROOT/.scratch/nsh-migration/runs/acceptance/$STAMP"
LOG="$RUN/logs"
APP=""
SKIP_PERF=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --app) APP="$2"; shift 2 ;;
    --skip-perf) SKIP_PERF=1; shift ;;
    -h|--help)
      cat <<'USAGE'
Final NSH acceptance: every gate from the migration frame in one rerunnable run.

Usage:
  tools/verify/acceptance.sh            # full acceptance, packages the app
  tools/verify/acceptance.sh --skip-perf
  tools/verify/acceptance.sh --app <path to .app>
USAGE
      exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
mkdir -p "$LOG"
: >"$RUN/results.tsv"
PACKAGED_PORT=8938
SERVER_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

record() {
  local name="$1" status="$2" detail="$3"
  printf '%s\t%s\t%s\n' "$name" "$status" "$detail" >>"$RUN/results.tsv"
  printf '%-7s %-44s %s\n' "$status" "$name" "$detail"
}

run_step() {
  local name="$1" log="$2"
  shift 2
  set +e
  "$@" >"$LOG/$log" 2>&1
  local code=$?
  set -e
  if [ "$code" -eq 0 ]; then
    record "$name" PASS "$*"
  else
    record "$name" FAIL "exit $code; $LOG/$log"
  fi
  return "$code"
}
set -e

run_step "nsh check" "nsh-check.log" bash -c 'cd nsh && nsh check' || true
run_step "nsh build" "nsh-build.log" bash -c 'cd nsh && nsh build' || true
run_step "headless suite" "headless.log" tools/verify/run_nsh_tests.sh || true
run_step "macOS suite" "macos.log" tools/verify/run_nsh_tests.sh --target macos || true

python_tests() {
  ( cd tools/corpus && python3 -m unittest test_collect ) || return
  python3 -m unittest tools/migration/test_compare_sqlite.py \
    tools/migration/test_legacy_sqlite_to_json.py \
    tools/migration/test_prepare_ts_vendors.py \
    tools/verify/test_nsh_slice1.py || return
  python3 -m py_compile tools/verify/motion_audit.py tools/verify/pdf_picker_live.py
}
run_step "python suites" "python.log" python_tests || true
run_step "vendor check" "vendor.log" python3 tools/migration/prepare_ts_vendors.py --check --bootstrap || true
if compgen -G ".scratch/nsh-migration/baseline/dbs/*/reader.db" >/dev/null; then
  run_step "offline migration proof" "offline.log" python3 tools/migration/verify_offline_migration.py || true
else
  record "offline migration proof" SKIP "schema-5 copies absent; preserved operator data is an external input"
fi
run_step "corpus twice and anomalies" "corpus.log" python3 tools/verify/corpus_acceptance.py || true

if [ -z "$APP" ]; then
  APP="$RUN/package/Max Reader.app"
  mkdir -p "$RUN/package"
  run_step "nsh package" "package.log" bash -c "cd nsh && nsh package --target macos --out '$RUN/package'" || true
fi
if [ ! -d "$APP" ]; then
  record "package structure" FAIL "missing .app at $APP"
else
  run_step "codesign strict" "codesign.log" codesign --verify --deep --strict "$APP" || true
  python3 tools/verify/slice1_fixture_server.py --port "$PACKAGED_PORT" --pdf "$RUN/fixture.pdf" \
    >"$LOG/fixture-server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 100); do
    if curl -s -o /dev/null "http://127.0.0.1:$PACKAGED_PORT/article"; then break; fi
    sleep 0.1
  done
  run_step "packaged 7 rows" "packaged.log" env MAX_NSH_VERIFY_HEADED=1 \
    python3 tools/verify/nsh_slice1.py cycle --app "$APP" --store-format json --drive-ui \
    --fixture-url "http://127.0.0.1:$PACKAGED_PORT/article" \
    --root "$RUN/packaged" --run-id final || true
  RUN_DIR="$RUN/packaged/final"
  if [ -d "$RUN_DIR" ]; then
    run_step "packaged evidence" "packaged-evidence.log" python3 tools/verify/nsh_slice1.py evidence --run-dir "$RUN_DIR" || true
    run_step "packaged cleanup" "packaged-cleanup.log" python3 tools/verify/nsh_slice1.py cleanup --run-dir "$RUN_DIR" || true
  fi
  run_step "packaged visual states" "packaged-visual.log" \
    python3 tools/verify/packaged_visual.py --app "$APP" || true
  run_step "reduced motion audit" "motion.log" \
    python3 tools/verify/motion_audit.py || true
  run_step "native PDF picker" "pdf-picker.log" \
    python3 tools/verify/pdf_picker_live.py --app "$APP" --root "$RUN/pdf-picker" || true
  if [ "$SKIP_PERF" -eq 0 ]; then
    run_step "packaged performance" "perf.log" python3 tools/verify/perf_packaged.py \
      --app "$APP" --samples 3 --out "$RUN/perf.json" || true
  fi
fi

set +e
record "nsh run" SKIP "manual smoke: cd nsh && nsh run (window opens, close it)"
set -e

echo
echo "run dir: $RUN"
awk -F'\t' '{count[$2]++} END {for (k in count) printf "%s %d\n", k, count[k]}' "$RUN/results.tsv"
if grep -qE $'\t(FAIL|BLOCKED)\t' "$RUN/results.tsv"; then
  echo "verdict: NOT PASS"
  exit 1
fi
echo "verdict: PASS"
