#!/bin/bash
# usage: preserve-journey.sh <feature> <run-id> <log-prefix> [extra drive args...]
set -u
FEAT=$1; RUN_ID=$2; PREFIX=$3; shift 3
LOG=.scratch/nsh-migration/baseline/logs
python3 tools/verify/reader_verify.py launch --run-id "$RUN_ID" > "$LOG/$PREFIX-launch.json" 2>"$LOG/$PREFIX-launch.stderr" || { echo "launch failed $FEAT"; exit 1; }
RUN_DIR=$(python3 -c "import json;print(json.load(open('$LOG/$PREFIX-launch.json'))['runDir'])")
python3 tools/verify/reader_verify.py doctor --run-dir "$RUN_DIR" > "$LOG/$PREFIX-doctor.json" 2>&1; echo "doctor:$?"
python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature "$FEAT" "$@" > "$LOG/$PREFIX-drive.json" 2>"$LOG/$PREFIX-drive.stderr.log"; echo "drive:$?"
python3 docs/pstack/nsh-migration/baseline/scripts/preserve-db.py "$RUN_DIR/data" ".scratch/nsh-migration/baseline/dbs/$FEAT-$RUN_ID" "$FEAT:$RUN_ID" > "$LOG/$PREFIX-preserve.json" 2>&1; echo "preserve:$?"
python3 docs/pstack/nsh-migration/baseline/scripts/dump-sqlite.py ".scratch/nsh-migration/baseline/dbs/$FEAT-$RUN_ID/reader.db" ".scratch/nsh-migration/baseline/dbs/$FEAT-$RUN_ID/normalized" > "$LOG/$PREFIX-dump.json" 2>&1; echo "dump:$?"
python3 tools/verify/reader_verify.py cleanup --run-dir "$RUN_DIR" > "$LOG/$PREFIX-cleanup.json" 2>&1; echo "cleanup:$?"
python3 tools/verify/reader_verify.py evidence --run-dir "$RUN_DIR" > "$LOG/$PREFIX-evidence.json" 2>&1; echo "evidence:$?"
mkdir -p ".scratch/nsh-migration/baseline/runs/$RUN_ID"; cp -R "$RUN_DIR/evidence" ".scratch/nsh-migration/baseline/runs/$RUN_ID/" 2>/dev/null || true
python3 -c "import json;d=json.load(open('$LOG/$PREFIX-evidence.json'));print('evidence ok',d.get('ok'),d.get('problems'))"
