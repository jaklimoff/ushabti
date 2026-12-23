# Where a test belongs

A test goes in the smallest place that can still see the fault. There are
four places.

| Kind          | What it checks                                                   | Where                                                         | Runs in                      |
| ------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------- |
| Unit          | Logic: a rule, a reading, a sum. No screen and no request.       | `src/lib/__tests__/*.test.ts`                                 | Node                         |
| Component     | What a component draws, and what a press or a key sends.         | `*.test.tsx` beside the component                             | Chromium, by Vitest          |
| Route         | Who may call a route, and what it answers and writes.            | `src/lib/__tests__/*-route.test.ts`, with the rows faked      | Node                         |
| End to end    | Several boards, a drag across columns, mail, webhooks, uploads, a reload, a second tab, and one walk through each main flow. | `e2e/*.spec.ts` | Playwright, against a server |

`npm test` runs the first three: a Node project and a Browser Mode project,
both in `vitest.config.ts`: about 4,050 tests, in a little over three
minutes on four workers (measured 2026-12-23). `npm run test:e2e` runs the
last: 381 tests in 145 files, the longest part of a release check.

## How to choose

Ask what the test needs that a smaller place does not have.

- **Only values in and values out.** A unit test. Most rules of this board
  already live in `src/lib`, so most logic is one import away.
- **A screen, but one browser and no server.** A component test. Browser Mode
  has real layout, real CSS modules and real pointer and key events, so a
  label on one line, a row that scrolls sideways, focus and a phone width are
  all component tests. So is a race the screen must survive: the fake answers
  when the test says so.
- **The server's answer.** A route test. Which role may call it, which status
  it answers, and what it leaves in the rows. `attachments-route.test.ts`
  shows the shape: the caller, the rows and the store are faked, and the
  handler is real.
- **Something only a whole system has.** End to end: a reload that has to
  find what was saved, a second tab or a second person, the stream, a drag
  across columns, mail, a webhook, an upload through the bucket, a server
  render and a hydration in different zones, and one walk through each main
  flow with `@smoke` on it.

A test that needs a reload only to check that a write was saved is two
smaller tests: the component test says what was sent, and the route test
says what was kept.

## Writing a component test

`src/test/board.tsx` draws a component inside a real board store.
`newProject()` builds the board a new project starts with, `withTask()` puts
a task on it with values named as a person reads them, and
`renderWithBoard()` draws the component. Nothing reaches a server: every
request is answered in the page, `{}` unless the test answers it, and
`sent()` lists what went out. The stream is stubbed, so nothing rings.

```tsx
const data = newProject();
withTask(data, "Urgent thing", { Status: "Todo", Priority: "Urgent" });
const { sent } = await renderWithBoard(<BoardShell initialTask={null} />, data);

await page.getByTestId("filter-chip").click();
await expect.poll(() => sent("PUT", /\/lens$/).length).toBe(1);
```

`next/navigation` and `next/link` are stood in for by `src/test/`, because no
app router is mounted in a test. The page is 1440 by 900, as in the end to
end suite; `page.viewport(390, 780)` makes it a phone. Locators match words
as Playwright's do, so a test moved down reads as it did.

A drag that dnd-kit or a grip has to see is `commands.drag(from, to)`, which
walks Playwright's own mouse there in small steps; `userEvent.dragAndDrop`
jumps once and dnd-kit never lifts. A reload is a second `renderWithBoard`
with `{ keepStorage: true }`, which keeps what the browser stored, and
`{ user }` signs in somebody other than `ME`.
A finger test goes in a `*.touch.test.tsx` file. The `browser (touch)`
instance draws it in a page made with `hasTouch`, so it answers
`(hover: none)` as a phone does. No other file may switch touch on: Chromium
cannot turn `(hover: none)` back off in a page, and every later file in that
page loses its hover. A route
pushed is written in `pushed` of `src/test/next-navigation.ts`.

The task panel reads and writes more than the board. `serving()` in
`src/test/panel.ts` answers it: the tasks, their comments, checklists and
feed, a set and an archive of picked cards, and a new option, with a text save refused by 409 when its base moved, as the routes
refuse it. `wrote()` puts somebody else's save in first. `hear()` from
`renderWithBoard` is another tab speaking on the stream, for a face or an
editing sign.

A test moved down from `e2e/` checks what it checked there, and carries the
name it had there, or names that test in a comment.

## What the filters pilot saved

`e2e/filters.spec.ts` was the pilot (USH-268). Measured on one worker against
the dev server, and with `npx vitest run --project browser`:

|                                     | Tests | Seconds of test time |
| ----------------------------------- | ----: | -------------------: |
| `filters.spec.ts` before            |    25 |                  139 |
| Moved to `Filters.test.tsx`         |    13 |                   73 |
| `filters.spec.ts` after             |    12 |                   41 |
| `Filters.test.tsx`, which took them |    14 |                   12 |

One end to end test became two component tests: the refused **Save for
everyone** has a race half and a half where the clash is on screen.

## What end to end is not for

A spec that only repeats a component test goes. A spec that also proves a
real save keeps that half somewhere: in a route test, or in one walk. USH-735
took out the specs and the tests of specs that a component test already
proved, and moved the saves they proved to `links-route.test.ts`,
`when-route.test.ts` and `views-route.test.ts`. What stayed of
`search-pane.spec.ts` is the first load, which only the production build has.

A visible change needs no spec of its own to be seen: `.setmaat/shots.sh`
runs the component test files a task changed with `USHABTI_SHOTS` set, and
`src/test/setup.ts` takes the screen at the end of each test for the reviewer, or where the test calls `seen()` of `src/test/shots.ts`. The tests the task touched come first, and specs keep half of the eight.
