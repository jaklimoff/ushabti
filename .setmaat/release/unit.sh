#!/bin/sh
# The unit tests of a release, the CI way (USH-559): `npm test` in the image
# the unit job of ci.yml runs it in. v0.66.0 was tagged on a commit whose
# browser tests failed on Linux and passed on this Mac (USH-557).
#
# The image is read from ci.yml, so a Playwright bump moves both. The tests run
# on a copy of the checkout inside the container, so the checkout keeps no file
# they write and no Linux node_modules. The Linux install lives in a Docker
# volume named by package-lock.json and the image, so a release with no bump
# installs nothing. Low priority and four CPUs: other agents share this Mac.
#
# It runs the image's own Node, where the unit job puts Node 24 on top with
# setup-node. The failures this exists for are browser ones, which come from
# the image's Chromium and its Linux libraries, not from Node.
#
#   sh .setmaat/release/unit.sh            every unit test
#   sh .setmaat/release/unit.sh <args>     handed to vitest, as `npm test -- <args>`
#   sh .setmaat/release/unit.sh --image    prints the image and runs nothing
set -eu
cd "$(dirname "$0")/../.."

# The unit tests' image: the first Playwright image after `unit:` in ci.yml.
image=$(awk '
  /^  unit:/ { inside = 1; next }
  inside && /^  [a-z][a-z0-9_-]*:/ { exit }
  inside && match($0, /mcr\.microsoft\.com\/playwright:v[0-9.]+-noble/) { print substr($0, RSTART, RLENGTH); exit }
' .github/workflows/ci.yml)
if [ -z "$image" ]; then
  echo "unit.sh: found no Playwright image in the unit job of .github/workflows/ci.yml" >&2
  exit 1
fi
if [ "${1:-}" = "--image" ]; then
  echo "$image"
  exit 0
fi

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "unit.sh: Docker is not running, so the unit tests did not run in CI's image. Start Docker and run the check again." >&2
  exit 1
fi

key=$( { cat package-lock.json; echo "$image"; } | shasum -a 256 | cut -c1-16)
volume="ushabti-unit-$key"
name="ushabti-unit-$$"
copy=$(mktemp -d "${TMPDIR:-/tmp}/ushabti-unit.XXXXXX")
log="$copy.log"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -rf "$copy" "$log" "$copy.status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# The commit with its history, as CI checks it out with fetch-depth 0 (a test
# reads board.mjs with `git show`), and on top of it the files changed and not
# yet committed. Ignored files, node_modules among them, stay behind.
git clone -q --no-hardlinks "$PWD" "$copy/src"
git -C "$copy/src" checkout -q --detach "$(git rev-parse HEAD)"
git ls-files -z -c -o -m --exclude-standard | xargs -0 sh -c '
  for f; do [ -f "$f" ] && printf "%s\0" "$f"; done' sh |
  tar --null -T - -cf - | tar -xf - -C "$copy/src"

echo "unit.sh: npm test in $image (the install is cached in the volume $volume)"
# The volume is node_modules itself, so Node and Vite see an ordinary folder.
{
  status=0
  nice -n 10 docker run --name "$name" --rm --init \
    --cpus=4 --cpu-shares=512 --memory=6g --ipc=host \
    -e CI=true -e NEXT_TELEMETRY_DISABLED=1 -e NO_COLOR=1 \
    -v "$copy/src:/src:ro" \
    -v "$volume:/work/node_modules" \
    -w /work \
    "$image" sh -euc '
      git config --global --add safe.directory "*"
      cp -a /src/. /work/
      want=$(sha256sum package-lock.json | cut -c1-64)
      if [ "$(cat node_modules/.ushabti-key 2>/dev/null)" != "$want" ]; then
        echo "unit.sh: no install for this package-lock.json yet, so npm ci in the image"
        mkdir /tmp/install
        cp package.json package-lock.json /tmp/install/
        (cd /tmp/install && nice -n 10 npm ci --no-audit --no-fund)
        find node_modules -mindepth 1 -maxdepth 1 -exec rm -rf {} +
        cp -a /tmp/install/node_modules/. node_modules/
        echo "$want" > node_modules/.ushabti-key
      fi
      nice -n 10 npm test -- "$@"
    ' sh "$@" || status=$?
  echo "$status" > "$copy.status"
} 2>&1 | tee "$log"
status=$(cat "$copy.status" 2>/dev/null || echo 1)

# Volumes of an older package-lock.json, or another image, are never read again.
for v in $(docker volume ls -q --filter "name=^ushabti-unit-" | grep -v "^$volume$" || true); do
  docker volume rm "$v" >/dev/null 2>&1 || true
done

if [ "$status" -ne 0 ]; then
  echo "unit.sh: the unit tests failed in $image:" >&2
  failed=$(grep -E '^ *FAIL ' "$log" | sed 's/^ */  /' | sort -u || true)
  echo "${failed:-  (no test named: see the output above)}" >&2
  exit 1
fi
echo "unit.sh: the unit tests pass in $image"
