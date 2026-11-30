#!/usr/bin/env bash
# Run EVERY check (all of them, even after a failure) and report each; exits non-zero if any failed. Use before committing: `bash scripts/check-all.sh`
set -u
cd "$(dirname "$0")/.."
fail=0
step() { printf "\n== %s\n" "$1"; shift; if "$@"; then echo "   OK"; else echo "   FAILED"; fail=1; fi; }
step "typecheck" npm run -s typecheck
step "lint" npm run -s lint
step "unit tests" npx vitest run tests/unit --reporter=dot
step "integration tests (wipes + uses the local database)" npm run -s test:int -- --reporter=dot
# The browser suite turns the optional features on (see playwright.config.ts). FEATURE_MAP also changes the Content-Security-Policy, which is
# fixed when the app is BUILT, so the build the browser tests use must be built with the same flag.
step "build" env FEATURE_MAP=true npm run -s build
step "e2e tests (seeds its own world)" npm run -s test:e2e
echo; [ $fail -eq 0 ] && echo "ALL CHECKS PASSED" || { echo "SOMETHING FAILED: do not commit"; exit 1; }
