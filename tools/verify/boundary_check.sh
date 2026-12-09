#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if grep -R -n --include='*.rs' --exclude='bridge.rs' --exclude='lib.rs' 'nsh_core' nsh/ext/reader-core/src; then
  echo 'nsh_core is allowed only in bridge.rs and lib.rs' >&2
  exit 1
fi
python3 tools/migration/generate_rust_schema.py --check
printf 'reader-core boundary and schema parity passed\n'
