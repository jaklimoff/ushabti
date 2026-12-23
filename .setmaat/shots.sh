#!/bin/sh
# loop.review.shots: the screenshots of the specs that the task
# changed, from the last Playwright run (the check's), for the reviewer
# (USH-308). Playwright saves one at the end of every test; a spec whose end
# state is not the screen saves `seen-<name>.png` itself, and that one wins.
# Then the component tests the task changed, run here with USHABTI_SHOTS, which
# takes the screen at the end of each test (src/test/setup.ts, USH-735): a
# visible change proved by a component test is seen as one proved by a spec.
set -eu
cd "$(dirname "$0")/.."
out=${SETMAAT_SHOTS_DIR:?SETMAAT_SHOTS_DIR is not set}
max=8

# The specs and the component tests the task changed, found as check.sh finds them.
base=$(git merge-base main HEAD)
changed=$( { git diff --name-only --diff-filter=d "$base"; git ls-files --others --exclude-standard; } | sort -u)
specs=$(printf "%s\n" "$changed" | grep -E '^e2e/[^/]+\.spec\.ts$' | sed 's#^e2e/##; s#\.spec\.ts$##' || true)
components=$(printf "%s\n" "$changed" | grep -E '^src/.+\.test\.tsx$' || true)
[ -n "$specs" ] || [ -n "$components" ] || exit 0
mkdir -p "$out"
n=0

# Specs keep half the cap when the check left screens of them, so a changed
# component test file cannot crowd out what a spec shows.
cmax=$max
if [ -n "$specs" ] && [ -d test-results ]; then cmax=$((max - max / 2)); fi

# The tests of one file that the task added or changed: the test each
# changed line of the file sits in, read from the hunks against the base.
touched() {
  lines=$(git diff -U0 "$base" -- "$1" | sed -n -E 's/^@@ [^+]*\+([0-9]+)(,([0-9]+))? @@.*/\1 \3/p')
  [ -n "$lines" ] || lines="1 999999"
  printf "%s\n" "$lines" | awk -v file="$1" '
    { from = $1; count = ($2 == "" ? 1 : $2); for (i = 0; i < count; i++) hit[from + i] = 1 }
    END {
      while ((getline line < file) > 0) {
        n++
        if (match(line, /^[[:space:]]*test\("[^"]*"/)) name = substr(line, index(line, "\"") + 1, RLENGTH - index(line, "\"") - 1)
        # A comment or a blank line heads the next test, not this one.
        if (line ~ /^[[:space:]]*($|\/\*|\*|\/\/)/) continue
        if (hit[n] && name != "" && !(name in said)) { said[name] = 1; print name }
      }
    }'
}
slug() { printf "%s" "$1" | sed -E 's/[^A-Za-z0-9]+/-/g' | cut -c1-90; }

# The component tests take their screens from a run of their own, in this
# Mac's Chromium, outside the lock: they start no server. The tests the task
# touched come first, one file after another, then the rest of each file in
# turn, so every changed file is seen before any file is seen twice.
if [ -n "$components" ]; then
  # Inside the checkout, because Vite serves no file outside it. Ignored by git.
  seen=$PWD/.vitest/shots
  rm -rf "$seen"
  mkdir -p "$seen"
  # A failing test still leaves its screen, and the check already said it failed.
  # shellcheck disable=SC2086
  USHABTI_SHOTS=$seen nice -n 10 npx vitest run $components >/dev/null 2>&1 || true
  order=$seen.order
  : >"$order"
  for f in $components; do
    stem=$(basename "$f" .test.tsx)
    # A screen a test took itself with seen() was asked for, so it leads.
    for shot in "$seen/seen-$stem"-*.png; do
      [ -f "$shot" ] && printf "0 0 %s\n" "$shot" >>"$order"
    done
    rank=0
    touched "$f" | while IFS= read -r name; do
      rank=$((rank + 1))
      shot="$seen/$(slug "$stem-$name").png"
      [ -f "$shot" ] || shot="$seen/seen-$(slug "$stem-$name").png"
      [ -f "$shot" ] && printf "0 %d %s\n" "$rank" "$shot" >>"$order"
    done
    rank=0
    for shot in "$seen/$stem"-*.png; do
      [ -f "$shot" ] || continue
      rank=$((rank + 1))
      printf "1 %d %s\n" "$rank" "$shot" >>"$order"
    done
  done
  for shot in $(sort -n -k1,1 -k2,2 -s "$order" | awk '!seen[$3]++ { print $3 }'); do
    [ "$n" -lt "$cmax" ] || break
    cp "$shot" "$out/"
    n=$((n + 1))
  done
  rm -rf "$seen" "$order"
fi
[ -n "$specs" ] && [ -d test-results ] || { echo "shots: $n"; exit 0; }

# No other end to end run rewrites test-results/ while it is copied (USH-310).
. .setmaat/lock.sh
trap e2e_unlock EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
e2e_lock "shots.sh"

# A folder is `<spec>-<test>-<project>`, so `board-` also starts every folder
# of board-list. The longest spec name that starts the folder owns it. Every
# spec name is short enough to survive Playwright's cut at 60 characters.
all=$(ls e2e | sed -n 's#\.spec\.ts$##p')
for dir in $(ls test-results); do
  [ "$n" -lt "$max" ] || break
  [ -d "test-results/$dir" ] || continue
  case $dir in *-retry[0-9]*) continue ;; esac
  owner=""
  for s in $all; do
    case $dir in "$s"-*) [ ${#s} -gt ${#owner} ] && owner=$s ;; esac
  done
  printf "%s\n" "$specs" | grep -qxF "$owner" || continue
  shot=$(ls "test-results/$dir"/seen-*.png 2>/dev/null | head -n 1 || true)
  [ -n "$shot" ] || shot=$(ls "test-results/$dir"/test-finished-*.png 2>/dev/null | head -n 1 || true)
  [ -n "$shot" ] || continue
  name=$(printf "%s\n" "$dir" | sed -E 's/-(chromium|mail)$//')
  cp "$shot" "$out/$name.png"
  n=$((n + 1))
done
echo "shots: $n"
