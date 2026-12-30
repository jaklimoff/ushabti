#!/bin/sh
# The loop's check for one task (the owner, 2026-10-08; USH-622). Under five
# minutes is the goal, on the first round and on every round after it. It runs:
#
# - format, lint and types, with Prettier's and ESLint's caches kept between
#   rounds in node_modules/.cache, which git ignores;
# - in the unit job's Playwright image, through .setmaat/release/unit.sh, never on
#   this Mac (USH-691): the unit tests the change reaches (vitest --changed
#   against the merge base with main) and every test file that names a changed
#   file by its path, as float-tokens.test.ts names board.module.css; all of
#   them when vitest.config.ts, src/test/, package.json or package-lock.json
#   changed. With Docker down the round fails with unit.sh's sentence;
# - on a throwaway server of this checkout's own build (.setmaat/e2e.sh): the
#   @smoke specs, the specs the task changed and the specs that failed in the
#   round before. Every spec runs instead when the harness changed since main
#   and since the round before: e2e/helpers.ts, src/test/fixtures, or
#   playwright.config.ts outside `webServer.env` (.setmaat/rounds.mjs says
#   why the server's environment is left out).
#
# What a round skips the release check runs (.setmaat/release/unit.sh and
# .setmaat/e2e.sh, every unit test and every spec), and so does CI after the
# push, so nothing red reaches a release. nice, four CPUs for the unit tests
# (unit.sh) and at most four Playwright workers (e2e.sh), because other
# projects' agents share this Mac.
#
# `sh .setmaat/check.sh --plan` prints what a round would run, the unit test
# files among it, and runs nothing.
set -eu
cd "$(dirname "$0")/.."

plan=""
[ "${1:-}" = "--plan" ] && plan=1
run() {
  if [ -n "$plan" ]; then printf "plan:"; printf " %s" "$@"; echo; else "$@"; fi
}

# What the task changed: its commits since main, edits not committed yet, and
# new files. The base is the local main, which runs ahead of origin in a batch.
base=$(git merge-base main HEAD)
changed=$( { git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u)

# The round before, kept per branch outside the worktree, so the next builder
# of the same branch goes on from it.
branch=$(git rev-parse --abbrev-ref HEAD)
state="${USHABTI_CHECK_STATE:-$HOME/.local/state/ushabti/checks}/$(printf "%s" "$branch" | tr '/' '_').json"

run nice -n 10 npm run format:check -- --cache --cache-location node_modules/.cache/prettier/.prettier-cache
run nice -n 10 npm run lint -- --cache --cache-location node_modules/.cache/eslint/ --cache-strategy content
run nice -n 10 npm run typecheck

# No unit test reaches the dev database: npm test passed with
# DATABASE_URL=postgres://invalid on 2026-10-12 (USH-315). The tests run in
# the unit job's image through unit.sh, never on this Mac: a browser test can pass
# here and fail on Linux, where the fallback font draws another height (v0.82.0).
if printf "%s\n" "$changed" | grep -qE '^(vitest\.config\.ts|src/test/|package(-lock)?\.json$)'; then
  echo "check: the unit tests' setup changed, so every unit test, in CI's image"
  run sh .setmaat/release/unit.sh
else
  # Vitest follows the imports from each changed file to the tests that reach
  # it. A test that reads a file by its path imports nothing, so a test that
  # names a changed file joins them: its path from the folder above, as
  # "board/board.module.css" inside "components/board/board.module.css", or
  # its bare name in a test of the same folder, as off-board.test.ts reads
  # "Inbox.tsx" by __dirname. A test that failed in a round is picked again in
  # the next, because the diff against main still holds what picked it.
  echo "check: the unit tests the change reaches or that name a changed file, since $base, in CI's image"
  # A list that failed stops the round, rather than run fewer tests in quiet.
  reached=$(nice -n 10 node_modules/.bin/vitest list --changed "$base" --filesOnly)
  names=$(printf "%s\n" "$changed" | awk -F/ 'NF { print (NF > 1 ? $(NF-1) "/" : "") $NF }')
  tests=$(
    {
      printf "%s\n" "$reached" | sed 's/^\[[^]]*\] //'
      [ -z "$names" ] || printf "%s\n" "$names" | grep -rlF -f - --include='*.test.ts' --include='*.test.tsx' src || true
      printf "%s\n" "$changed" | while IFS= read -r f; do
        [ -n "$f" ] && [ -d "$(dirname "$f")" ] || continue
        find "$(dirname "$f")" -maxdepth 1 \( -name '*.test.ts' -o -name '*.test.tsx' \) -exec grep -lF -- "$(basename "$f")" {} + || true
      done
    } | sed 's#^\./##' | grep -E '^src/.*\.test\.tsx?$' | sort -u
  )
  if [ -z "$tests" ]; then
    echo "check: no unit test reaches the change or names a changed file"
  else
    echo "check: $(printf "%s\n" "$tests" | wc -l | tr -d ' ') unit test files:"
    printf "%s\n" "$tests" | sed 's/^/  /'
    # One file per argument: a path with a bracket or a space stays whole.
    (
      IFS='
'
      set -f
      run sh .setmaat/release/unit.sh $tests
    )
  fi
fi

was=$(node .setmaat/rounds.mjs get "$state" harness)
now=$(node .setmaat/rounds.mjs harness)
if [ "$now" != "$(node .setmaat/rounds.mjs harness "$base")" ] && [ "$now" != "$was" ]; then
  # A change to the harness of the specs can break any of them (USH-310), once:
  # a later round with the same harness runs what failed in this one.
  echo "check: the e2e harness changed, so every spec, the CI way (.setmaat/e2e.sh)"
  set --
else
  # One run: Playwright's --grep reads the file name too, so a spec joins the
  # smoke tests by its name.
  specs=$( { printf "%s\n" "$changed" | grep -E '^e2e/.*\.spec\.ts$' | sed 's#^e2e/##'; node .setmaat/rounds.mjs get "$state" failed; } | sort -u)
  grep='@smoke'
  for f in $specs; do
    [ -f "e2e/$f" ] && grep="$grep|$(basename "$f" | sed 's/\./\\./g')"
  done
  [ -z "$was" ] || echo "check: a later round: the smoke tests, the task's specs, and what failed before"
  echo "check: e2e --grep \"$grep\""
  set -- --grep "$grep"
fi
[ -z "$plan" ] || { echo "plan: sh .setmaat/e2e.sh${*:+ $*}"; exit 0; }

# The JSON report says which specs failed, for the next round. A run that
# never reached Playwright writes none, and the round before stands.
report="$(pwd)/test-results/check.json"
rm -f "$report"
start=$(date +%s)
status=0
PLAYWRIGHT_JSON_OUTPUT_FILE="$report" sh .setmaat/e2e.sh --reporter=list,json "$@" || status=$?
echo "check: e2e.sh took $(($(date +%s) - start))s"
if failed=$(node .setmaat/rounds.mjs failed "$report"); then
  node .setmaat/rounds.mjs put "$state" "harness=$now" "failed=$failed"
  [ -z "$failed" ] || echo "check: failed, and run again next round: $(echo $failed)"
fi
# A test that passed only on a later try does not fail the round, but it is
# named: one of these was a real fault (USH-778).
node .setmaat/rounds.mjs flaky "$report" | sed 's/^/check: flaky: /' || true
exit "$status"
