#!/usr/bin/env bash
# Makes every picture of the app again: the stills and the clips of the README
# and the docs, then the film on the site. Each take changes the board, so
# the board is seeded before each one. It runs against the local board of
# docker compose and never against a board a shell points at.
set -euo pipefail
cd "$(dirname "$0")/.."
unset USHABTI_URL USHABTI_TOKEN PROMO_URL

# --anyway, because a developer's own board holds accounts of its own and
# this only ever reaches the local one.
seed() { docker compose exec -T app npm run db:seed -- --anyway >/dev/null; }

seed
node scripts/record-demo.mjs
seed
node scripts/promo/film.mjs
node scripts/promo/render.mjs
