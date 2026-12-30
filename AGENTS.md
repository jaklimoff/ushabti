# Working on Ushabti

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. It has the set-up, the checks
that must pass, the style, and how a release is made. [ROADMAP.md](ROADMAP.md)
says what the project will not do. This page holds only what those two do not,
and what is easy to get wrong.

The rules by area. The areas of the board — cards, views, sort, filters,
search, files and the Markdown box — keep only a line for each rule here. The
full rule is in [docs/rules/](docs/rules/): read it before you touch the files
the line names.

- [Schema, the build and who may call](#schema-the-build-and-who-may-call): what a task is made of, who is a row, how the image builds and which routes an agent may call.
- [Cards and rows](#cards-and-rows): what a card draws, the card view, the one order of rows and the board's keys.
- [Views, lists, roadmap and timeline](#views-lists-roadmap-and-timeline): the kinds of view, the main view, sprints and releases, and a list's rows.
- [Sort](#sort): what a sort writes, whose it is and how it orders.
- [Filters](#filters): how a rule is read, joined, guarded and seeded.
- [Search](#search): the search, the palette and its pane.
- [Writes, reads and the stream](#writes-reads-and-the-stream): stale reads, the Inbox and the doorbell.
- [Agents and runs](#agents-and-runs): the lease, the watcher and the words on a run.
- [Files](#files): the sweep of an archived task's files.
- [Roles](#roles): what an admin, a member and an agent may do.
- [Interface and style](#interface-and-style): saving, the panel's history, folds, labels and words.
- [Board writes with no yes](#board-writes-with-no-yes): what the owner's own session may write to the board without asking, and what still needs a yes.

## Schema, the build and who may call

- **No task field is hardcoded.** Not Status, not Priority, not a due date.
  Every field on a task is a property somebody defined. A change that adds a
  fixed field works against the whole idea, however small it looks. Add a
  property type instead.
- **`scripts/migrate.mjs` runs outside the traced server.** The image ships
  Next's standalone output, which carries only the files the build saw the
  server touch. Nothing imports the migration script, so its packages are named
  by hand in `outputFileTracingIncludes` in `next.config.mjs`. Add an import to
  that script without adding it there and the image builds, starts, and dies on
  the first line.
- **The end to end tests serve the production build when `CI` is set.** They
  used to serve `next dev`, which hid a real fault for months. If a test passes
  locally and fails on CI, run it with `CI=1` before you suspect CI.
- **An agent is a row in `users`.** It is a member of the project with
  `kind = "agent"` and no password. Nothing else in the schema knows about
  agents, which is why an assignee, a comment author and an activity actor all
  work for them without a second code path. Resist a parallel identity table.
- **Somebody who left is still named, never offered.** Leaving deletes only the
  membership, so a person value can name a user who is no longer a member.
  `loadBoard` sends those as `former`, a list apart from `members`, because a
  mention, ask mail, presence, People and the picker's choices read `members`
  and must not offer them. `personOf()` in `src/lib/people.ts` is the one
  lookup for a person value: members first, so a person who rejoins reads as a
  member again with nothing written. Nothing clears a value when somebody
  leaves.
- **Every JSON route accepts a token.** `guard()` takes a session cookie or an
  `Authorization: Bearer` header, and the token carries the one project it
  opens. When you add a route, decide on purpose whether an agent may call it:
  `humanOnly()` for anything that hands out access, `agentOnly()` for the run
  routes. A route that forgets is agent-callable.

## Cards and rows

The full text of these rules is in [docs/rules/cards.md](docs/rules/cards.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **The card stays quiet.** Files: `src/components/board/TaskCard.tsx`,
  `src/components/board/RunRow.tsx`, `src/components/board/TaskPanel.tsx`.
- **A card draws the card view and decides nothing.** Files:
  `src/lib/card-view.ts`, `src/components/board/TaskCard.tsx`.
- **A card draws again for its own task and for nothing else.** Files:
  `src/components/board/TaskCard.tsx`, `src/components/board/TaskRow.tsx`,
  `src/components/board/store.tsx`, `src/components/ui/useStable.ts`,
  `src/lib/share.ts`.
- **The rows have one order, and it is the Settings drag.** Files:
  `src/lib/row-order.ts`, `src/lib/row-order-write.ts`, `src/lib/card-view.ts`,
  `src/app/api/projects/[projectId]/row-order/route.ts`.
- **The card view is read afresh, never cleaned up**, exactly as a filter is.
  Files: `src/lib/card-view.ts`, `src/lib/queries/links.ts`.
- **A look is copied, never linked, and it goes both ways.** Files:
  `src/lib/look.ts`, `src/lib/look-write.ts`,
  `src/app/api/projects/[projectId]/look/`.
- **Nine rows of the card view are not properties.** Files:
  `src/lib/card-view.ts`, `src/lib/queries/links.ts`.
- **A card and a row hold no Suspense boundary.** Files:
  `src/components/board/OptionIcon.tsx`, `src/components/board/TaskCard.tsx`,
  `src/components/board/TaskRow.tsx`, `src/components/board/Chip.tsx`.
- **The board has one tab stop.** Files: `src/components/board/BoardCanvas.tsx`,
  `src/components/board/TaskCard.tsx`.
- **Nothing on this board may be picked by the distance between corners.**
  Files: `src/components/board/BoardCanvas.tsx`.

## Views, lists, roadmap and timeline

The full text of these rules is in [docs/rules/views.md](docs/rules/views.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **A view has a kind, and a list is the same tasks lying down.** Files:
  `src/lib/types.ts`, `src/lib/queries/views.ts`,
  `src/app/api/properties/[propertyId]/route.ts`.
- **A view may keep a copy of the card view, and nothing else of it.** Files:
  `src/lib/card-view.ts`, `src/app/api/views/[viewId]/card-view/route.ts`.
- **A roadmap is a row per dated option, and reads its property as a board
  does.** Files: `src/lib/roadmap.ts`, `src/components/board/RoadmapCanvas.tsx`.
- **A timeline is a row per task, between two pointers.** Files:
  `src/lib/timeline.ts`, `src/components/board/TimelineCanvas.tsx`,
  `src/components/board/Days.tsx`.
- **An iteration is a select whose options always carry dates.** Files:
  `src/lib/types.ts`, `src/lib/option-dates.ts`.
- **Releases and sprints are two switches, and each is a pointer.** Files:
  `src/lib/releases.ts`, `src/lib/sprints.ts`.
- **A row draws the card view and decides nothing**, exactly as a card does.
  Files: `src/lib/list-view.ts`, `src/components/board/ColumnsPanel.tsx`,
  `src/components/board/TaskRow.tsx`.
- **One view is the main one, and it is named rather than unnamed.** Files:
  `src/app/api/views/[viewId]/route.ts`, `src/lib/queries/views.ts`.
- **A view is dragged by naming what it landed on, never a rank.** Files:
  `src/lib/landed.ts`, `src/lib/membership.ts`,
  `src/components/board/ViewStrip.tsx`,
  `src/app/api/projects/[projectId]/position/route.ts`.
- **A list can show each parent's parts under it, and the filter picks the top
  rows.** Files: `src/lib/list-tree.ts`, `src/lib/fold.ts`,
  `src/components/board/useListDrag.ts`.
- **A list is one column of rows, so it walks the board's own cursor.** Files:
  `src/lib/board.ts`, `src/components/board/ListCanvas.tsx`.
- **`allowedColumns()` has no equivalent in a list, and must not gain one.**
  Files: `src/lib/filters.ts`, `src/components/board/ListCanvas.tsx`.
- **A task added to a list is seeded for the whole filter.** Files:
  `src/lib/filters.ts`, `src/components/board/ListCanvas.tsx`.
- **A fold is the person's; a view's starting fold is only where a browser
  starts.** Files: `src/lib/fold.ts`.

## Sort

The full text of these rules is in [docs/rules/sort.md](docs/rules/sort.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **A sort writes nothing, which is why a sorted view holds still.** Files:
  `src/lib/sort.ts`, `src/components/board/Column.tsx`,
  `src/components/board/BoardCanvas.tsx`.
- **A sort belongs to the person who picked it.** Files: `src/lib/sort.ts`,
  `src/lib/board-width.ts`, `src/lib/column-fit.ts`, `src/lib/list-view.ts`,
  `src/app/api/views/[viewId]/lens/`.
- **A sort keys off the card kind, and off the type only where it must.** Files:
  `src/lib/sort.ts`.

## Filters

The full text of these rules is in [docs/rules/filters.md](docs/rules/filters.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **A filter is read afresh, never cleaned up.** Files: `src/lib/filters.ts`,
  `src/lib/queries/views.ts`, `src/app/api/views/[viewId]/route.ts`.
- **A filter a person adds is theirs, and the two sets join by being put end to
  end.** Files: `src/lib/filters.ts`, `src/app/api/views/[viewId]/lens/`.
- **One property carries one rule, whoever asked.** Files: `src/lib/filters.ts`,
  `src/components/board/FilterPanels.tsx`, `src/app/api/views/[viewId]/lens/`.
- **Every rule has to pass, and "is not" keeps the empties.** Files:
  `src/lib/filters.ts`.
- **A filter that names the grouping property takes its columns with it.**
  Files: `src/lib/filters.ts`.
- **Picking a property asks a question; it never answers it.** Files:
  `src/lib/filters.ts`, `src/components/board/FilterPanels.tsx`.
- **Adding a task under a filter fills in what the filter asks for.** Files:
  `src/lib/filters.ts`.

## Search

The full text of these rules is in [docs/rules/search.md](docs/rules/search.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **A search is not a filter, so it must not read one.** Files:
  `src/lib/search.ts`, `src/lib/archive-search.ts`, `src/lib/jumps.ts`,
  `src/components/board/SearchPalette.tsx`, `src/components/board/Search.tsx`.
- **The palette's pane names no property.** Files: `src/lib/card-view.ts`,
  `src/lib/mark-found.ts`, `src/lib/view-pane.ts`,
  `src/components/board/SearchPane.tsx`.

## Writes, reads and the stream

- **A read that crossed this tab's own write is thrown away, and asked
  again.** The stream asks for the board the moment it connects, and that
  answer is stale the instant somebody clicks. A write sent just before a read
  can also reach the database after the read is answered, so a read is dropped
  if any write was out at any moment while it was — not only one that started
  during it. `trackWrites()` in `src/lib/writes.ts` is the one rule; the store
  sends every write through `tracked`, which settings reaches as `send`, and
  the panel through `counted`, or through `direct` when it goes past the store,
  so both watch it. A write that skips them is a write a read can undo. Two
  requests stay out on purpose: presence, which changes nothing a read draws,
  and a save on leave, which goes out as the tab closes. A dropped read is
  asked again once no write is out, so a drop never leaves the screen behind
  for good. Of two reads only the newer lands; the older one is dropped and
  owed nothing, because the newer one is still coming.
- **The writes of one task go in a line.** A value and a move of one task
  go out one at a time, in the order they were made, through `writeLine()` in
  `src/lib/writes.ts`, keyed by the task's id; the lens has a line of its
  own. Two writes of one task on their way at once can land the wrong way
  round, and the tab skips its own echo, so nothing would correct it. The
  screen draws an edit at once, and a write counts as out for `trackWrites`
  from the moment it joins the line. A value that still waits gives its
  place to a newer value of the same property, which goes to the end; both
  callers get its answer. The next write goes when the one before is
  answered either way, never after the read a refusal asks for. The answer
  of a move puts its rank on the card only if it is the newest move of it.
  On `pagehide` what still waits goes at once with `keepalive`, and it is
  marked as it goes, so a page shown again sends none of it twice. Writes of
  different tasks do not wait for each other: when two requests sent through
  `tracked` were on their way at once, the board is read once after the last
  answer. A bulk set stays out of the line, and that read puts it right.
- **Who a line concerns is decided in the funnel, and a pointer is an index.**
  `logActivityIn` calls `writeConcerns()` in `src/lib/concerns-write.ts`
  inside the change's own transaction, which reads what the line is about
  and asks `concernOf()` in `src/lib/concerns.ts`. No route works it out, so
  a new writer of a line cannot forget it. A row of `activity_concerns`
  holds the line, the person and one reason, and nothing else: the words
  stay in the feed, and a pointer is never a copy of them. A name is read
  by `namedIn()` in `src/lib/named.ts`, the watcher's pattern. A follow is a
  row of `task_followers`. Leaving a project deletes neither; a reader asks
  the membership afresh. A follow by hand, `POST` and `DELETE` on
  `/api/tasks/{id}/follow`, is a person's and moves one screen, as a lens
  does: it writes no line and rings nothing. Unfollow deletes the row and no
  pointer, so the Inbox keeps what it drew and the next mention, value or
  own comment writes the row again through the funnel.
- **The Inbox is a read of the feed through the pointers.** `readInbox()` in
  `src/lib/inbox-read.ts` reads one person's `activity_concerns` in projects
  they are a member of now, folds them one row a task, and reads no board;
  `src/lib/inbox.ts` decides the words. A task whose question still waits, as
  `rowOf()` says and nothing else asks, stands in a group above the list, the
  longest wait first, and never in the list too. The group starts from the
  open waiting runs and not from the pointers, and it ignores the choice: a
  hidden question would hold an agent with nobody told. Read state is
  `users.inbox_seen_at`, one moment per person, moved forward to the newest
  line the page drew, the group's too, and never to now. It is never a mark on
  a row: no read flag, no "mark all read". The sidebar's count rides on
  `/api/home/projects`, two statements more on the read it already makes on a
  ring, so there is no second stream and no timer. Moving the cursor writes no
  line and rings nothing.
  What the Inbox shows is `users.inbox_choice`, the person's, and
  `readInboxChoice()` in `src/lib/inbox-choice.ts` is its one reader, read
  afresh as a filter is: a kind the code no longer knows and a project the
  person left are dropped. The page, `Show earlier`, the count and the cursor
  all ask it. The cursor stays one moment, so it moves past what the choice
  hides, up to the first line after the drawn one that the choice shows:
  a line somebody turned down never comes back as new when they widen it.
- **The stream is a doorbell; the feed is the record.** An event says that
  something changed and where, never what. A browser answers by reading the
  board, an agent by reading `/activity` after its cursor. SSE drops whatever
  happens while a socket is down, so putting the change itself in an event
  makes a watcher that silently misses work. `ready` goes out after the
  subscription, so a client that reads on `ready` misses nothing in between.
  A tab hidden for ten seconds gives its stream back, through `keepOpen()` in
  `src/lib/reopen.ts`, and reads on the next stream's `ready` when shown.
  A `change` may name an agent whose name changed, as `renamed`. That is
  still a where: a hint to read `/api/agent/me` again, never the name itself.
  A watcher that misses it reads its name again on the next `ready`.
  A person's project stream also rings `elsewhere`, carrying only
  `{ projectId }`, when another of their projects changes, so a page can
  follow every project on the one socket a tab holds: a second stream per
  tab fills HTTP/1.1's six connections at three tabs. It is a where too; the
  page answers by reading `/api/home/projects`, which `listProjectsNow()`
  answers in a fixed number of statements and no board. The board ignores
  it. An agent's token never gets it. Both streams follow memberships
  through `followMemberships()` in `src/lib/following.ts`.
- **Home has one stream for every project.** `/api/home/stream` subscribes to
  each project the person is a member of, reads the memberships again on every
  ping, and is `humanOnly`. It rings as the board's does, and Home answers with
  `router.refresh()`, gathered by `homeReader` into one read per burst and none
  while the tab is hidden. Going silent rings nothing, so while an agent is at
  work Home also looks on its own. The answer to a refresh is the next set of
  projects the page hands down, and `trackWrites` drops it when it crossed a
  drag, as the board drops a read.

## Agents and runs

- **Listening is a lease, and only the stream writes it.** `listening_at` on a
  token is touched while an agent holds the stream and cleared when it closes;
  `isListening()` reads it against a minute. It is not "last used": a token
  that made a call is not a token that will hear the next task.
- **A run that waits is the open run the lease leaves alone.** It stopped on
  purpose: `waiting` asked a person something, `handed_over` gave the task to
  somebody else. `WAITING_STATUSES` is the one place that says which, so
  `sweepLost` skips both and `lifeOf` calls both reporting. The two are told
  apart only where the rule differs — an answer wakes the agent that asked,
  while the next agent's `claim` closes a hand-over as done and opens its own,
  which is how one open run per task survives a hand-over. Take over moves
  either.
- **Under a view, the take reads the view and never a feed line.** With
  `--view` and `--on assigned`, every pass of `board.mjs watch` reads the
  view's queue and takes what it shows, names the agent and is free, in its
  order and only for free slots. A line is never asked who wrote it: an agent
  is one row in `users`, so two sessions of it sign alike, and that question
  is how a task the agent gave itself was never taken. An assignment line only
  leads to the one "I wait" comment. What stops a loop is **set aside**: a
  task the pass took starts again only after a pass saw it outside the view,
  or no longer naming the agent, while the agent held no open run on it. It
  reads where the task is, never who touched it, so a comment on a stopped
  task starts nothing. That is the owner's decision of 2026-12-05. The
  self-skip line in `consider()` stays whole: without a view there is no
  queue to read, and a self-assignment wakes nobody.
- **The watcher claims before the harness starts.** The run is the lock: a
  second watcher gets a 409 and leaves the task alone. Do not add a queue or a
  lock beside it. A task an agent created never wakes `--on created`, or two
  agents refine each other's work for ever.
- **What a person says during a run is kept, and the state file is memory,
  not a queue.** A mention, and an assignment unless one started the session,
  heard while a session works on that task is kept on that job. When the run
  ends as done, failed or lost, or hands the task on, it wakes the agent once;
  a question lets it go, since the answer wakes the agent; a Stop or a Take
  over lets go of what was written before it. Only a person's words are kept,
  and the self-skip line in `consider()` stays whole. With `--state` the file
  keeps the waiting jobs, the running ones and what was kept, written as each
  is added, starts and ends. It reserves nothing: each is claimed again on the
  next start, and a run that is open is never adopted, closed or reported on
  because the file names it. After a `kill -9` the job waits until that run
  ends, and starts again only when it ended as `lost`. Two watchers never share
  one file. Under `--view` with `--on assigned` an assigned job is never kept:
  the view's pass stays the one thing that takes it.
- **Pause and Stop are requests, not commands.** The server cannot reach into
  another machine. It writes a word on the run; the agent reads it in the answer
  to its next report and obeys because it said it would. Only **Take over**
  decides anything, because it acts on our own database.
- **A beat is not a report.** `updated_at` is the last thing an agent said.
  `beat_at` is the last sign that its process is alive. The lease that closes a
  silent run counts reports and never beats. Let a beat write `updated_at` and
  a heartbeat left behind by a killed session holds a card open all day, which
  is the exact fault the lease exists to fix.
- **A person's words reach an agent as the answer to its own report.** The
  answer to `PATCH /api/runs/{id}` carries `said`: the comments people wrote
  on the task since the run's `updated_at`, which `readSaid()` in
  `src/lib/run-said.ts` reads. Never in a stream event, which stays a
  doorbell, and never an agent's words, or two agents would steer each other.
  Exactly once comes from the task's row and one clock: the report and the
  comment route both take `lockTasks` before anything else in their
  transaction and stamp `clock_timestamp()` under it, and the two are
  compared in SQL. No column marks a comment as given, and the panel shows no
  "read by", which people would read as obeyed. A beat takes no lock, gives
  nothing and still never writes `updated_at`.

## Files

The full text of these rules is in [docs/rules/files.md](docs/rules/files.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **The sweep takes a file's bytes and keeps its row.** Files:
  `src/lib/file-retention.ts`, `src/lib/file-sweep.ts`,
  `src/instrumentation.ts`, `src/components/settings/FileRetention.tsx`.
- **A server keeps its files in one store, and only `storage.ts` knows
  which.** Files: `src/lib/storage.ts`, `src/lib/storage-s3.ts`,
  `src/lib/storage-folder.ts`, `src/lib/attachments.ts`,
  `src/app/api/attachments/`, `next.config.mjs`.

## Roles

- **Structure is an admin's; content is shared.** A member — and an agent —
  writes values, comments and runs all day, and may add a property, an option
  and a view. Only a person, and only the owner
  or an admin, deletes a property, an option or a view, and only a person
  writes a run's control word. `adminOnly()` and `humanOnly()` say so at the
  top of those routes. An agent that loses its token would otherwise take the
  board apart. Three acts stay the owner's alone — deleting the project,
  handing it over, changing an admin's role — behind `ownerOnly()`. The role
  rule lives once, in `src/lib/roles.ts`, because the settings panels read it
  too; a route never compares a role by hand. An agent is always a member.
  A ship is a member's act, an agent's too: it archives what is over, which a
  member may already do one task at a time, and the agent that deployed is
  the one that knows the release is out. Unship is not: it throws the shipped
  day away, which nothing else can give back, so the option routes keep
  `adminOnly` for `shippedAt` and a ship comes only through its own route.
  Ship is not a loss, so **Yes, ship** confirms in the accent; archive and
  delete keep the red.
- **An agent's switches only take away.** An owner or an admin can switch
  off, for one agent on one board, an act it may otherwise do: create, delete
  and archive tasks, reword or remove a checklist item, change the structure,
  ship. They live on its membership as `project_members.acts`, holding only
  what somebody changed; an act missing from it takes its default from
  `roles.ts`, where Delete starts off and the rest on. `readAgentActs()` reads
  it afresh, as a filter is read, and drops a word the code no longer knows.
  `agentMay()` is the one answer and `mayOnly()` in `api.ts` the one guard; a
  person, with a session or a personal token, always passes. A switch narrows
  and never widens: it is not a permission on a field, and nothing about it
  may give an agent more than a member has. A route that adds an act an admin
  would want to take away asks `mayOnly` with one of the acts there are.

## Interface and style

- **An open and a close of the panel are each a history step, and nothing
  else on the board is.** `writeAddress()` in `BoardApp.tsx` pushes an entry
  when the task in the address changes and writes nothing when it does not;
  `popstate` in `BoardShell` answers a step as a plain open and writes none.
  A task that is gone leaves the address with `replaceState`, so Back never
  walks into it. A view switch stays `replaceState`.
- **A field saves on blur. A destructive action confirms in place. Nothing
  else has a Save button.** Settings used to hold six different save models on
  one page, and the one field a new person edits first was the odd one out.
  Two boxes are outside the rule, and both are comments: the composer posts
  with **Comment**, and the edit of a comment saves with **Update**, with
  Mod + Enter for both. A comment is a sentence somebody signed, so a misclick
  must not rewrite it: its edit box saves nothing on a blur and nothing on a
  closed tab.
  `ConfirmRow` is the answer to "the board has no dialogs": the row becomes the
  question, and the question names the cost in real numbers. When a blur would
  itself be the loss, the blur asks: the project key renames every task, so
  leaving its box turns the row into **Yes, rename** or **Put it back**, and a
  closed tab sends nothing for it. **A closed tab
  sends no blur**, so every such field also says what it owes to
  `useSaveOnLeave`, which sends that one request with `keepalive` on
  `pagehide` — a closed or navigated-away tab; not a tab switched away on a
  phone. It is not an autosave, so a field answers only for what somebody
  typed in this tab: a box that mirrors a saved value holds the old words
  after another tab changes it, and sending those would put the change back.
  In Settings, `useSavedBox` in `src/components/ui/` is the one answer: the
  box draws the saved value until a key is pressed, so its blur and a closed
  tab owe nothing until then, and it holds the base the typing started from.
  The agent rules send that base, and a stale one is refused and shown with
  both texts, as a task's description is.
  A step inside the app sends no blur either: Back, Forward and a press that
  opens another task take the box away with the focus in it. `stepAway.ts`
  blurs the focused box first, from listeners added as it loads, before
  Next's own, because Next draws the next page inside its popstate. It never
  sends from an unmount, which would save what Escape threw away; a box that
  makes a new thing on blur asks `isSteppingAway()` and makes nothing.
  A new blur-saved field that forgets either half loses an edit in silence, or
  undoes somebody else's, and only a closed tab shows it. Every box that holds
  words says it: the title, the description and a checklist item of a task, the
  rows of settings
  and of the account, and the filter box, which is the one that puts a whole
  lens where the others patch a row. The value boxes of the detail panel are
  the exception. `PropertyControl` draws the same scalar and date field for one
  task and for a whole selection, so it holds no address of its own, and
  handing it one for the sake of a leave would put a decision back in a control
  that decides nothing.
- **A form that makes a thing or proves who you are has a button.** It is the
  stated exception to save on blur. Signing in, registering, a reset, a new
  password, a new token and an invite are acts with an answer, not a field
  that holds a value, so nothing is sent until somebody presses the button.
  Such a form checks itself on submit: a box that is empty or short says so
  under itself, turns red and takes the focus, and the server's answer lands
  on the box it is about.
- **A toast is for what failed; a save that worked shows itself.** The field
  holds the new value and the preview follows it, which is the answer. A toast
  on every success teaches people to stop reading toasts, and then the one that
  says a save failed goes unread.
- **Text people read is `--text-meta` or brighter.** `--faint` and the darker
  greys are for decoration only: a rule, a dot, an empty slot. A label in
  `--faint` measures about 2.8:1, which is how four spellings of the field label
  ended up in three greys.
- **Every label is sentence case, and mono is for what a machine wrote.** A
  field label, a table head, a section eyebrow, a tab and a tag are words
  somebody reads, so they are the sans with no letter-spacing, and no rule sets
  `text-transform: uppercase`. Mono capitals made a label look like an id. Mono
  stays for task keys, times, dates in a chip, versions, file kinds, tokens and
  code.
- **Off the board, geometry comes from `components/ui/`.** A button, an input,
  a tag and a card are declared once. They used to be declared three times
  each, at three different heights. The board's top bar takes its geometry
  from there too, so it reads as the bar on every other page. The rest of the
  board keeps its own CSS on purpose. So the two questions a column head
  asks, archive and ship, are not `ConfirmRow`: a column is narrow and ship
  has several answers, so they ask in the board's compact form.
  A board component that leaves the board may take a `bare` variant, as
  `RuleChips` does inside a list's card, which drops the board's own strip
  and keeps the chips. It does not grow a second look.
- **Write short plain sentences**, in the interface, in comments and in commit
  messages. Comments say why, never what.

The full text of these rules is in [docs/rules/interface.md](docs/rules/interface.md).
Each line below gives a rule's first sentence and the files it governs. Read
the full rule before you touch those files.

- **The box is Markdown, and shows it rendered.** Files:
  `src/lib/live-markdown.ts`, `src/components/board/MarkdownBox.tsx`,
  `src/components/board/Markdown.tsx`, `src/components/board/markdown-html.ts`,
  `src/lib/task-keys.ts`.
- **Read mode is the person's, and lasts the tab.** Files:
  `src/lib/read-mode.ts`, `src/components/board/panel/Description.tsx`.
- **The sidebar's fold is the one browser preference the server reads.** Files:
  `src/lib/sidebar.ts`, `src/app/(app)/layout.tsx`,
  `src/components/ui/Sidebar.tsx`.

## Board writes with no yes

This is for the owner's own session: the coordinator and the refinement. Those
skills ask for a yes before each write to the board, unless this page names
the kind. These kinds need no yes:

- Make a task for work that the owner asked for, or for a fault that the
  session verified itself.
- Refine a task of size XS, S or M that has no open product question.
- Move that refined task to Ready.
- Close an escalation when its cause is solved.

These still need a yes, every time:

- How the product behaves or looks.
- Money.
- A message to a person outside the project.
- A delete that cannot be undone.
- A release.
- A task that is larger than M.

At its end, the session lists every write it made with no yes, so the owner
can read them in one place.

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
