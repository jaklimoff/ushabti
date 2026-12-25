# Hosting: the database and the files

Two parts of [hosting Ushabti for your team](../README.md#host-it-for-your-team)
that only some servers need: a PostgreSQL you already run, and a bucket for
the files on a task.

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

A task holds files, images and video first, in an S3-compatible bucket:
DigitalOcean Spaces, AWS S3, RustFS or any other S3-compatible store. The
bucket stays private. A file is read
only through `/api/attachments/{id}`, which checks that the reader is on the
project and redirects to a link that lasts five minutes. Set these:

| Variable               | Meaning                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `S3_ENDPOINT`          | The bucket's server. Empty for AWS.                                                 |
| `S3_REGION`            | The region. Default `us-east-1`.                                                    |
| `S3_BUCKET`            | The bucket. Without it, attachments are off.                                        |
| `S3_ACCESS_KEY`        | The key that may put, read and delete in the bucket.                                |
| `S3_SECRET_KEY`        | Its secret.                                                                         |
| `S3_FORCE_PATH_STYLE`  | `true` for RustFS.                                                                  |
| `ATTACHMENT_MAX_BYTES` | The largest file. Default 50 MiB.                                                   |
| `ATTACHMENT_MIMES`     | The types a task takes, comma separated. Default images and video (mp4, webm, mov). |

A browser uploads straight to the bucket, so give the bucket a CORS rule that
allows `PUT` from the board's address. SVG and anything that is not an image or
a video always downloads, because SVG carries script. With no bucket, every
attachment route answers 503, and **Settings → Project** says what to set.
