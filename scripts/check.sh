#!/bin/bash
# Runs the checks that must pass before a PR: typecheck, lint, unit tests, build.
# Same checks as .github/workflows/ci.yml. Runs every check and reports what failed.
cd "$(dirname "$0")/../web" || exit 1

if [ ! -d node_modules ]; then
  npm ci || exit 1
fi

failed=()
for check in typecheck lint test build; do
  echo "== npm run $check"
  if ! npm run "$check"; then
    failed+=("$check")
  fi
done

if [ ${#failed[@]} -gt 0 ]; then
  echo "Checks failed: ${failed[*]}"
  exit 1
fi
echo "All checks passed: typecheck, lint, test, build"
