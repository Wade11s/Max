# Final fix verification

Verdict: **PASS**

Goal. Independently verify the fix round at head `481152b` for three prior defects: dropped reading recommendations with a user dismissal, tracked `.mygo` legacy artifacts after deletion, and packaged seeded screenshots that were byte-identical to an empty screenshot. The smallest change is this report. No product code, tests, configs, other reports, commits, pushes, PRs, merges, or publishes were made.

Exact head SHA: `481152b0f2efa1dc454ff9bef9da1e385e0e4ef3`  
Subject: `fix(migration): preserve reading recommendations and correct review findings`

The checkout was dirty at start. The preexisting changes were two migration docs and seven packaged UI evidence files. The required packaged visual command regenerated the same seven evidence paths. The final status lists the same paths. No new tracked path was created except this report.

## Result by prior defect

| Prior defect | Result | Proof |
| --- | --- | --- |
| Reading recommendations with a dismissal were dropped | Fixed | Source `relations-tags` DB has 2 rows, one suggested and one dismissed. Converted `state.json` has both rows with `status`, `reason`, `createdAtMs`, and `dismissedAtMs`. A sorted JSON diff against `sqlite3 -json` is empty. SQL count, converted count, validator count, and report count are all 2 for that store. Across nine libraries the report sums to 3 recommendations. |
| `.mygo` legacy artifacts tracked after deletion | Fixed | `git ls-files .mygo` is empty. `git check-ignore -v .mygo/` returns `.gitignore:19:.mygo/`. No tracked Go, Cargo, React, or Node manifests and no symlinks remain in `nsh/`. The built app has no legacy runtime manifest or `Sqlitecore` artifact. |
| Packaged seeded screenshots were actually empty | Fixed | Packaged build and visual run exited 0. `packaged-seeded-light.png`, `packaged-long-title.png`, and `packaged-narrow-details.png` each differ byte-for-byte from `packaged-empty-light.png`. OCR reads `NSH slice one fixture` and the long synthetic title in the seeded screenshots. `packaged-visual-report.json` has `ok: true` and `ax.seeded` contains `NSH slice one fixture`. Appearance was dark before and dark after. |

No regression was found in the requested gates. No remaining defect was found in the four changed docs. Two orphan fixture servers from earlier acceptance-probe runs were already running before this verification and remain; no process from this verification remains.

## Commands and output

### Head and initial checkout state

```console
$ git rev-parse HEAD
481152b0f2efa1dc454ff9bef9da1e385e0e4ef3
$ git log -1 --oneline
481152b fix(migration): preserve reading recommendations and correct review findings
$ git status --porcelain=v1
 M docs/pstack/nsh-migration/equivalence-matrix.md
 M docs/pstack/nsh-migration/evidence/acceptance.md
 M docs/pstack/nsh-migration/evidence/ui/narrow-details.png
 M docs/pstack/nsh-migration/evidence/ui/narrow-reader.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-capture.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-long-title.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-narrow-details.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-visual-report.json
exit_code=0
```

### Gate 1: NSH checks

```console
$ cd nsh && nsh check
exit_code=0
```

`nsh check` printed no output.

```console
$ tools/verify/run_nsh_tests.sh
PASS App.agent.test.tsx                                   
PASS App.tags-relations.test.tsx                          
PASS App.test.tsx                                         
PASS src/agent/api-runner.test.tsx                        
PASS src/agent/fx.test.tsx                                
PASS src/agent/output.test.tsx                            
PASS src/agent/pi.test.tsx                                
PASS src/agent/prompts.test.tsx                           
PASS src/agent/runner.test.tsx                            
PASS src/core/agent-tasks.test.tsx                        
PASS src/core/api-agent.test.tsx                          
PASS src/core/api-reading-notes.test.tsx                  
PASS src/core/api-relations.test.tsx                      
PASS src/core/api-singleflight.test.tsx                   
PASS src/core/api-tags.test.tsx                           
PASS src/core/core.test.tsx                               
PASS src/core/corrections.test.tsx                        
PASS src/core/reading-notes.test.tsx                      
PASS src/core/relations.test.tsx                          
PASS src/core/saved-views.test.tsx                        
PASS src/core/service.test.tsx                            
PASS src/core/tags.test.tsx                               
run dir: /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/nsh-tests/20261210T194136Z-headless
files: 22 passed: 22 failed: 0
exit_code=0
```

### Gate 2: offline migration and reading recommendations

```console
$ python3 tools/migration/verify_offline_migration.py
PASS agent-summary-chat-bl2-agent-pi          items=1     rollback=2->1
PASS capture-inbox-bl2-capture                items=2     rollback=2->1
PASS corpus-acceptance-bl-corpus-1            items=25    rollback=2->1
PASS legacy-perf-1000                         items=1000  rollback=2->1
PASS library-views-bl2-library                items=2     rollback=2->1
PASS notes-selections-bl2-notes               items=1     rollback=2->1
PASS reader-controls-bl2-reader               items=1     rollback=2->1
PASS relations-tags-bl2-relations-pi          items=5     rollback=2->1
PASS today-queue-bl2-today                    items=2     rollback=2->1
report: /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/offline-migration-proof/verification.json
libraries: 9 failed: 0
exit_code=0
```

Source recommendation counts:

```console
$ for db in .scratch/nsh-migration/baseline/dbs/*/reader.db; do printf "%s " "$db"; sqlite3 "$db" "select count(*) from reading_recommendations;"; done
.scratch/nsh-migration/baseline/dbs/agent-summary-chat-bl2-agent-pi/reader.db 0
.scratch/nsh-migration/baseline/dbs/capture-inbox-bl2-capture/reader.db 0
.scratch/nsh-migration/baseline/dbs/corpus-acceptance-bl-corpus-1/reader.db 1
.scratch/nsh-migration/baseline/dbs/legacy-perf-1000/reader.db 0
.scratch/nsh-migration/baseline/dbs/library-views-bl2-library/reader.db 0
.scratch/nsh-migration/baseline/dbs/notes-selections-bl2-notes/reader.db 0
.scratch/nsh-migration/baseline/dbs/reader-controls-bl2-reader/reader.db 0
.scratch/nsh-migration/baseline/dbs/relations-tags-bl2-relations-pi/reader.db 2
.scratch/nsh-migration/baseline/dbs/today-queue-bl2-today/reader.db 0
```

The matching source store was `relations-tags-bl2-relations-pi` because it has both a suggested and a dismissed row. Its schema and rows:

```console
$ sqlite3 .scratch/nsh-migration/baseline/dbs/relations-tags-bl2-relations-pi/reader.db ".schema reading_recommendations"
CREATE TABLE reading_recommendations (
				recommendation_id TEXT PRIMARY KEY,
				content_id TEXT NOT NULL REFERENCES content_items(content_id) ON DELETE CASCADE,
				task_id TEXT NOT NULL REFERENCES agent_tasks(task_id),
				reason TEXT NOT NULL,
				status TEXT NOT NULL,
				created_at_ms INTEGER NOT NULL,
				dismissed_at_ms INTEGER,
				UNIQUE (task_id, content_id),
				CHECK (status IN ('suggested','dismissed'))
			);
CREATE INDEX reading_recommendations_status ON reading_recommendations(status, created_at_ms DESC, recommendation_id DESC);
$ sqlite3 -header -column .scratch/nsh-migration/baseline/dbs/relations-tags-bl2-relations-pi/reader.db "select * from reading_recommendations order by rowid;"
      recommendation_id                 content_id                       task_id                                                                             reason                                                                    status    created_at_ms  dismissed_at_ms
-----------------------------  -----------------------------  -----------------------------  ---------------------------------------------------------------------------------------------------------------------------------------  ---------  -------------  ---------------
rc_CLQKKS4UFUQFQ3WIIBEJ25XN6L  ci_J2P32QZYFJK4VKSJFHGY3XB62Z  tk_RVEOFBQCQMXP7WI7ZATCOD4WMP  它把本条目中"抓取应是平庸"与提取失败处理的原则落实为具体实现——HTML/PDF 解析、规范化、质量检查与重试状态——值得接着读以理解原理如何落地。  suggested  1796817822344
rc_PVOOZKCIYHFFIIESGFDJVGUX2G  ci_BXN2K7WYWMAFGDPQ5J3PXI25EG  tk_RURMICKINVOXEZS5WBCWBTVWN2  它概括了个人阅读系统中规范化条目、不可变版本与去重的具体模型，能帮助把这篇笔记中的设计原则落到可实现的存储与读取结构上。                 dismissed  1796817849764    1796817852134
```

Converted store files:

```console
$ find .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/generations -maxdepth 2 -type f -print
.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/generations/00000001/state.json
```

Converted rows:

```console
$ jq ".readingRecommendations" .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/generations/00000001/state.json
[
  {
    "contentId": "ci_BXN2K7WYWMAFGDPQ5J3PXI25EG",
    "createdAtMs": 1796817849764,
    "dismissedAtMs": 1796817852134,
    "id": "rc_PVOOZKCIYHFFIIESGFDJVGUX2G",
    "reason": "它概括了个人阅读系统中规范化条目、不可变版本与去重的具体模型，能帮助把这篇笔记中的设计原则落到可实现的存储与读取结构上。",
    "status": "dismissed",
    "taskId": "tk_RURMICKINVOXEZS5WBCWBTVWN2"
  },
  {
    "contentId": "ci_J2P32QZYFJK4VKSJFHGY3XB62Z",
    "createdAtMs": 1796817822344,
    "dismissedAtMs": null,
    "id": "rc_CLQKKS4UFUQFQ3WIIBEJ25XN6L",
    "reason": "它把本条目中\"抓取应是平庸\"与提取失败处理的原则落实为具体实现——HTML/PDF 解析、规范化、质量检查与重试状态——值得接着读以理解原理如何落地。",
    "status": "suggested",
    "taskId": "tk_RVEOFBQCQMXP7WI7ZATCOD4WMP"
  }
]
$ jq ".readingRecommendations | length" .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/generations/00000001/state.json
2
```

Source rows as JSON from `sqlite3`:

```console
$ sqlite3 -json .scratch/nsh-migration/baseline/dbs/relations-tags-bl2-relations-pi/reader.db "select recommendation_id as id, content_id as contentId, task_id as taskId, reason, status, created_at_ms as createdAtMs, dismissed_at_ms as dismissedAtMs from reading_recommendations order by recommendation_id;"
[{"id":"rc_CLQKKS4UFUQFQ3WIIBEJ25XN6L","contentId":"ci_J2P32QZYFJK4VKSJFHGY3XB62Z","taskId":"tk_RVEOFBQCQMXP7WI7ZATCOD4WMP","reason":"它把本条目中\"抓取应是平庸\"与提取失败处理的原则落实为具体实现——HTML/PDF 解析、规范化、质量检查与重试状态——值得接着读以理解原理如何落地。","status":"suggested","createdAtMs":1796817822344,"dismissedAtMs":null},
{"id":"rc_PVOOZKCIYHFFIIESGFDJVGUX2G","contentId":"ci_BXN2K7WYWMAFGDPQ5J3PXI25EG","taskId":"tk_RURMICKINVOXEZS5WBCWBTVWN2","reason":"它概括了个人阅读系统中规范化条目、不可变版本与去重的具体模型，能帮助把这篇笔记中的设计原则落到可实现的存储与读取结构上。","status":"dismissed","createdAtMs":1796817849764,"dismissedAtMs":1796817852134}]
```

Sorted comparison of source and converted rows:

```console
$ diff -u <(sqlite3 -json '.scratch/nsh-migration/baseline/dbs/relations-tags-bl2-relations-pi/reader.db' 'select recommendation_id as id, content_id as contentId, task_id as taskId, reason, status, created_at_ms as createdAtMs, dismissed_at_ms as dismissedAtMs from reading_recommendations order by recommendation_id;' | jq -S 'sort_by(.id)') <(jq -S '.readingRecommendations | sort_by(.id)' '.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/generations/00000001/state.json')
exit_code=0
```

An earlier run of this diff printed the same command with a shorthand label for the second `jq` pipeline. The diff result and exit code were the same. The command above is the corrected rerun.

Validator probes. The first two calls failed because of the path shape in the probe, not because of the converted store. The third call used the absolute path that `verify_offline_migration.py` uses internally.

```console
$ bun tools/migration/validate_generations.ts .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1
{"dir":".scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1","ok":false,"error":"CoreError: invalid: data directory must be an absolute path"}
exit_code=1
$ bun tools/migration/validate_generations.ts $cwd/.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1
{"dir":"$cwd/.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1","ok":false,"error":"CoreError: invalid: data directory must be an absolute path"}
exit_code=1
$ bun tools/migration/validate_generations.ts /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1
{"dir":"/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1","ok":true,"generation":1,"openInfo":{"mode":"clean","generation":1,"recoveryGeneration":null,"pointedGeneration":1},"counts":{"items":5,"versions":6,"blocks":74,"passages":0,"agentCitations":0,"readingEvents":4,"notes":0,"noteRevisions":0,"noteLinks":0,"tags":7,"relations":4,"agentTasks":3,"readingRecommendations":2,"savedViews":0}}
exit_code=0
```

Count agreement for the chosen store and the nine-library report:

```console
$ jq -c '.libraries[] | select(.name == "relations-tags-bl2-relations-pi") | {name, readingRecommendations: .counts.readingRecommendations}' .scratch/nsh-migration/runs/offline-migration-proof/verification.json
{"name":"relations-tags-bl2-relations-pi","readingRecommendations":2}
$ sqlite3 .scratch/nsh-migration/baseline/dbs/relations-tags-bl2-relations-pi/reader.db 'select count(*) from reading_recommendations;'
2
$ jq '[.libraries[].counts.agentTasks] | add' .scratch/nsh-migration/runs/offline-migration-proof/verification.json
15
$ jq '[.libraries[].counts.readingRecommendations] | add' .scratch/nsh-migration/runs/offline-migration-proof/verification.json
3
```

`tools/migration/validate_generations.ts` was read at this head. Its `counts` object includes `readingRecommendations: (state.readingRecommendations ?? []).length`. `verify_offline_migration.py` compares those validator counts with `migration-report.json` for every key in `COUNTS` and exited 0.

### Gate 3: legacy artifacts

```console
$ git ls-files .mygo
exit_code=0
$ git check-ignore -v .mygo/
.gitignore:19:.mygo/	.mygo/
exit_code=0
$ test -e .mygo && echo present || echo absent
absent
```

`git show --stat` at the head confirms the two tracked `.mygo` files were deleted in `481152b`:

```console
$ git show --stat --oneline --decorate 481152b
481152b (HEAD -> nsh-migration/autopilot-full) fix(migration): preserve reading recommendations and correct review findings
 .gitignore                                         |    1 +
 .mygo/native/Package.swift                         |   18 -
 .mygo/native/Sources/Sqlitecore                    |    1 -
 ... (51 files changed in the commit)
```

Full stat output was read and contains no added `.mygo` path.

Runtime manifest and symlink checks:

```console
$ git ls-files | grep -E '(^|/)(go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$' || true
(no output)
$ git grep -n -E 'react-dom|node_modules|github.com/egoist/mygo|Sqlitecore|frontend' -- nsh nsh.json || true
nsh/tsconfig.json:4:  "exclude": ["../frontend", "../node_modules", "../.scratch"]
$ find nsh -type l -print
(no output)
$ printf '%s\n' 'nsh/nsh.lock:'; cat nsh/nsh.lock
nsh/nsh.lock:
{
  "version": 2,
  "packages": []
}
```

A first grep probe used an unbalanced pattern and failed:

```console
$ git grep -n -E "from [\"']react|require\\([\\\"']react|react-dom|node_modules|github\\.com/egoist/mygo|Sqlitecore" -- nsh nsh.json || true
fatal: command line, 'from ["']react|require(["']react|react-dom|node_modules|github.com/egoist/mygo|Sqlitecore': parentheses not balanced
```

The corrected probes found no React import:

```console
$ git grep -n 'from "react"' -- nsh nsh.json || true
(no output)
$ grep -n -E 'frontend|node_modules|Cargo|go\.mod|Sqlitecore|mygo' nsh
nsh/tsconfig.json:4: "exclude": ["../frontend", "../node_modules", "../.scratch"]
```

The `tsconfig.json` line is an exclusion pattern for paths outside `nsh/`. Neither path exists, neither is imported, and neither appears in the built app. It is not a runtime path.

Built package scan:

```console
$ find ".scratch/nsh-migration/runs/verify-fix/package/Max Reader.app" -type f | grep -E '(^|/)(go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|package\.json|node_modules|react|Sqlitecore|libSqlitecore)' || true
(no output)
$ find ".scratch/nsh-migration/runs/verify-fix/package/Max Reader.app" -type l -print
(no output)
```

### Gate 4: packaged visual run

Baseline appearance and processes:

```console
$ defaults read -g AppleInterfaceStyle || echo Light
Dark
$ pgrep -af "Max Reader|Max-Reader|slice1_fixture_server|nsh package|packaged_visual" || true
4118
38264
38271
89827
$ ps -p 4118,38264,38271,89827 -o pid,ppid,command
  PID  PPID COMMAND
 4118     1 /opt/homebrew/Cellar/python@3.15/3.15.3/Frameworks/Python.framework/Versions/3.15/Resources/Python.app/Contents/MacOS/Python tools/verify/slice1_fixture_server.py --port 8939 --pdf /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/acceptance-probe/fixture.pdf
89827     1 /opt/homebrew/Cellar/python@3.15/3.15.3/Frameworks/Python.framework/Versions/3.15/Resources/Python.app/Contents/MacOS/Python tools/verify/slice1_fixture_server.py --port 8935 --pdf .scratch/nsh-migration/runs/acceptance-probe/fixture.pdf
```

PIDs 38264 and 38271 were gone by the time they were inspected. The two surviving PIDs are orphan fixture servers from earlier acceptance-probe runs.

Build and app path:

```console
$ cd nsh && nsh package --target macos --out ../.scratch/nsh-migration/runs/verify-fix/package
✓ built App.tsx (2.4 MB js, 3.2 MB bytecode, 724ms)
✓ packaged ../.scratch/nsh-migration/runs/verify-fix/package/Max Reader.app (253ms)
exit_code=0
$ find .scratch/nsh-migration/runs/verify-fix/package -maxdepth 1 -name "*.app" -print
.scratch/nsh-migration/runs/verify-fix/package/Max Reader.app
```

Visual run:

```console
$ python3 tools/verify/packaged_visual.py --app "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-fix/package/Max Reader.app"
{
  "ok": true,
  "appearanceBefore": "dark",
  "shots": [
    "packaged-empty-light.png",
    "packaged-empty-dark.png",
    "packaged-empty-narrow.png",
    "packaged-keyboard-focus.png",
    "packaged-keyboard-capture.png",
    "packaged-seeded-light.png",
    "packaged-long-title.png",
    "packaged-narrow-details.png",
    "packaged-seeded-dark.png"
  ]
}
evidence: /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui
exit_code=0
```

Byte comparison and hashes:

```console
$ for f in packaged-seeded-light.png packaged-long-title.png packaged-narrow-details.png; do if cmp -s docs/.../packaged-empty-light.png docs/.../$f; then echo "$f IDENTICAL"; else echo "$f DIFFERENT"; fi; done
packaged-seeded-light.png DIFFERENT
packaged-long-title.png DIFFERENT
packaged-narrow-details.png DIFFERENT
$ shasum -a 256 docs/.../packaged-empty-light.png docs/.../packaged-seeded-light.png docs/.../packaged-long-title.png docs/.../packaged-narrow-details.png
68161f267a461d0b3018a86768e2adf9b9b4f1dcb8562aa5c5242c4b5a90766d  docs/pstack/nsh-migration/evidence/ui/packaged-empty-light.png
2bfc5325d36dd5e204f109199074eccc708149b1a73577cc59910ff8be9fe8d6  docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png
6b35bf5fb7ec6ce213185620f9a6e8df5d4d1c08ace7a0d80d9f63f855cdd9d6  docs/pstack/nsh-migration/evidence/ui/packaged-long-title.png
8950b9a77e2386b351445c7f27dd2d06807c1f8e681b956243773c9729115556  docs/pstack/nsh-migration/evidence/ui/packaged-narrow-details.png
```

OCR tool:

```console
$ command -v tesseract || true
/opt/homebrew/bin/tesseract
```

The first OCR grep searched line-by-line and printed no matches because the screenshots wrap the title over several lines. The normalized rerun reads:

```console
$ for f in packaged-seeded-light.png packaged-long-title.png packaged-narrow-details.png; do echo "FILE $f"; tesseract docs/pstack/nsh-migration/evidence/ui/$f stdout 2>/dev/null | tr '\n' ' ' | grep -E -o 'NSH slice one fixture|A deliberately long synthetic article title|Details' || true; done
FILE packaged-seeded-light.png
A deliberately long synthetic article title
Details
NSH slice one fixture
NSH slice one fixture
A deliberately long synthetic article title
Details
Details
A deliberately long synthetic article title
Details
FILE packaged-long-title.png
A deliberately long synthetic article title
Details
NSH slice one fixture
NSH slice one fixture
A deliberately long synthetic article title
Details
A deliberately long synthetic article title
Details
Details
A deliberately long synthetic article title
Details
FILE packaged-narrow-details.png
A deliberately long synthetic article title
Details
NSH slice one fixture
NSH slice one fixture
A deliberately long synthetic article title
Details
A deliberately long synthetic article title
Details
A deliberately long synthetic article title
Details
```

The unnormalized OCR head for `packaged-seeded-light.png` also showed the fixture title and the long title:

```console
$ tesseract docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png stdout 2>/dev/null | head -40
Max
Reader

Add PDF

Today
Library
Timeline
Insights
Agent
Library

A deliberately long
synthetic article title that
keeps wrapping across
several lines in the narrow
library list, the reader
head, and the Details
pane while its controls
stay on screen and
readable

blog - 2026-12-10

NSH slice one fixture
case 2
blog - 2026-12-10

NSH slice one fixture
blog - 2026-12-10

Stored on this Mac. No account,
no sync. Today works without
an Agent.

Type: All types State: All states Tag: All tags Newest first Clear filters
Saved view name

Save current filters
```

The four PNGs were also opened as images. `packaged-empty-light.png` shows an empty Library. The three seeded images show seeded rows, the long wrapped title, and the narrow Details overlay.

Accessibility report:

```console
$ jq -r '.ok, .appearanceBefore' docs/pstack/nsh-migration/evidence/ui/packaged-visual-report.json
true
dark
$ jq -r '.ax.seeded[] | select(.name != null and (.name | contains("NSH slice one fixture"))) | .name' docs/pstack/nsh-migration/evidence/ui/packaged-visual-report.json
NSH slice one fixture case 2
NSH slice one fixture
Relation target: NSH slice one fixture case 2
Relation target: NSH slice one fixture
```

Appearance and processes after the run:

```console
$ defaults read -g AppleInterfaceStyle || echo Light
Dark
$ pgrep -af "Max Reader|Max-Reader|slice1_fixture_server|nsh package|packaged_visual" || true
4118
15787
15789
89827
$ ps -p 15787,15789 -o pid,ppid,lstart,command
  PID  PPID STARTED                      COMMAND
$ ps -axo pid,ppid,lstart,command | grep -E "Max Reader|Max-Reader|slice1_fixture_server|nsh package|packaged_visual" | grep -v grep || true
 4118     1 Fri Dec 11 03:32:56 2026     /opt/homebrew/Cellar/python@3.15/3.15.3/Frameworks/Python.framework/Versions/3.15/Resources/Python.app/Contents/MacOS/Python tools/verify/slice1_fixture_server.py --port 8939 --pdf /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/acceptance-probe/fixture.pdf
89827     1 Fri Dec 11 01:52:18 2026     /opt/homebrew/Cellar/python@3.15/3.15.3/Frameworks/Python.framework/Versions/3.15/Resources/Python.app/Contents/MacOS/Python tools/verify/slice1_fixture_server.py --port 8935 --pdf .scratch/nsh-migration/runs/acceptance-probe/fixture.pdf
```

PIDs 15787 and 15789 were transient shell matches and were gone when inspected. No packaged app process from this verification remains. Appearance was restored to dark.

### Gate 5: changed docs against code at this head

The four named docs were read in full: `ts-offline-migration.md`, `data-contract.md`, `evidence/acceptance.md`, and `equivalence-matrix.md`. `ts-offline-migration.md` and `data-contract.md` had no unstaged diff at start. `acceptance.md` and `equivalence-matrix.md` had unstaged changes at start that update the head and add the recommendation claims. Those diffs were read:

```console
$ git diff -- docs/pstack/nsh-migration/evidence/acceptance.md docs/pstack/nsh-migration/equivalence-matrix.md
# acceptance.md: head 5bd851d -> 481152b; package 56,231,952 -> 56,233,153 bytes; perf numbers updated; added:
# "Agent reading recommendations are preserved by the converter and validator,
#  but the Today UI still returns an empty `recommendations` list."
# equivalence-matrix.md: head 5bd851d -> 481152b; added:
# "| Migration | Agent reading recommendations and their dismissals survive | PASS | `readingRecommendations[]` keeps all 3 rows including the dismissed one; validator and offline proof counts match |"
```

The key claims were checked against code:

```console
$ grep -n "recommendations: \[\]" nsh/src/core/service.ts
1484:      recommendations: [],
$ grep -n "readingRecommendations" nsh/src/core/types.ts
988:  readingRecommendations?: ReadingRecommendationRecord[];
1021:    readingRecommendations: [],
$ grep -n "ReadingRecommendationRecord" nsh/src/core/types.ts
772:export type ReadingRecommendationRecord = {
773:  id: string;
774:  contentId: string;
775:  taskId: string;
776:  reason: string;
777:  status: "suggested" | "dismissed";
778:  createdAtMs: number;
779:  dismissedAtMs: number | null;
780:};
$ grep -n "reading_recommendations" tools/migration/legacy_sqlite_to_json.py | head
51: "reading_recommendations": ["recommendation_id", "content_id", "task_id", "reason", "status", "created_at_ms", "dismissed_at_ms"],
203: recommendation_rows = select("reading_recommendations", "status, created_at_ms, recommendation_id")
767: reading_recommendations = []
768: for row in recommendation_rows:
769:   if row["content_id"] not in item_ids:
770:     raise ConversionError(f"recommendation {row['recommendation_id']} references unknown content {row['content_id']}")
771:   if row["task_id"] not in task_ids:
772:     raise ConversionError(f"recommendation {row['recommendation_id']} references unknown task {row['task_id']}")
773:   if row["status"] not in ("suggested", "dismissed"):
774:     raise ConversionError(f"recommendation {row['recommendation_id']} has invalid status")
775:   reading_recommendations.append({
940: "readingRecommendations": reading_recommendations,
980: "readingRecommendations": len(reading_recommendations),
```

`service.ts:1484` proves the acceptance gap. The converter mapping and the state prove the migration PASS rows. The matrix Today row is `BLOCKED` for recommendations, so it agrees with `service.ts`.

The `ts-offline-migration.md` line saying "these 11 names" was checked against the report. It counts the ten unconverted names plus `schema_migrations` as `validatedOnly`, not eleven unconverted names:

```console
$ grep -n "these 11 names" docs/pstack/nsh-migration/ts-offline-migration.md
100:The proof run leaves these 11 names in `migration-report.json` for every library; it never calls them converted.
$ jq -r ".libraries[0].unconvertedTables[]" .scratch/nsh-migration/runs/offline-migration-proof/verification.json
agent_task_inputs
resources
search_chunks
search_chunks_config
search_chunks_content
search_chunks_data
search_chunks_docsize
search_chunks_idx
tag_delete_proposals
tag_pins
$ jq -c "{validatedOnly: [.validatedOnly[].table], unconverted: [.unconverted[].table]}" .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/migration-report.json
{"validatedOnly":["schema_migrations"],"unconverted":["agent_task_inputs","resources","search_chunks","search_chunks_config","search_chunks_content","search_chunks_data","search_chunks_docsize","search_chunks_idx","tag_delete_proposals","tag_pins"]}
```

One failed probe used the wrong report path:

```console
$ jq -c "{validatedOnly: [.validatedOnly[].table], unconverted: [.unconverted[].table]}" .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/migration-report.json
jq: error: Could not open file .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/migration-report.json: No such file or directory
exit_code=2
$ find .scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi -name migration-report.json -print
.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run2/migration-report.json
.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/rollback/migration-report.json
.scratch/nsh-migration/runs/offline-migration-proof/relations-tags-bl2-relations-pi/run1/migration-report.json
```

No claim in the four docs was contradicted by the code at this head.

## Final state

```console
$ test -e docs/pstack/nsh-migration/review/final-fix-verification.md && echo exists || echo absent
absent
$ git status --porcelain=v1
 M docs/pstack/nsh-migration/equivalence-matrix.md
 M docs/pstack/nsh-migration/evidence/acceptance.md
 M docs/pstack/nsh-migration/evidence/ui/narrow-details.png
 M docs/pstack/nsh-migration/evidence/ui/narrow-reader.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-capture.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-long-title.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-narrow-details.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png
 M docs/pstack/nsh-migration/evidence/ui/packaged-visual-report.json
```

The status above was captured before this report was written. It is unchanged from the initial status. The required commands regenerated evidence under `docs/pstack/nsh-migration/evidence/ui/`; no other tracked file was changed.

## Remaining defects

None.

Non-blocking observations:

- Two orphan `slice1_fixture_server.py` processes on ports 8939 and 8935 were present before this verification and remain. They came from earlier `acceptance-probe` runs, not from this fix round.
- `nsh/tsconfig.json` still excludes `../frontend` and `../node_modules`. Those paths do not exist, are not imported, and are absent from the built app. They are stale exclusion strings, not runtime paths.
