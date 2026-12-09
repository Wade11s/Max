# Debug package

`build_app.py` produces the local debug `Max Reader.app` used by final acceptance. It does not publish, notarize, or create a disk image.

```sh
bun install --frozen-lockfile
python3 tools/package/build_app.py
python3 tools/package/verify_app.py
```

Outputs:

- `build/package/darwin-arm64/Max Reader.app`
- `build/package/asset-manifest.json`

The bundle contains the e2e executable, `Contents/Resources/libSqlitecore.dylib` from MyGo 0.11.1, `Contents/Resources/pdfium.wasm` from go-pdfium 1.21.6, and `Contents/Resources/third-party/` with `THIRD_PARTY_NOTICES.md` and the license texts.

`build_app.py` fails when the release binary links the MyGo automation plugin, when the SQLite library does not match MyGo's published darwin-arm64 hash, when the PDFium module differs from go-pdfium, when a required notice is missing, when the signature does not verify, when the bundle exceeds 250 MiB, or when the packaged executable lacks `-tags e2e`.

`verify_app.py` reruns those checks against an existing manifest, except the signature. It also builds a fresh release binary without the automation plugin.

# Rebuild on main

`sync_main_build.py` keeps `build/package-main` at the current `main` HEAD, using the same `reader_verify.py package` command and the same `asset-manifest.json`. Install the hooks once per clone:

```sh
sh tools/package/install_hooks.sh
```

That sets `core.hooksPath` to the checked-in `.githooks` directory and makes the hook scripts executable. Hooks already installed under `.git/hooks` stop running. Undo with `git config --unset core.hooksPath`.

| Hook | Runs after |
| --- | --- |
| `post-checkout` | switching branches; a file checkout is ignored |
| `post-merge` | `git merge` or a non-rebase `git pull` |
| `post-commit` | a commit, including a cherry-pick |
| `post-rewrite` | `git commit --amend` or `git rebase` |

Each hook starts the syncer in the background and returns at once, so a git command never waits for a build. The hooks only trigger; branch and HEAD checks live in the syncer. Every run takes `build/package-main.lock`, re-reads the branch and HEAD, and builds nothing unless the branch is `main`. A detached run appends its status line to `build/package-main.log`.

Run the same sync by hand when a hook did not see the change: `git reset`, a clone without `core.hooksPath` set, or any other way HEAD moved without a hook that triggers. The syncer compares the published manifest against the current HEAD, so an uncommitted edit in the working tree is not a reason to rebuild; a commit moves HEAD and does trigger one.

```sh
python3 tools/package/sync_main_build.py
python3 tools/package/sync_main_build.py --branch feat/main-build-automation
python3 tools/package/sync_main_build.py --detach --trigger manual
```

The status line is one JSON object. `built`, `unchanged`, and `skipped` exit 0. `superseded` means HEAD moved during every attempt. `failed` carries the build error.

How a run converges on the app for the current HEAD:

- The build lands in `build/package-main-stage-<id>` and is renamed into `build/package-main` only when the manifest `gitHead` and the live HEAD still agree. A bundle built for an older HEAD is thrown away and the run starts again from the new HEAD.
- The published bundle is renamed to `build/package-main-previous` for the length of the swap. A run interrupted there leaves the backup and the missing bundle behind, and the next run restores or discards them before it builds.
- An existing bundle whose manifest matches HEAD and whose executable hash still matches is left alone. A hook that changes nothing costs milliseconds.
- The manifest records `gitDirty` from the build's working tree, but the local comparison is HEAD-only and does not gate on it. The CI job does: it fails unless `gitHead` is the commit under test and `gitDirty` is false.
- Runs are serialized by the lock, so a slow build for an old HEAD cannot replace a newer bundle.
- Nothing is written to git. `build/` is ignored.

The hooks inherit the `PATH` of the git command that ran them, so that `PATH` needs `bun`, `go`, and `python3` on it.

# CI package

The `package` job in `.github/workflows/go.yml` runs after `test` on every push to `main` and every pull request. A newer push to the same ref cancels a run already in flight, so the newest commit is the one that gets packaged; a cancelled older run leaves no artifact. The job packages with `reader_verify.py package --out build/package-main`, checks the result with `verify_app.py` and `codesign --verify --deep --strict`, and asserts the manifest `gitHead` equals the commit under test with `gitDirty` false. Both the workflow and `sync_main_build.py` require `reader_verify.py package` to exit 0 and fail on any other exit code. The CLI prints `"ok": true` with the manifest on success.

Each run uploads an artifact named `max-reader-darwin-arm64-<commit sha>`, kept 14 days, containing:

- `max-reader-darwin-arm64-<commit sha>.zip`, the `.app` packed with `ditto -c -k --keepParent --noextattr --norsrc`, so it unpacks with any zip tool and the ad hoc signature still verifies
- `asset-manifest-<commit sha>.json`

The manifest records the commit SHA and the executable hash, so a downloaded zip is traceable to its commit. Nothing is written back to the branch. Download the artifact from the run page, or with `gh run download <run-id> -n max-reader-darwin-arm64-<sha>`.
