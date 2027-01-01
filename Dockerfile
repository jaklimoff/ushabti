# syntax=docker/dockerfile:1
# Production image. `docker-compose.yml` builds Dockerfile.dev instead.
# Node 24 is the current LTS. Do not move to an odd or a non-LTS major here.
# The directive above only counts on the first line, so nothing goes before it.
# Each base names the digest of the multi-arch index, not of one platform, so
# a build of one commit repeats on both architectures. Dependabot moves the
# digest; keep the three lines the same.

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# `public/` is optional and may not be in the tree at all. A `COPY` of a path
# that does not exist fails the build, so the folder is made here and the
# runner stage below can copy it without a condition.
RUN mkdir -p public && npm run build

# `output: "standalone"` in next.config.mjs makes the build trace which files
# the server really touches and write them to .next/standalone, its own
# node_modules included. So the runner installs nothing: no npm, no registry,
# no second dependency tree. Only the traced files reach the image.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
# The standalone server serves `.next/static` and `public` out of its own
# folder, and `next build` puts neither there. The two lines after the
# standalone output do that copy for the image.
# `scripts/standalone-assets.mjs` does it for `npm run start` on a machine.
# Both must name the same two folders, or the image serves less than a
# developer and CI do.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Where docker-compose.prod.yml mounts the volume for the files on a task. A new
# volume takes the owner of the folder it covers, so the server can write to
# it. The image does not set FILES_DIR: without a volume the files would go
# with the container.
RUN mkdir -p /data/files && chown node:node /data/files
USER node
EXPOSE 3000
# Apply any new migration, then serve. `server.js` is the traced server; it
# reads PORT and HOSTNAME itself, so there is no `next start` here. `exec`
# makes node PID 1 once the migration is done: `sh` as PID 1 ignores SIGTERM,
# so a deploy waited out its grace period and killed the server. For the same
# reason the shell traps the signal while the migration runs, which can wait
# long for its lock: it stops the migration, whose transaction rolls back, and
# leaves. The migration runs in the background because a shell answers a trap
# during `wait`, and not while a command holds the foreground.
CMD ["sh", "-c", "trap 'kill $migration; exit 143' TERM INT; node scripts/migrate.mjs & migration=$!; wait $migration && exec node server.js"]
