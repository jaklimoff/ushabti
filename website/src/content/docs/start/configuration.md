---
title: Configuration
description: Every environment variable Ushabti reads, what it does, and what happens when you leave it alone.
sidebar:
  order: 5
---

Ushabti is configured entirely by environment variables. There is no configuration file and no
settings a server administrator edits at runtime.

## The ones you might set

### `DATABASE_URL`

The database Ushabti talks to. **Required** — `scripts/migrate.mjs` exits 1 without it.

```bash
DATABASE_URL=postgres://ushabti:ushabti@localhost:5435/ushabti
```

That is the default in `.env.example` and the fallback in the code, matching the port
`docker-compose.yml` publishes. Inside the dev container the compose file overrides it to
`postgres://ushabti:ushabti@db:5432/ushabti`.

PostgreSQL 14 or later. The compose files pin 18, which is the version actually tested.

### `POSTGRES_PASSWORD`

Only read by `docker-compose.prod.yml`, where it becomes the database password and is interpolated
into `DATABASE_URL`. Compose refuses to start without it. Use a long random string:

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
```

### `DATABASE_POOL_MAX`

How many Postgres connections one Ushabti process may hold. **Default 12.**

Live updates take **one more on top, per process**: each Ushabti process holds one `LISTEN`
connection outside the pool, however many boards and tabs are open. Lower this on a shared managed
cluster.

### `DATABASE_DIRECT_URL`

A direct connection to the same database as `DATABASE_URL`. **Default: unset**, and an empty value
counts as unset.

Set it when `DATABASE_URL` points at a connection pooler in transaction mode, such as PgBouncer or
DigitalOcean's pool. `LISTEN` needs a session of its own, which such a pooler does not keep, so live
updates would go quiet with no error. With this set, the live-updates `LISTEN` connection and the
migrations in `scripts/migrate.mjs` and `scripts/baseline.mjs` use it, and every query still goes
through `DATABASE_URL`. Unset, everything uses `DATABASE_URL`.

```bash
DATABASE_URL=postgres://user:pass@pool-host:25061/ushabti-pool
DATABASE_DIRECT_URL=postgres://user:pass@db-host:25060/ushabti
```

### `USHABTI_SIGNUP`

Set to `closed` — case-insensitive, and only that literal word — to stop this instance taking new
accounts. Anything else, including unset, leaves sign-up open.

```bash
USHABTI_SIGNUP=closed
```

`/register` then says the board is closed and takes a new account only for an invited email, and
`POST /api/auth/register` refuses any other with 403. Existing accounts are unaffected. An owner
or an admin invites somebody by adding their email in **Settings → People**; the invite link lets
that email sign up.

### `USHABTI_WEBHOOK_PRIVATE`

Set to `1` — and only that — to let a [webhook](/api/webhooks/) be pointed at a **private,
loopback or link-local** address. Unset, which is the default, those are refused.

```bash
USHABTI_WEBHOOK_PRIVATE=1
```

A webhook is the one request a person tells the server to make for them. Left open, the settings
page becomes a way to read what else is reachable from the board: `http://169.254.169.254/…` is a
cloud's metadata service, and `http://127.0.0.1:5432/` says whether a database is listening. The
check runs when the URL is saved and again before every try, resolving the name each time, so a
public name that starts pointing inside is refused then.

Set it when your receiver really is on that network — an internal CI runner, a service on the same
compose network. `docker-compose.yml`, the development one, sets it already, because a developer's
receiver is on their own machine. `docker-compose.prod.yml` deliberately does not.

### `USHABTI_TRUSTED_PROXIES`

How many proxies in front of the server write `x-forwarded-for`, a whole number of 1 or more.
Unset or empty, it is 1.

```bash
USHABTI_TRUSTED_PROXIES=2
```

The rate limit counts by the caller's address, and the address is the value this many places from
the right of the header: the last one for one proxy. A proxy that appends to the header keeps what
the caller sent in front, so the first value is the caller's own word and never counts. One proxy
that replaces the header leaves one value, which is the same answer. A header with fewer values
than the count gives its first one.

Set it to 2 when a CDN or a load balancer in front of your proxy appends to the header and your
proxy appends too. Left at 1 there, everybody reads as the outer proxy's address and
shares one ten tries; set higher than the proxies there are, a caller's own value counts again.
Anything else — `0`, `two`, `1.5` — reads as 1, and the server logs one warning at start. See
[The proxy in front](/start/self-host/#the-proxy-in-front).

## Read, but rarely set

| Variable                  | Default              | What it does                                                          |
| ------------------------- | -------------------- | --------------------------------------------------------------------- |
| `USHABTI_VERSION`         | `latest`             | The image tag `docker-compose.prod.yml` pulls. Pin a release here.     |
| `NODE_ENV`                | set by the image     | `production` marks the session cookie `secure`, so plain HTTP breaks sign-in. |
| `PORT` / `HOSTNAME`       | `3000` / `0.0.0.0`   | Baked into the production image.                                       |
| `HOST`                    | `0.0.0.0`            | The address `npm run start` binds, on a checkout. It sets `HOSTNAME` for the server, because a shell that exports `HOSTNAME` would hand the server the machine's own name. |
| `NEXT_TELEMETRY_DISABLED` | `1` in both images   | Next.js telemetry is off.                                              |
| `CI`                      | unset                | When set, Playwright serves the **production build** instead of the dev server. |
| `NEXT_PHASE` / `NEXT_RUNTIME` | set by Next.js   | Never set these. The build reads no `DATABASE_URL`; instrumentation runs only in Node. |

### Files on a task

A task holds files, and a server keeps them in one place: a folder of its own, or an S3-compatible
bucket such as DigitalOcean Spaces, AWS S3 or RustFS.

- **A folder**: set `FILES_DIR`. `docker-compose.prod.yml` sets it to `/data/files`, on a volume
  named `files-data`, so a new install takes a screenshot with nothing to set up. An empty
  `FILES_DIR=` in `.env` turns files off.
- **A bucket**: set `S3_BUCKET` and its two keys. It wins, and `FILES_DIR` is ignored. A bucket
  without both keys keeps files off, and the server logs one line at start that says why. It never
  falls back to the folder.
- **Neither**: files are off. Every attachment route answers 503, and **Settings → Project** says
  what to set.

| Variable               | Default            | What it does                                                    |
| ---------------------- | ------------------ | --------------------------------------------------------------- |
| `FILES_DIR`            | unset; `/data/files` in `docker-compose.prod.yml` | The folder for the files, as an absolute path. Made when it is missing. Ignored when `S3_BUCKET` is set. |
| `S3_ENDPOINT`          | empty              | The bucket's server. Empty for AWS.                             |
| `S3_REGION`            | `us-east-1`        | The region.                                                     |
| `S3_BUCKET`            | unset              | The bucket. Without it, files live in `FILES_DIR`.              |
| `S3_ACCESS_KEY`        | unset              | The key that may put, read and delete in the bucket.            |
| `S3_SECRET_KEY`        | unset              | Its secret.                                                     |
| `S3_FORCE_PATH_STYLE`  | off                | `true`, `1` or `yes` for RustFS and other path-style stores.    |
| `ATTACHMENT_MAX_BYTES` | `8388608` (8 MiB) in a folder, `52428800` (50 MiB) in a bucket | The largest file, in bytes. |
| `ATTACHMENT_MIMES`     | images (png, jpeg, gif, webp) and video (mp4, webm, mov) | The types a task takes, comma separated. |

A file is read only through `/api/attachments/{id}`, which checks that the reader is on the project.
SVG and anything that is not an image or a video always downloads, because SVG carries script.

**With a folder**, the bytes pass through the server both ways, and through the proxy in front. The
cap is 8 MiB, which fits a proxy that stops every body at 10 MB. For a longer screen recording, first
give the proxy a cap of 50 MiB on the route that takes the bytes, as both examples in
[the self-hosting guide](/start/self-host/#the-proxy-in-front) do, and then set
`ATTACHMENT_MAX_BYTES=52428800`. One upload may take up to an hour. With a bucket, or with files off,
a request keeps Node's own limit of five minutes.
When the server cannot write to the folder, it logs the path at start and an upload answers 503.

An install that keeps its older compose file needs both `FILES_DIR` and a volume for that path.
Without the volume the files go with the container. The image already has `/data/files`, owned by the
user the server runs as; any other path must be one that user, `node`, can write to. One server writes
one folder: several servers need a folder they share, or a bucket.

**With a bucket**, the bucket stays private: a read redirects to a link that lasts five minutes. A
browser uploads straight to the bucket, so give the bucket a CORS rule that allows `PUT` from the
board's address.

**To move from the folder to a bucket**, copy the folder's `projects/` into the bucket under the same
name, as in `aws s3 sync ./projects s3://ushabti-files/projects`, then set `S3_BUCKET` and its keys.
The layout is the same. Files are looked for only in the store that is on, so one you did not copy
reads as not found. `uploads/` holds only what is still arriving, and stays behind.

How long an archived task keeps its files is a setting of each project, not a variable: **Settings
→ Project → Files**, while attachments are on. Each of three kinds is kept, or deleted 1 to 3650
days after the task is archived. Only the owner or an admin changes it.

| Kind        | Default                            |
| ----------- | ---------------------------------- |
| Videos      | Deleted 30 days after the archive  |
| Images      | Kept                               |
| Other files | Kept                               |

A video is any `video/*` file. An image is any `image/*` file but SVG, which counts as another file.
About once an hour the server removes the files whose days are up. The days count from the archive:
putting a task back stops the clock, and archiving it again starts it from zero. The file's row
stays, so a description or a comment that showed it reads one quiet line in its place. With several
replicas only one sweeps at a time.

A change that would remove files at once asks first, with the number of files, their size and the
archived tasks they are on; **Yes, apply** saves it and removes them before the page answers. A
change that removes nothing saves as any other field does. An archived task says above its files
when they go, as in "Videos on this task are removed on 7 Jan".

### Only for development

| Variable              | Default | What it does                                                                                   |
| --------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `ALLOWED_DEV_ORIGINS` | unset   | Host names, comma separated, that `next dev` lets load its client, such as `devbox.local`. Without it, a dev server opened by another name never hydrates. |
| `DEV_SERVER_PAUSE_MS` | `2000`  | How long `scripts/dev-server.mjs` waits before it starts `next dev` again after a crash.       |

### `SMTP_URL` and `MAIL_FROM`

Set both, with [`USHABTI_URL`](#ushabti_url), to let the server email an
[invite](/guides/people/#adding-somebody) and a
[reset link](/guides/people/#a-forgotten-password). Leave both unset and nothing is ever
emailed: every screen and every answer is as it was before there was any mail, and the owner sends
the link by hand.

```bash
SMTP_URL=smtps://user:password@smtp.example.com:465
MAIL_FROM="Ushabti <board@example.com>"
```

`SMTP_URL` is where the mail goes: `smtps://` for TLS from the first byte (usually port 465), or
`smtp://` for a server that upgrades with STARTTLS (usually 587). An `smtp://` server has to offer
STARTTLS, or the send fails rather than put the password and the link on the wire in clear text; only
a relay on the same machine (`localhost`, `127.0.0.1`, `::1`) may speak plain SMTP. Any provider that
speaks SMTP works.
Put the user name and the password in the URL, percent-encoded where they hold a `@` or a `:`.
`MAIL_FROM` is the sender every email carries, and your provider has to accept it.

One without the other leaves mail off, and the server logs one line at start that says which is
missing. The mail is plain text. Nothing is queued and nothing retries: the server sends after the
invite or the link is written, waits at most 10 seconds, and the page says whether it went. The link
stays on the page either way, because an email can still be lost.

Each email spends one of ten tries per ten minutes, counted per account and per calling address;
past that the invite or the link is still made, and the page says it could not email. With mail on,
anybody who can sign up can make the server send invites, so close sign-up
([`USHABTI_SIGNUP=closed`](#ushabti_signup)) once your team is in.

### `USHABTI_URL`

The address your team opens the board at, with the scheme and no path. With mail on as well, the
server emails invites and reset links, and the sign-in page offers
[**Forgot password?**](/guides/people/#forgot-password), which emails a person a link to set a new
password.

```bash
USHABTI_URL=https://tasks.example.com
```

Every link the server emails — an invite, a reset link an owner makes and a forgot link — is built
from this address and never from the request. Anybody can send a request with a forged `Host`, and
the real person would then get a real email whose link carries a live token to somebody else's
site. Only a link that is shown on the People page and not emailed takes the address the owner's
browser used.

With mail on and `USHABTI_URL` unset — or not starting with `http://` or `https://` — nothing is
emailed: invites and reset links are shown on the page, as with mail off, and the forgot page is
off. The server logs one line at start that says so, next to the mail line. It is the same
`USHABTI_URL` an [agent](/agents/connect/) uses to find the board.

### `USHABTI_GATEWAY_HEADERS`

The names of the headers a gateway in front of the board asks for, comma separated. Names only:
the values are your team's secret and never reach the server.

```bash
USHABTI_GATEWAY_HEADERS=CF-Access-Client-Id,CF-Access-Client-Secret
```

Set, **Settings → People → Connect** starts with a step that makes a headers file with these names
to fill in on each machine, sends it with the install, and checks with `board.mjs me`. A new
personal token's recipe makes the same file. Unset, both are as before. A value with a `:` is
ignored, and the server logs one line at start that says so without repeating it. See
[Behind a gateway](/agents/gateway/).

## What is not configurable

Worth stating plainly, so you do not go looking:

- **The rate limit** is ten failures in ten minutes, per key, except that the email key of
  sign-in counts thirty, three addresses' worth, and there is no variable for either number. The keys are the address for sign-in, sign-up, agent tokens, reset links and forgot
  requests, and the email address for sign-in and for a forgot request. A forgot request counts
  every time, whether or not an account uses the email. A sign-in that works counts nothing and clears the count for that email. Over the limit
  the answer is `429` with `Retry-After`. The count is held in the memory of one process, so a
  restart forgets it and a second process counts separately — see
  [Host it for your team](/start/self-host/).
- **Session length** is 30 days. The cookie is `ushabti_session`, `httpOnly`, `SameSite=Lax`.
- **The colour palette** is twelve fixed colours for options and eleven for avatars: the same twelve without the grey. A board where
  anybody can pick any colour stops meaning anything.
- **The run lease** is 30 minutes without a report, or longer when a report said so with `reportFor`, up to 60 minutes; a run reads *quiet* after 6 minutes.
- **Mail carries four things and nothing else**: an invite to an email that is not a member, a reset
  link to the member it was made for, a reset link a person asked for with **Forgot password?**,
  and one email about a question an agent asked that nobody answered for 15 minutes — and only
  with [`SMTP_URL`](#smtp_url-and-mail_from), `MAIL_FROM` and [`USHABTI_URL`](#ushabti_url) all
  set. A question is emailed once, never again, to the person
  the task is assigned to, else the last person who changed it, else the owners and admins. Anybody
  can turn those emails off on their account page. There are no other notifications. See [A
  forgotten password](/guides/people/#a-forgotten-password).
- **The life of a reset link** is 24 hours and one use.
