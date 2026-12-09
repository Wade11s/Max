#!/bin/sh
set -eu
root="$(git rev-parse --show-toplevel)"
git -C "$root" config core.hooksPath .githooks
for hook in post-checkout post-merge post-commit post-rewrite; do
    chmod +x "$root/.githooks/$hook"
done
printf 'core.hooksPath=%s\n' "$(git -C "$root" config --get core.hooksPath)"
