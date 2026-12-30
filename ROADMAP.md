# Roadmap

Where Ushabti is, and where it goes next. Short by design. Ushabti is 0.x: it
runs real teams, and a minor release may still change an API. The
[CHANGELOG](CHANGELOG.md) says what each release holds.

---

## Next

- **Ready for a second team.** Ushabti is about to be shown in public. Before
  that, the README shows the board, the docs say only what the product does
  today, and every count in them is right.

## Later

- **A per-view card order.** See the limit below.
- **A board that pages.** A board loads all its tasks at once, which is fine
  for a few thousand. See the limit below.
- **Import from Jira.** Trello and GitHub Projects are in. Jira has no one export — its CSV repeats a column per label and per comment, its dates carry the site's locale, and it stops at 1000 rows — so it waits until somebody asks for it.

## Not planned

Ushabti stays small. These do not fit it, however often they are asked for.

- **A fixed field on a task.** Status, Priority and a due date are properties
  somebody made. A new kind of value is a new property type.
- **A workflow engine.** No rules that move a card for you, no required
  transitions. An agent or a webhook does that from outside.
- **A plugin market.**
- **Per-field permissions.** A member writes values, an admin changes
  structure, and that is all. An agent's switches take acts away on one
  board and give nothing; they are not permissions on a field.

---

## 0.1 — the first board (2026-08-22)

This section records the 0.1 release as it shipped. The sections after it replace what it says.

Everything below works, is tested, and runs in the dev container.

**Accounts and projects**

- Email and password sign-in, session cookie in the database.
- Projects with members. The owner adds a person by email.

**Custom properties** — the whole point of the product

- Seven types: select, multi-select, person, text, number, date, checkbox.
- Create, rename, recolour, reorder, delete. Nothing is hardcoded, not even Status.
- A new project starts with Status, Priority, Assignee, Estimate, Labels and Due. All of them are ordinary rows you can change or remove.
- Show or hide each property on the card.
- Copy another project's card layout, icons and colours into this one, or apply this one's to any of your other projects in one step, from Settings → Card. Properties and options match by name; it is a copy, never a link, and it makes nothing a project does not have.

**Views**

- A view is a board grouped by one select, person or checkbox property.
- Add and delete views. A new project starts with Board (by Status) and List.

**Board**

- Drag a card inside a column and between columns.
- Drag a column header to reorder the options of the grouping property.
- Keyboard drag: Space picks up, arrows move, Space drops, Escape cancels.
- Add a column, which adds an option to the grouping property.
- Add a task from the column header or from the empty area below the cards.

**Task detail**

- Title, markdown description, checklist with a progress bar, markdown comments, activity log.
- Every field edits in place. No dialogs.
- A task has its own link (`?task=…`).
- The panel is dragged as wide as the reading needs, by its own left edge.

**Shared use**

- Live updates over server-sent events. A change reaches every open board in about a second.

**Agents** — humans and machines on the same board

- An agent is a machine member of a project. It can be the value of any person property, write comments and appear in the activity log.
- The owner creates agents and issues tokens in Settings. A token opens one project, is shown once and is stored as a digest.
- Every JSON route accepts `Authorization: Bearer ush_…`, so an agent uses the same API as the browser.
- A run shows the work: a strip along the bottom of the card names the agent, its current step and its age; an Agent tab in the task panel, whose dot pulses while the run is live, adds the plan and the run log.
- Pause and Stop are requests the agent reads and obeys. Take over ends a run at once, and so does dragging a held card.
- A skill in `examples/skill/ushabti/`, so Claude Code can work on the board without being told how each time.

**Engineering**

- Docker Compose and a VS Code dev container.
- A production image and `docker-compose.prod.yml` for self-hosting. Migrations run at start.
- Generated Drizzle migrations in `drizzle/`.
- Seed script with a demo project, two accounts and an agent with a live run.
- 24 unit tests, 24 end-to-end tests. All pass from a cold server.
- GitHub Actions runs the types, both test suites and the production build.

---

## 0.2 — everything off the board (2026-08-22)

This section records the 0.2 release as it shipped. The sections after it replace what it says.

Everything off the board, brought up to the board's standard.

- **Settings is four pages behind a rail** — Properties, Views, People, Project —
  each with its own address, so a doc can link to one. It was a 2,400 px scroll
  with the two things people came for at the bottom.
- **Errors on the settings page are visible.** It called `notify()` on eight
  paths and rendered no toasts at all, so "no account uses that email" arrived
  on a screen that showed nothing.
- **Nothing destructive happens on one click.** Deleting a property, an option,
  a view, a member, an agent or a token asks in its own row first, and says what
  goes with it in real numbers. Deleting a project asks for the key.
- **Structure is the owner's, and only a person's.** An agent token could delete
  a property, delete a view, and clear a pause a person had asked for. It cannot
  now.
- **An account page.** Name, colour from the palette, password, and a count of
  your other sessions with a way to end them. None of it could be changed before.
- **Connecting an agent is a recipe, not a file path.** The token gets a copy
  button, the commands carry the board's own address, the skill is served from
  `/skill/…`, and the panel says when the agent answered.
- **The project key warns before it renames every task.**
- **Loading, error and not-found states.** No route had a loading state; the
  error page trapped you with one button and no digest.
- **A shared `components/ui/`** with a token scale behind it, so a button is one
  size everywhere off the board rather than three.
- **A live board re-syncs when its stream connects**, so a change made while the
  page was hydrating is no longer lost for good.

---

## Since 0.2

Some of what came after 0.2, and why. Each item is in a release now; the
CHANGELOG says which.

- **A board comes in from Trello.** A team that cannot bring its board over
  does not start, and this is the first thing a second team asks for.
  **Settings → Import**, the owner's alone, takes one Trello JSON export:
  each list becomes an option of the property the main view groups by, each
  card becomes a task in the order it had, with its labels, its due date, its
  first member as the assignee, its checklist and its comments. The page is
  the flow, because the board has no dialogs — pick a file and the page
  becomes the preview, press **Import** and it says what was made. Nothing is
  kept on the server in between: the browser holds the file and posts it
  twice.
  **A list becomes an option, never a property.** A name that matches an
  option the board already has is proposed against it, whatever its case,
  spaces and hyphens (an exact name wins, and a gap between two digits
  counts), and the owner can point any list or label anywhere else before anything is
  written. A property the file needs and the project has not got — Labels, Due,
  Assignee — is made as an ordinary property, because nothing on a task is
  hardcoded and an import cannot write a field.
  **Nothing twice.** Every task gets one `import` feed line naming the card it
  came from, and the next import reads those first, so the same file twice
  makes nothing twice. There is no import table: the feed is the record.
  **One lock, one doorbell.** The counter is raised once, the rows go in
  batches of 500, 5 MB and 2000 cards are refused with a sentence that names
  the number, and the lines of one import share an `importId` so a webhook
  rings once for the whole board rather than once per card.
  **Trello only.** Attachments, custom fields, start dates, an archived list,
  everything in the history that is not a comment, and the comments Trello's
  own 1000-action export never held: all left behind, each counted on the
  preview in a sentence. An import adds and never updates, so it is a move and
  not a bridge. An agent gets nothing new.
  **GitHub came second.** The same box takes the JSON of
  `gh project item-list <number> --owner <owner> --format json --limit 2000`,
  read by its `items` and `totalCount`. Each item becomes a task with its
  title and body, Status becomes the columns, labels become Labels, and an
  issue's or a pull request's address goes into a Link property, made when
  missing. An issue is keyed by its address, so one issue that sits in two
  GitHub projects comes in once. The file has no comments, no open or closed
  state, no sub-issues and no option order, and its values carry no types, so
  every other field is named on the preview and left behind. A file cut short
  of `totalCount` says so first: gh stops at 30 items without a word.
  The GraphQL export in `docs/import.md` is the fuller way in: it brings every
  single select, sub-issues and closed issues, which the item list cannot.

- **A date rule can name a window of days.** A rule named one day, so "due this
  week" had to be rewritten every week — and the view a small team opens every
  morning is exactly that one. `is within` now names a window: today, tomorrow,
  this week, next week, the last or next 7 or 30 days, or overdue. The week
  runs Monday to Sunday, written out rather than asked of a locale.
  **The hard part was which "today".** A relative window has to read the same
  on the server and in the browser, and a clock in two zones does not — so
  neither side reads a clock. The day is the project's: one migration adds
  `projects.time_zone`, the owner sets it in **Settings → Project**, the server
  works the day out when it reads the board and sends it on `BoardData.today`,
  and `matches` takes that day as an argument. A browser hydrates with the
  string the server drew. A shared filter then means one week for the whole
  team, which a browser's own day could never do, and an agent — which has no
  browser — reads the same day off the board answer.
  **Overdue is before today and nothing else.** No field on a task is
  hardcoded, so the board cannot know what done means and does not guess;
  "late and still open" is a second rule beside it. `seedValues` skips a
  relative rule for the same reason — which day inside a window a new task
  means is a guess. **This carries a migration:** run `npm run db:migrate`.
  Out of this version: a free N, a per-view or per-person zone, months and
  quarters, and a board that redraws itself at midnight.

- **A task can say what it waits on.** It lived in comments, where nothing
  could read it: an agent picking a task up could not tell that the work in
  front of it was not ready, and a person reading the board could not see why
  a card was not moving. Now a task names the tasks that block it. The card
  wears one small grey chain beside its key and nothing else — no list, no
  count, because a board where half the cards are waiting still has to be
  readable. The panel holds the two short lists, **Blocked by** and **Blocks**,
  each adding by the same box the filter uses and removing with a ✕ that asks
  nothing. **Blocked** joins the filter as a fixed word rather than a property,
  the way a card's key is a fixed row. A circle is refused with one sentence,
  under the project lock. `POST /api/tasks/{id}/blockers` and its `DELETE` both
  take a token, and `board.mjs link USH-71 --blocked-by USH-12` is the short
  way. A blocker stops blocking when it is over, and the owner says what over
  means under **Done when** in **Settings → Properties**: archived, and one option of one property if
  they name one. Nothing is hardcoded, so there is still no Done status.
  **The chain strip is not in.** The roadmap promised "the chain strip from the
  design" and `design-reference/Roadmap Board.dc.html` holds none — its one
  card strip is the run. If another design file exists, the strip comes back as
  its own change.

- **A board reads on a phone.** It was the last screen that did not fit: the
  panel already overlaid below 900 px and the settings pages already fitted at
  390 px, but the board drew every column side by side and scrolled sideways.
  Below 560 px — two 272 px columns need 576 — it draws one column the width of
  the screen, with a strip of column pills above it: a dot, the name and the
  count, the one on screen filled. It is not a second view strip; it names
  columns, and nothing in it drags. A pill, a 60 px swipe and the arrow keys
  all reach another column through one piece of state, and the arrows use the
  cursor the board already has rather than a second walker. A phone opens on
  the first column that is not folded, every time, and on the first column
  when all are. Dragging a card, dragging a column and folding
  are out: a card moves by the grouping property in its panel, or by **Set…**
  on several at once, which is the one value a drop across a board writes.
  Where there is no hover, the check that picks a card is simply drawn.

- **A deleted task can come back for thirty days.** Delete was the one press
  with nothing behind it: the row went, and its comments, its checklist and its
  history went with it. Now a delete is a mark on the task. It leaves every
  board, list, search and count at once, and every route about it answers
  `404` — which is what delete has to mean — but the row is still there. The
  archive page gained a second list, **Deleted, gone in 30 days**, newest
  first, with the days left and one **Put back** that returns the task whole,
  with the key it had. `DELETE /api/tasks/{id}` now answers `goesAt`, the
  `deleted` feed line carries `action`, `key` and `goesAt`, and there are two
  new routes: `POST /api/tasks/{id}/restore` and
  `GET /api/projects/{id}/deleted`. The sweep runs on a delete and on a read
  of that list, because this sweep has no timer of its own. Only the sweep
  of archived files runs on one, about hourly. Thirty days is one
  number in the docs, not a project setting.

- **Pick several cards and set one property on all of them.** Moving ten cards
  to a new owner one at a time was the tenth-time friction a team notices most.
  Hover a card and a check appears in its corner; `x` picks the one the cursor
  is on, and Shift-click picks a run inside one column. A picked card wears a
  border and nothing more. A bar in the top bar says **3 selected** and offers
  **Set…**, which asks the two questions the filter asks — which property, then
  what about it — and writes them all in one call,
  `POST /api/projects/{id}/tasks/values`, which an agent may make too. Escape,
  the ✕ or a change of view ends it, and a card a filter hides leaves the count
  quietly. The bar also offers **Archive**, which asks in the bar before it
  takes the picked tasks off the board, and a list picks the same way: the
  check sits in the gutter, and Shift-click picks a range down the whole list.

- **A page lists the archived tasks.** A search and the task's own link were
  the two ways back to one: enough to find a task you can name, and nothing at
  all for one you cannot. **Archive** in the top bar, beside **Settings**,
  opens `/p/{project}/archived`: every archived task, newest first, with the
  key, the title, when it went and one **Put back**. The key and the title open
  the task as its link does, and a box narrows the list by key and title. It is
  not a view, so it is not in the view strip, and it asks the server nothing:
  the browser already carries the archived rows.

- **An Inbox says what concerns you, in every project.** A mention reached
  a person only if they opened the task. **Inbox**, under Home in the
  sidebar, lists who mentioned you, what was set to you, new comments on a
  task you follow and the questions agents ask you, one row a task, newest
  first, fifty at a time. One line marks where new ends, as "You last looked
  3 hours ago"; opening the page moves it to the newest line drawn, and the
  sidebar counts the new rows. A question that still waits stands above the
  list under "Waiting for you", the longest wait first, and nothing narrows
  that group. There is no read mark on a row and no
  "mark all read": the line is the whole read state. An agent has no Inbox;
  it keeps the feed.
  A person stops hearing a busy task with **Unfollow**, on its comment row
  or in the task's menu, and follows a task nobody named them on with
  **Follow** there. A mention, a value set to them or their own comment
  follows it again.
  Four chips, a project and **Everyone / People / Agents** narrow the Inbox
  and its count together, saved for the person on the press, and a narrowed
  Inbox says so beside its title. A few fixed controls on purpose, not a rule
  builder; no saved sets and no choice per project.

- **A webhook rings when something changes.** An agent listens on the stream;
  a serverless function, a CI job or a chat bot has nowhere to listen from.
  The owner gives a URL in **Settings → Webhooks** and the board posts to it:
  the kind, the task and the moment, never the change, signed with HMAC-SHA256
  over the timestamp and the body. Four tries, at 1m, 5m and 30m. Nothing is
  on the path of a write, so a receiver that is down costs one INSERT and
  slows nobody's board. See [docs/webhooks.md](docs/webhooks.md).

---

## Known limits

These are consequences of the design, not defects. Read them before you build on top.

- **One card order for all views.** A task has a single `position`. Moving a card in the Board view also moves it in the List view, and moving a row in a list moves it on every board. This keeps a drag to one row write. A per-view order needs a second table. A list is the one screen that shows this order whole; on a board you only ever see part of it.
- **A sorted view cannot be dragged inside itself.** A drag writes a rank, and
  a sorted list or a sorted column is not showing ranks, so the rows and the
  cards hold still until the order is given back. A card can still be carried
  to another column, because that writes a value and not a rank. There is one
  order in a project and this is the price of it.
- **A list draws every row it shows.** Like the board, and for the same reason: above a few thousand tasks it needs paging. A row is cheaper than a card, so the ceiling is higher, not different.
- **A list shows what a card shows.** Its columns are its card view, which is the project's until somebody changes it. The project's card leaves off the property the main board groups by, because the board's columns already say it, so a list that follows it puts that property back as a column, and a timeline does too. Nothing is written for it. The first change to the list's columns writes a copy of what it drew, so the property stays.
- **A hidden property holds no value.** A property shown only for some tasks is left out of what those tasks draw, and a value it would hold goes: a write to it is accepted and dropped, and a task whose type changes drops the values its new type does not show. The panel says how many first, and the activity says what went. A value nobody can see would still pass a filter and close a blocker.
- **A board loads all its tasks at once.** Fine for a few thousand. It needs paging above that.
- **A deleted row waits for somebody to look.** The sweep that takes a task
  past its thirty days runs on a delete in that project and on a read of the
  deleted list. It has no timer of its own, and this is not the reason to
  give it one; the one timer there is sweeps the files of archived tasks,
  about hourly. So a project that deletes one task and then never
  deletes another keeps that row past its window until somebody opens the
  archive page — hidden from every read the whole time, and gone the moment
  anybody looks.
- **The browser never loads a deleted task**, unlike an archived one. It is
  not on the board answer at all, because a deleted task must reach no board,
  no list, no search and no count. The archive page asks for that list itself,
  which is why it is the one page that already pages the way the rest will
  have to.
- **The browser loads the archived tasks too**, in `archived` beside `tasks`,
  because the search reads every task in the project and a link to an archived
  one still opens its panel. They are carried light — the key, the title, the
  rank and the date — with no description, no values and no counts, so a long
  archive costs a row of words each and nothing more. Their descriptions stay
  on the server, and `/api/projects/{id}/search` looks through them. No view draws them; the
  archive page draws the same rows. It follows the line below: the day a board pages, the archive has to become a
  query first.
- **Search reads the board the browser already has**, which is why it answers on
  the keystroke. The one thing it asks the server is the descriptions of the
  archived tasks, which the board does not carry; those hits join the bottom
  of the list when they arrive. It follows the line above: the day
  a board pages, search has to become a query. It looks at the key, the title
  and the description, and at nothing else — a comment or a checklist item is
  not searched. A key match comes before a title match, and a title match
  before a description match. Two hits that match equally well put the live
  task first, then the one changed most recently — an archived task by when it
  was archived — and equal times keep the board's order.
- **The activity log has no limit.** The panel reads the last 60 entries, but the table only grows.
- **A webhook can reach a receiver twice, though no try is sent twice.** Each
  try is claimed in the database before it goes out, so two processes never
  send the same one. But a server that stops while it sends, or an answer that
  comes too late, leads to another try of a body that may have arrived. Every
  body carries a `delivery` id for exactly that, and a receiver is told to
  skip an id it has seen.
- **A webhook keeps its last 20 deliveries.** Older ones go as new ones
  arrive, on the write and with no timer of their own — the same sweep a new reset link
  does on the spent ones. The record is for reading, not for auditing; the
  feed is the record.
- **A delivery that fails four times is dropped.** By then it is old news, and
  the way to catch up is `/activity?after=…`, which is what the feed is for.
- **Only Select, Sprint, Person and Checkbox properties can group a board.** A multi-select would put one task in several columns, which the drag logic does not handle. A list groups by nothing, so this does not reach it.
- **A property cannot be deleted while a view groups by it.** Point the view at another property first. This is on purpose: a view without its property is meaningless.
- **One open run per task.** A second agent that claims the same task gets a 409. Two agents on one card would need a lock nobody can hold.
- **A waiting run holds its card until somebody answers or takes it over.** The
  board never closes it for silence, because waiting is silence on purpose.
- **The watcher needs a POSIX shell.** `--run` goes through `sh`, and stopping a
  session stops its process group. On Windows it refuses to start: run it
  under WSL.
- **The rate limit is one process deep.** Ten failed sign-ins, sign-ups or agent
  tokens in ten minutes are answered 429 — per address, and per email on
  sign-in. The count is in memory, so a restart forgets it and a second process
  would keep a count of its own. That is the reason to run one copy of the
  app. A proxy that limits requests is still worth having in front, and it is
  the proxy that writes the `x-forwarded-for` the limit reads.
  `USHABTI_SIGNUP=closed` stops new accounts altogether.
- **Pause and Stop are cooperative.** Ushabti cannot reach into another machine. An agent that ignores the control word keeps running; the log records the request, and Take over always works.
