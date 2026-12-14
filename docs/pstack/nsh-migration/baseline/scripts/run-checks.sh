#!/bin/bash
# Repository checks for the legacy baseline at 2a3d310.
# Composed from the exact commands run for baseline-report.md (logs 01-17 in
# scratch). Run from the repository root. Each step keeps its own exit code;
# the script exits non-zero if any step fails.
set -u
fail=0
step() {
  echo "$ $*"
  "$@" || fail=1
}
step bun install --frozen-lockfile
step bash -c 'files="$(gofmt -l .)"; if [ -n "$files" ]; then echo "$files"; exit 1; fi'
step env CGO_ENABLED=0 go vet ./...
step bun run typecheck
step bun run test:web
step bun run build:web
step bun run generate
step env CGO_ENABLED=0 go test -count=1 ./...
step env CGO_ENABLED=1 go test -race -count=1 ./...
step python3 -m unittest discover -s tools/corpus -t tools/corpus -v
step python3 tools/corpus/collect.py --check-only
step python3 tools/verify/reader_verify.py build
step python3 tools/verify/selftest.py
step python3 tools/package/verify_app.py --manifest build/package/asset-manifest.json
exit "$fail"
