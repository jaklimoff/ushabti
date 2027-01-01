# Ushabti's rules for the builder

These are Ushabti's rules. Setmaat's brief holds the rest. `AGENTS.md` and
`CONTRIBUTING.md` hold the design rules, the style and the checks: read them
before you change the code. `AGENTS.md` keeps one line for each rule of the
board's areas; the full rules are in `docs/rules/`, one page an area (cards,
views, sort, filters, search, files, interface). Read the page of rules for the
area of the task before you change its files.

## While you build

- A user would notice the change: add a line to `CHANGELOG.md` under "Unreleased". Read only the top of that file.
- The database changed: edit `src/db/schema.ts`, run `npm run db:generate`, and keep the new file in `drizzle/`. Say in the report that the task carries a migration: two branches that each add one collide at the merge.
- A write that reads an invariant and then changes it (one owner, one main view, one open run) takes the project lock. Check that every other route that writes the same rows takes it too.
- An async answer that comes back after the person moved on must not land on the new question. Tie each answer to what asked for it (an id or a request counter), and drop it when that has changed.
- A write that Enter or a press starts ignores the same key and press until its answer comes.
- A change to any word or width in the top bar breaks the small-tablet tests in `src/components/board/Board.test.tsx`. Run them after each such change: `npx vitest run --project browser src/components/board/Board.test.tsx`.
- Run only the specs you write or change while you build, each on a throwaway server of this checkout's own build: `sh .setmaat/e2e.sh e2e/<name>.spec.ts --repeat-each=5`. It starts and removes its own containers; start no other Docker containers, and stop none.
- Your worktree has the packages its `package-lock.json` names: the loop's setup clones `node_modules` from the main checkout and then runs `.setmaat/packages.sh`, which runs `npm ci` and gets Playwright's Chromium only when the lockfile names other packages than the last install. `e2e.sh` runs it too. After a rebase or a merge that changes `package-lock.json`, run `sh .setmaat/packages.sh`.
- A change that a person sees adds or changes a test that opens that screen, at the cheapest level that proves it (`docs/testing.md`): a component test when no server or route takes part, an e2e spec only for what a whole system has. The loop's reviewer sees the screen at the end of each test of the component test files and the specs the task changed (`.setmaat/shots.sh`). When the end state of a spec is not the screen, the spec saves it with `page.screenshot({ path: testInfo.outputPath("seen-<name>.png") })`.
- The shell is zsh on macOS. Change a file with the Edit tool, never with
  `sed -i`. Put each glob in quotes, as `'src/**/*.ts'`: zsh fails on a glob
  that matches nothing. Do not use the `timeout` command, which macOS does not
  have: give the Bash tool its own time limit.
- Find the place with `grep -n` first, then read only the lines you need. Do not read a file of more than about 300 lines whole.
- Never touch `infra/`, production or a deploy.
- When the task needs a change in another project, ask its PO in the task thread: `setmaat reply "$SETMAAT_THREAD" "<request>" --to <project>/po`, as `setmaat/po`. Do not use `send`. Give in one message what, why, and where in the code. Do not wait for the answer: go on with the task, and give its task key in the done notes. When the task cannot be done without the change, `report blocked` with the key.
- To file a new task or a note on a task of Ushabti, ask `ushabti/po` in the same way: `setmaat reply "$SETMAAT_THREAD" "<request>" --to ushabti/po`. You have no board token. Give what, why, and where; do not wait; give the key in the done notes.
- Keep your plan in meta. At the start, run `setmaat meta set plan="[ ] step one; [ ] step two; ..."` with at most 8 steps. Each time you finish a step, set the whole plan again with that step as `[x]`. The dashboard shows it as a live checklist.

## When you prove it

- Run `npm run format` before the check: the check runs `format:check`.
- The loop's check (`.setmaat/check.sh`) runs format and lint with their caches, the types, and, in CI's Playwright image through `.setmaat/release/unit.sh` (Docker must be running), the unit tests the change reaches (`vitest --changed` against the merge base) and every test file that names a changed file by its path; every unit test when `vitest.config.ts`, `src/test/`, `package.json` or `package-lock.json` changed. It names the test files it runs. Then, through `.setmaat/e2e.sh` on a throwaway server of the task's own build, the `@smoke` specs, the specs the task changed and the specs that failed in the round before. When the task changes `e2e/helpers.ts`, `src/test/fixtures` or `playwright.config.ts` outside `webServer.env`, it runs every spec instead, once for each change to that harness: a later round with the same harness runs the smoke tests, the task's specs and what failed. The server's environment in `webServer.env` does not count as the harness. `sh .setmaat/check.sh --plan` prints what a round would run and runs nothing. One end-to-end run uses this Mac at a time, under a lock in `~/.local/state/ushabti/` that `e2e.sh` takes. Do not run `check.sh`, the whole suite or `e2e.sh` with no spec named yourself before `done`: the loop runs the check, and a long run holds the lock for everyone. Run only the specs you wrote or changed, with `sh .setmaat/e2e.sh e2e/<name>.spec.ts --repeat-each=5`: a new end-to-end test passes five times in a row before you land.
- The webhook specs and `e2e/reset.spec.ts:100` fail against `next dev` on this machine, whatever the change. Do not try to fix them in a task that does not touch them.
- The commit message is plain English and names the outcome, with no `type(scope):` prefix. This replaces that form in the report's `Commit` line: `Commit ushabti: <the outcome> (USH-NN)`. For example `A value picked while a task is being archived stays on the panel`. It becomes the title of the pull request; the commit body becomes its description (what, why, and how to see the change in the running app, in two or three sentences).
- In the report, the `Check run:` line is: `Check run: check pass|fail; e2e full|specs pass|fail`. `Checks:` stays as Setmaat's brief says: one `- [x] <item>: <proof>` line for each checklist item, copied exactly.
