#!/bin/sh
# The tag of the release (USH-311): what CONTRIBUTING.md, "Making a release",
# does by hand. release.yml refuses a tag that disagrees with package.json or
# with the changelog, so all three move in the one commit the tag names.
#
# A merge on GitHub can land while the release runs its tests (USH-814). Then
# no release is made: main is rebased onto origin/main, and the next press of
# Release tests and ships both. A push that fails takes this run's own commit
# and tag back, so that press starts clean.
set -eu

V="${SETMAAT_RELEASE_VERSION:?SETMAAT_RELEASE_VERSION is not set}"
TAG="refs/tags/v$V"
ORIGIN_MAIN="refs/remotes/origin/main"

say() { echo "tag.sh: $*" >&2; }

# No tags: a fetch here must not bring a tag that was not on this machine.
fetch_main() { git fetch -q --no-tags origin "+refs/heads/main:$ORIGIN_MAIN"; }

origin_moved() { [ -n "$(git rev-list -n 1 "HEAD..$ORIGIN_MAIN")" ]; }

# Puts the local commits of main on top of origin/main, and ends the run: what
# came from origin was not tested, so this release does not go on.
rebase_and_stop() {
  old=$(git rev-parse HEAD)
  arrived=$(git log --reverse --format='  %h %s' "HEAD..$ORIGIN_MAIN")
  say "origin/main has commits that this release did not test:"
  echo "$arrived" >&2
  # No other branch moves with main, whatever the person's git config says.
  if ! git rebase -q --no-update-refs "$ORIGIN_MAIN" >&2; then
    git rebase --abort >/dev/null 2>&1 || true
    if [ "$(git rev-parse HEAD)" = "$old" ]; then
      say "main could not be rebased onto origin/main, and stays as it was. No release was made."
    else
      say "main could not be rebased onto origin/main, and the rebase could not be aborted. Look at git status."
    fi
    say "Run this by hand: cd \"$PWD\" && git rebase origin/main"
    say "Solve the conflict, run npm ci if package-lock.json changed, and press Release again."
    exit 1
  fi
  say "main is rebased onto origin/main. No release was made."
  # The end to end tests and the builders use the packages of this checkout.
  if ! git diff --quiet "$old" HEAD -- package-lock.json; then
    say "package-lock.json changed, so npm ci"
    if ! npm ci --no-audit --no-fund >&2; then
      say "npm ci failed. Run it by hand in $PWD, then press Release again."
      exit 1
    fi
  fi
  say "Press Release again: it tests the new commits and ships them too."
  exit 1
}

before=""
commit=""
tag=""

# Takes back what this run made, and nothing else: the tag only while it is the
# object made here, main only while it is at the commit made here.
take_back() {
  if [ -n "$tag" ] && ! git update-ref -d "$TAG" "$tag"; then
    say "the tag v$V is not the one this run made, so it stays."
  fi
  head=$(git rev-parse HEAD)
  if [ -n "$commit" ] && [ "$head" = "$commit" ]; then
    # --keep, not --hard: it refuses to drop a change somebody made meanwhile.
    git reset -q --keep "$before" && return 0
  elif [ -z "$commit" ] && [ "$head" = "$before" ]; then
    git restore --source="$before" --staged --worktree -- \
      CHANGELOG.md package.json package-lock.json && return 0
  fi
  say "main could not be put back to $before. Look at git status and git log."
  return 1
}

# A step between the first change and the push failed.
undo() {
  status=$?
  trap - EXIT
  rm -f CHANGELOG.md.tmp
  if take_back; then
    say "a step before the push failed. What this run made is taken back."
  fi
  exit "$status"
}

branch=$(git rev-parse --abbrev-ref HEAD)
if [ "$branch" != "main" ]; then
  say "the checkout is on $branch, not main. Nothing was done."
  exit 1
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  say "a tracked file has a change. Nothing was done."
  git status --short --untracked-files=no >&2
  exit 1
fi
# A non-empty line between "## Unreleased" and the next "## " heading.
entries=$(awk '/^## /{inside=($0=="## Unreleased"); next} inside && NF' CHANGELOG.md)
if [ -z "$entries" ]; then
  say "\"## Unreleased\" in CHANGELOG.md has no entry. Nothing was done."
  exit 1
fi
if git show-ref --verify --quiet "$TAG"; then
  say "the tag v$V is on this machine already. Nothing was done."
  exit 1
fi
if ! there=$(git ls-remote origin "$TAG") || ! fetch_main; then
  say "origin could not be read. Nothing was done."
  exit 1
fi
if [ -n "$there" ]; then
  say "the tag v$V is on origin already. Nothing was done."
  exit 1
fi
if origin_moved; then
  rebase_and_stop
fi
echo "tag.sh: main is clean, has all of origin/main, and Unreleased has entries"

before=$(git rev-parse HEAD)
trap undo EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

today=$(date +%F)
awk -v heading="## $V — $today" '
  added == 1 { if (NF) print ""; added = 2 }
  { print }
  $0 == "## Unreleased" && !added { print ""; print heading; added = 1 }
' CHANGELOG.md >CHANGELOG.md.tmp
mv CHANGELOG.md.tmp CHANGELOG.md
echo "tag.sh: CHANGELOG.md has ## $V — $today"

npm version "$V" --no-git-tag-version >/dev/null
echo "tag.sh: package.json and package-lock.json are at $V"

git add CHANGELOG.md package.json package-lock.json
git commit -q -m "Release $V"
commit=$(git rev-parse HEAD)
git tag -a "v$V" -m "v$V"
tag=$(git rev-parse "$TAG")
echo "tag.sh: committed Release $V and tagged v$V"

# From here the tag may be on origin, so a signal takes nothing back.
trap - EXIT HUP INT TERM

# One push for both, so main never names a release whose tag is missing.
if answer=$(git push -q --atomic origin main "v$V" 2>&1); then
  [ -z "$answer" ] || echo "$answer"
  echo "tag.sh: pushed main and v$V"
  exit 0
fi
say "the push failed:"
echo "$answer" >&2

# A push with no answer may have landed, so origin is asked, more than once.
asked=""
for wait in 0 5 15; do
  sleep "$wait"
  if there=$(git ls-remote origin "$TAG"); then
    asked=yes
    break
  fi
done
if [ "${there%%[!0-9a-f]*}" = "$tag" ]; then
  # The push is atomic: where this tag is, main is too. The release goes on.
  say "the push was not answered, but main and v$V are on origin. Nothing was taken back, and the release goes on."
  exit 0
fi

take_back || exit 1
say "the commit and the tag of this run are taken back."
if [ -z "$asked" ]; then
  say "origin did not answer, so it is not known if v$V is there. Before you press Release again, run: git ls-remote origin $TAG"
  exit 1
fi
if ! fetch_main; then
  say "origin/main could not be read after that. Press Release again when origin answers."
  exit 1
fi
if origin_moved; then
  rebase_and_stop
fi
say "origin/main did not move, so the push failed for the reason above. Solve it, and press Release again."
exit 1
