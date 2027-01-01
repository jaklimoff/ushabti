#!/bin/sh
# Makes node_modules of the checkout it is called in match its
# package-lock.json (USH-815). A merge of Dependabot changes the lockfile of
# the main checkout and installs nothing, so a release tested the old packages,
# and each builder got a clone of them.
#
# The hash of the lockfile an install was made from is kept in node_modules, so
# a clone of the folder brings it along. When it is the same, this installs
# nothing and prints nothing. It works on the current folder and not on its
# own, because the loop's setup runs the main checkout's copy in a worktree.
set -eu

key="node_modules/.ushabti-key"

# Without the project's own version: a release changes that and no package, and
# would otherwise make every builder after it install again.
want=$(node -e '
  const lock = JSON.parse(require("fs").readFileSync("package-lock.json", "utf8"));
  delete lock.version;
  delete lock.packages?.[""]?.version;
  const hash = require("crypto").createHash("sha256");
  process.stdout.write(hash.update(JSON.stringify(lock)).digest("hex"));
')
[ "$(cat "$key" 2>/dev/null || true)" != "$want" ] || exit 0

failed() {
  echo "packages.sh: $1 failed in $PWD, for the reason above. The next run installs again." >&2
  exit 1
}

echo "packages.sh: no install for this package-lock.json yet, so npm ci"
# First, so an install that stops half way is never taken for a whole one.
rm -f "$key"
nice -n 10 npm ci --no-audit --no-fund || failed "npm ci"
# Each Playwright needs its own build of Chromium. --no: only the one installed.
nice -n 10 npm exec --no -- playwright install chromium || failed "the install of Playwright's Chromium"
echo "$want" >"$key"
