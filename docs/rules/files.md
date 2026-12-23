# Files

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

- **The sweep takes a file's bytes and keeps its row.** That is the owner's
  decision of 2026-12-08, USH-614. An archived task's file goes when its
  task has been archived longer than the days its kind keeps, counted from
  `archived_at`: putting the task back stops the clock and archiving it again
  starts it from zero. `isDue()` in `src/lib/file-retention.ts` is the one
  rule, and `sweepFiles()` in `src/lib/file-sweep.ts` the one writer. It sets
  `removed_at` first and removes the object after the commit, so nothing can
  reach the object while it goes and a slow bucket holds no transaction; an
  object that will not go is logged and left. The markdown that names the
  file is never rewritten, nor a comment, nor a description's history: the
  row is what makes them read as the quiet line. It runs on a timer started
  in `instrumentation.ts`, about hourly, because a project nobody opens is the
  one that fills the bucket. Every replica runs the timer, so a pass takes
  `pg_try_advisory_xact_lock` and a replica that does not get it skips the
  pass; the transaction form, as `migrate.mjs` takes, because a pooler drops
  a session's. Each removal writes one `attachment` line, `action: "removed"`,
  with no actor and `swept: true`, which `concernOf` reads as nobody's, so no
  Inbox rings. A deleted task's files go with the purge, as before.
  A change in Settings that would remove files at once asks first, with
  what `dueFiles()` counts by `isDue`, and its **Yes, apply** is the PATCH's
  `apply: true`, which sweeps that one project before it answers, waiting
  for the lock rather than skipping. A closed tab cannot ask, so it sends
  only days longer than the saved ones.
