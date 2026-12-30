#!/bin/sh
# Starts the shipped server alone, as the image does, and fails unless it
# answers /api/health with 200 (USH-443).
#
# The tests serve `.next/standalone/server.js` from inside the repo, so a
# module the build's trace missed is found in the repo's own `node_modules`
# and nothing fails. The image has no such folder: a missing
# `outputFileTracingIncludes` entry builds, starts, and dies on the first line.
# So this copies what the Dockerfile's runner stage copies to a folder outside
# the repo, where Node can find nothing the trace left out, and runs the
# migration and the server from there, against DATABASE_URL.
#
# It migrates the database as production does, from two runs at once, so a
# caller needs no second `npm run db:migrate`. Run it from the root of a checkout after `npm run build`.
set -eu

[ -f .next/standalone/server.js ] || { echo "standalone-check: no .next/standalone/server.js. Run npm run build first." >&2; exit 1; }
: "${DATABASE_URL:?standalone-check: DATABASE_URL is not set}"

port="${STANDALONE_PORT:-$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})")}"
dir=$(mktemp -d "${TMPDIR:-/tmp}/ushabti-standalone.XXXXXX")
pid=""
finish() {
  [ -z "$pid" ] || kill "$pid" 2>/dev/null || true
  [ -z "$pid" ] || wait "$pid" 2>/dev/null || true
  rm -rf "$dir"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# The same three folders as the runner stage of the Dockerfile.
cp -R .next/standalone/. "$dir/"
mkdir -p "$dir/.next"
rm -rf "$dir/.next/static"
cp -R .next/static "$dir/.next/static"
if [ -d public ]; then cp -R public "$dir/public"; fi

# Nothing draws next/image, so the image ships without its optimiser's
# libraries, about 19 MB. An upgrade of Next could trace them again (USH-784).
heavy=$(find "$dir" \( -path '*/node_modules/sharp' -o -path '*/node_modules/@img' -o -name '*libvips*' \) -print)
[ -z "$heavy" ] || { echo "standalone-check: the server folder holds sharp or libvips:" >&2; echo "$heavy" >&2; exit 1; }
echo "standalone-check: the server folder holds no sharp and no libvips"

cd "$dir"
echo "standalone-check: migrating from $dir, twice at once"
# Two containers of a new version may start together (USH-600). Both runs
# must pass, and each migration must be applied once. On a fresh database a
# run that took no lock fails on the first table the other one made.
node scripts/migrate.mjs >migrate-1.log 2>&1 &
first=$!
node scripts/migrate.mjs >migrate-2.log 2>&1 &
second=$!
status=0
wait "$first" || status=1
wait "$second" || status=1
cat migrate-1.log migrate-2.log
[ "$status" = 0 ] || { echo "standalone-check: a migration that ran beside another one failed" >&2; exit 1; }
node --input-type=module -e "
import { readFileSync } from 'node:fs';
import pg from 'pg';
const client = new pg.Client({ connectionString: process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL });
await client.connect();
const { rows } = await client.query('select hash, count(*)::int as n from drizzle.__drizzle_migrations group by hash having count(*) > 1');
await client.end();
if (rows.length) {
  console.error('standalone-check: applied twice:', rows.map((r) => r.hash).join(', '));
  process.exit(1);
}
const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'));
console.log('standalone-check: ' + journal.entries.length + ' migrations, none applied twice');
"

# The reset command is run by hand in the container (USH-756). An email nobody
# uses proves that it loads, reaches the database and reads the table, and it
# writes nothing.
set +e
node scripts/reset-password.mjs nobody@standalone-check.invalid >reset.log 2>&1
reset=$?
set -e
cat reset.log
if [ "$reset" != 1 ] || ! grep -q "^No account uses nobody@standalone-check.invalid.$" reset.log; then
  echo "standalone-check: scripts/reset-password.mjs did not answer that there is no account" >&2
  exit 1
fi
# And it makes a link for an account that has a password. The account goes
# again after, with its link, so the tests that follow find the database as
# the migration left it.
sql() {
  node --input-type=module -e "
import pg from 'pg';
const client = new pg.Client({ connectionString: process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL });
await client.connect();
await client.query(process.argv[1]);
await client.end();
" "$1"
}
sql "insert into users (email, name, password_hash) values ('reset@standalone-check.invalid', 'Standalone check', 'x')"
set +e
USHABTI_URL=https://board.standalone-check.invalid node scripts/reset-password.mjs reset@standalone-check.invalid >reset.log 2>&1
reset=$?
set -e
sql "delete from users where email = 'reset@standalone-check.invalid'"
cat reset.log
if [ "$reset" != 0 ] || ! grep -q "^  https://board.standalone-check.invalid/reset/ushr_" reset.log; then
  echo "standalone-check: scripts/reset-password.mjs made no link for an account" >&2
  exit 1
fi
echo "standalone-check: the reset command outside the repo makes a link, and names an unknown email"

NODE_ENV=production PORT="$port" HOSTNAME=127.0.0.1 node server.js >server.log 2>&1 &
pid=$!

i=0
while :; do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "standalone-check: the server stopped before it answered. Its log:" >&2
    cat server.log >&2
    pid=""
    exit 1
  fi
  code=$(node -e "fetch('http://127.0.0.1:$port/api/health').then(r=>process.stdout.write(String(r.status)),()=>process.stdout.write('0'))")
  [ "$code" = "200" ] && break
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    echo "standalone-check: /api/health answered $code after 60 s. The server's log:" >&2
    cat server.log >&2
    exit 1
  fi
  sleep 1
done
echo "standalone-check: the server outside the repo answers /api/health with 200"

# Three answers of the server itself: a page, a route and the image optimiser,
# which is off (USH-784).
node --input-type=module -e "
let bad = false;
for (const [path, want] of [['/login', 200], ['/api/health', 200], ['/_next/image?url=%2Ficon.svg&w=64&q=75', 404]]) {
  const res = await fetch('http://127.0.0.1:$port' + path);
  const by = res.headers.get('x-powered-by');
  console.log('standalone-check: ' + path + ' answers ' + res.status + ', X-Powered-By: ' + (by ?? 'none'));
  if (res.status !== want || by !== null) bad = true;
}
if (bad) {
  console.error('standalone-check: expected 200, 200 and 404, and no X-Powered-By');
  process.exit(1);
}
"
