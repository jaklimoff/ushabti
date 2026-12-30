# Hosting: the database and the files

Two parts of [hosting Ushabti for your team](../README.md#host-it-for-your-team)
that only some servers need: a PostgreSQL you already run, and another place
for the files on a task.

## Using a database you already have

Point `DATABASE_URL` at it instead of running the `db` service. Three things
to know about managed clusters:

- `node-postgres` verifies the certificate when the URL says `sslmode=require`,
  which is stricter than `libpq` and than most other drivers. Give it the
  provider's CA and ask for
  `?sslmode=verify-full&sslrootcert=/path/to/ca.crt`.
- Set `DATABASE_POOL_MAX` below the share of connections you can spare. One
  process holds one pool of at most that many, twelve when it is unset, and
  takes one more for live updates: one `LISTEN` connection per process, not
  per tab or board. So a process holds at most `DATABASE_POOL_MAX + 1`.
- Every wait on the database has a limit: ten seconds for a connection,
  fifteen for a lock, thirty for a statement and sixty for a transaction that
  says nothing. They are set per transaction too, so they hold behind a
  pooler. A request that runs out answers 503.
- When `DATABASE_URL` points at a pooler in transaction mode, such as
  PgBouncer, set `DATABASE_DIRECT_URL` to a direct connection to the same
  database. Live updates and the migrations use it, because `LISTEN` needs a
  session of its own; the queries stay on the pooler.

## Files on a task

A server keeps the files on its tasks in one place. `docker-compose.prod.yml`
sets `FILES_DIR` to a folder on a volume of its own, so a new install needs
nothing here. An S3-compatible bucket, such as DigitalOcean Spaces, AWS S3 or
RustFS, takes its place when `S3_BUCKET` and its keys are set. An older
compose file needs both `FILES_DIR` and a volume for that path: without the
volume the files go with the container. One server writes one folder, so
several servers need a shared folder or a bucket.

A file is read only through `/api/attachments/{id}`, which checks that the
reader is on the project. From the folder it answers the bytes; a bucket stays
private, and the route redirects to a link that lasts five minutes.

| Variable               | Meaning                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `FILES_DIR`            | The folder for the files. Empty or unset, and no bucket: attachments are off.       |
| `S3_ENDPOINT`          | The bucket's server. Empty for AWS.                                                 |
| `S3_REGION`            | The region. Default `us-east-1`.                                                    |
| `S3_BUCKET`            | The bucket. It wins over `FILES_DIR`. Without its keys, attachments are off.        |
| `S3_ACCESS_KEY`        | The key that may put, read and delete in the bucket.                                |
| `S3_SECRET_KEY`        | Its secret.                                                                         |
| `S3_FORCE_PATH_STYLE`  | `true` for RustFS.                                                                  |
| `ATTACHMENT_MAX_BYTES` | The largest file. Default 8 MiB in a folder, 50 MiB in a bucket.                    |
| `ATTACHMENT_MIMES`     | The types a task takes, comma separated. Default images and mp4, webm, mov video.    |

With a folder, a file crosses the proxy in front. To take files up to 50 MiB,
first give the proxy that cap for `/api/attachments/{id}/bytes` alone, and keep
10 MB for everything else; then set `ATTACHMENT_MAX_BYTES=52428800`. The guide
on the website has a Caddy and an nginx example that do. A proxy file copied
earlier stops every body at 10 MB, so change it first. An upload may take up to
an hour.

A browser uploads straight to the bucket, so give the bucket a CORS rule that
allows `PUT` from the board's address. The folder holds the same layout under
`projects/`, so copying that into a bucket is the way to move. SVG and anything that is not an image or
a video always downloads, because SVG carries script. With no folder and no bucket, every
attachment route answers 503, and **Settings → Project** says what to set.
