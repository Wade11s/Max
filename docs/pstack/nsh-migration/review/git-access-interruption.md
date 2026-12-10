# Git access interruption

At 2026-12-10T20:12Z every `git` invocation in this worktree failed with `fatal: unable to access '/Users/hwj/Desktop/SI/Max/.git/config': Operation not permitted`. The failure also occurs in the main checkout, with `/usr/bin/git` and Homebrew git, and with explicit `GIT_DIR`/`GIT_COMMON_DIR`. Plain `head` on the same file succeeds and the file is owned by `hwj:staff` with mode `0644`, so this is a macOS process-level denial rather than a worktree content problem.

Commits up to `3da5ed6` were made before the interruption. Work after that point is not claimed as committed until `git log` and `git status` succeed again. No attempt is made to change permissions on the real repository or to use another checkout as a workaround.

At 2026-12-10T16:47Z the denial still reproduces. The saved views/settings and Agent runner/UI units are implemented, tested, independently reviewed PASS, and packaged, but remain uncommitted. Current evidence points to `runs/ts-packaged/ts-agent-final-4`; this document does not claim a new commit.
