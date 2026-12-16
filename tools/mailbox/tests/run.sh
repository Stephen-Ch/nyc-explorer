#!/usr/bin/env bash
# Plan 80 S0 tests. Needs node 20+, git, pwsh 7.4. No global or system git config (as on Vagon).
set -euo pipefail
cd "$(dirname "$0")"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
node --test --test-concurrency=1 check.test.mjs static.test.mjs watcher.test.mjs
