#!/bin/sh
# The deploy of the release (USH-311). The tag starts docker.yml on GitHub, so
# the image is not there yet when this starts. It waits for the image, then
# writes the version into apps/ushabti/versions.env of the private
# jaklimoff/infra repo and pushes; that repo's deploy-ushabti workflow backs the
# database up and rolls out, and this waits for its result. Nothing here holds
# a cluster credential.
set -eu

# A launchd process has no login shell, so Homebrew is not on its PATH.
PATH="/opt/homebrew/bin:/opt/homebrew/opt/libpq/bin:$PATH"
export PATH

V="${SETMAAT_RELEASE_VERSION:?SETMAAT_RELEASE_VERSION is not set}"
image="jaklimoff/ushabti"
# 45 minutes by default; RELEASE_IMAGE_WAIT cuts it, to try the script.
wait_for="${RELEASE_IMAGE_WAIT:-2700}"
every=30

# A clone of jaklimoff/infra, pushed to with this machine's gh login.
infra="${USHABTI_INFRA:-$HOME/Projects/own/infra}"
if [ ! -d "$infra/.git" ]; then
  echo "deploy.sh: $infra is not a clone of jaklimoff/infra (gh repo clone jaklimoff/infra $infra). Nothing was done." >&2
  exit 1
fi

# How long the swap takes the live board down (USH-810). A loop in the
# background asks /api/health about once a second from the push to the end, and
# the EXIT trap prints one line, also when the deploy fails. It is only a
# measurement: nothing in it may change the exit code or hold the deploy up.
gap_pid=""
gap_dir=""

gap_loop() {
  set +e
  # $! is the curl or the sleep of the moment, so neither outlives the loop.
  trap 'kill "$!" 2>/dev/null; exit 0' TERM
  # $$ is still deploy.sh here: a deploy killed with no trap ends the loop too.
  while kill -0 "$$" 2>/dev/null; do
    : >"$gap_dir/body"
    curl -s -m 2 -o "$gap_dir/body" -w '%{http_code}' "$1/api/health" >"$gap_dir/code" &
    wait "$!"
    code=$(cat "$gap_dir/code")
    now=$(date -u '+%s %H:%M:%S')
    if [ "$code" != "200" ]; then
      [ -s "$gap_dir/down" ] || echo "$now" >"$gap_dir/down"
    elif grep -qF "\"version\":\"$V\"" "$gap_dir/body"; then
      echo "$now" >"$gap_dir/seen"
      if [ -s "$gap_dir/down" ]; then
        echo "$now" >"$gap_dir/up"
        exit 0
      fi
    fi
    sleep 1 &
    wait "$!"
  done
  # The deploy is gone, and its trap may not have run.
  rm -rf "$gap_dir"
}

gap_start() {
  if [ -z "${USHABTI_URL:-}" ]; then
    echo "deploy.sh: USHABTI_URL is not set, so the gap of the board is not measured"
    return 0
  fi
  if ! gap_dir=$(mktemp -d 2>/dev/null); then
    gap_dir=""
    echo "deploy.sh: no temporary folder, so the gap of the board is not measured"
    return 0
  fi
  # Its output goes nowhere: whoever reads this script's pipe must not wait for it.
  gap_loop "${USHABTI_URL%/}" </dev/null >/dev/null 2>&1 &
  gap_pid=$!
}

gap_end() {
  set +e
  [ -n "$gap_pid" ] || return 0
  kill "$gap_pid" 2>/dev/null
  wait "$gap_pid" 2>/dev/null
  down=$(cat "$gap_dir/down" 2>/dev/null)
  up=$(cat "$gap_dir/up" 2>/dev/null)
  if [ -n "$up" ]; then
    echo "deploy.sh: the board was away for $((${up% *} - ${down% *}))s: first failure ${down#* } UTC, first 200 from $V ${up#* } UTC"
  elif [ -n "$down" ]; then
    echo "deploy.sh: the board failed first at ${down#* } UTC, and no 200 from $V came after it, so the gap is not known"
  elif [ -s "$gap_dir/seen" ]; then
    echo "deploy.sh: no gap was seen"
  else
    echo "deploy.sh: no gap was seen, and no answer from $V either"
  fi
  rm -rf "$gap_dir"
}
trap gap_end EXIT

# The same URL as _require-tag in jaklimoff/infra's apps/ushabti/justfile.
url="https://hub.docker.com/v2/repositories/$image/tags/$V"
echo "deploy.sh: waiting for $image:$V on Docker Hub, at most ${wait_for}s"
waited=0
while :; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)
  [ "$code" = "200" ] && break
  if [ "$waited" -ge "$wait_for" ]; then
    echo "deploy.sh: $image:$V is still not on Docker Hub after ${waited}s (HTTP $code). Look at docker.yml on GitHub. Nothing was deployed." >&2
    exit 1
  fi
  step=$every
  [ $((waited + step)) -gt "$wait_for" ] && step=$((wait_for - waited))
  sleep "$step"
  waited=$((waited + step))
done
echo "deploy.sh: $image:$V is on Docker Hub"

cd "$infra"
if [ -n "$(git status --porcelain)" ]; then
  echo "deploy.sh: $infra has uncommitted changes; a person is working there. Nothing was done." >&2
  exit 1
fi
file=apps/ushabti/versions.env
# Three tries: the Cards and Board app repos' CI push to jaklimoff/infra too,
# and one that lands between the pull and the push here gets this push
# rejected as non-fast-forward. Drop this commit, pull the newer main and
# write the version again, rather than fail a release whose image is out.
sha=""
since=""
attempt=1
while :; do
  git pull --ff-only --quiet
  perl -pi -e "s/^USHABTI_VERSION=.*/USHABTI_VERSION=$V/" "$file"
  if git diff --quiet -- "$file"; then
    echo "deploy.sh: $file already names $V; running its workflow again"
    # The moment of the dispatch, five seconds early for a clock that is a
    # little ahead of GitHub's. The run this makes is created after it.
    since=$(date -u -d "@$(($(date -u +%s) - 5))" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null ||
      date -u -r "$(($(date -u +%s) - 5))" +%Y-%m-%dT%H:%M:%SZ)
    gh workflow run deploy-ushabti.yml --repo jaklimoff/infra
    break
  fi
  git commit --quiet -m "deploy ushabti $V" -- "$file"
  if git push --quiet; then
    sha=$(git rev-parse HEAD)
    echo "deploy.sh: pushed $file at $V (${sha%"${sha#???????}"})"
    break
  fi
  # Only this script's own commit goes: the clean-tree check above and the
  # --ff-only pull mean HEAD~1 is what origin had.
  git reset --quiet --hard HEAD~1
  if [ "$attempt" -ge 3 ]; then
    echo "deploy.sh: $file could not be pushed in 3 tries. Nothing was deployed; 'just ushabti deploy $V' in jaklimoff/infra finishes it." >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  echo "deploy.sh: the push was rejected; trying again ($attempt of 3)"
done

gap_start

# The run for that push, or, when it was dispatched, the first dispatch run
# created after the dispatch. GitHub takes a few seconds to list it, and until
# then the newest dispatch run is the previous deploy, which must not be
# watched and reported as this one.
run=""
tries=0
while [ -z "$run" ] && [ "$tries" -lt 24 ]; do
  sleep 5
  tries=$((tries + 1))
  if [ -n "$sha" ]; then
    run=$(gh run list --repo jaklimoff/infra --workflow deploy-ushabti.yml --commit "$sha" \
      --json databaseId --jq '.[0].databaseId // empty')
  else
    run=$(gh run list --repo jaklimoff/infra --workflow deploy-ushabti.yml --event workflow_dispatch \
      --limit 10 --json databaseId,createdAt \
      --jq "[.[] | select(.createdAt >= \"$since\")] | sort_by(.createdAt) | .[0].databaseId // empty")
  fi
done
if [ -z "$run" ]; then
  echo "deploy.sh: no deploy-ushabti run appeared for $V in two minutes. Look at jaklimoff/infra's Actions." >&2
  exit 1
fi
echo "deploy.sh: waiting for https://github.com/jaklimoff/infra/actions/runs/$run"
if ! gh run watch "$run" --repo jaklimoff/infra --exit-status >/dev/null; then
  echo "deploy.sh: the deploy of $V failed: https://github.com/jaklimoff/infra/actions/runs/$run" >&2
  exit 1
fi
echo "deploy.sh: $V is deployed"
