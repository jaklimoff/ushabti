# Working on Ushabti

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. It has the set-up, the checks
that must pass, the style, and how a release is made. [ROADMAP.md](ROADMAP.md)
says what the project will not do. This page holds only what those two do not,
and what is easy to get wrong.

The rules by area:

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

- **The card stays quiet.** One strip at the bottom: who, what, how long. The
  plan, the log and the buttons belong to the Agent tab of the panel, which
  exists only while a run does. A board with ten runs on it has to stay
  readable, which is why the step count and the log ticker never reached the
  card. The panel head carries the card's one line and nothing more, drawn by
  the same `RunRow`, as a button to that tab: the tab sits under the fields,
  and a task an agent is working on must not open on fields alone.
- **A card draws the card view and decides nothing.** What a card carries is
  `projects.card_view`, one object of `rows` that everybody on the board shares:
  where each row sits and how it reads. `TaskCard` knows how to draw a chip and
  nothing else — which chips there are, where they sit and how they read all
  come from `src/lib/card-view.ts`. Adding a property type means one line in
  `KIND_OF_TYPE`. Putting a decision back in the card, however small, splits the
  answer in two. The detail panel takes the same colour by the same route:
  `cardAccent()` asks the card view for the stripe the card wears, so moving the
  edge moves the panel with it and no screen names a property of its own.
- **A card draws again for its own task and for nothing else.** `TaskCard`
  and `TaskRow` are `memo` and read only `useCardLook()` of the store: what
  every card shares and that changes only with the card view, the people, the
  zone, the keys or whether anything is picked. What belongs to one task —
  its run, its pick — comes down as a prop. So every prop a parent hands one
  must hold still while its task does: a handler takes the id and comes from
  `useStable`, a sensor's options are made once, and a `SortableContext` gets
  `useSameIds`, because dnd-kit reads a new array of ids as a new order and
  hands every card a new style. A read of the board goes through
  `shareEqual()`, so a task nobody touched stays the same object and a read
  that changed nothing changes nothing. `CardRenders.test.tsx` counts it.
- **The rows have one order, and it is the Settings drag.** The properties
  carry it in `position`. Seven parts a task has of its own — `_key`,
  `_parent`, `_checklist`, `_parts`, `_comments`, `_created` and `_updated` —
  sit in the same order: `projects.row_ranks` holds a rank for each one
  somebody moved, in the rank space of `position`, and nothing for the rest.
  A row nobody moved stands where it always did: `_key` and `_parent` before
  every other row, the rest after every other row. `rowOrder()` in
  `src/lib/row-order.ts` is the one place that merges the two, and
  `cardOrder()` in `card-view.ts` reads it and puts `_title` and `_desc`, which
  have places of their own, behind the key while it leads. The chips that
  share a place on a card and the columns of a list follow it; the task panel
  follows it for the properties and keeps its own sections for the rest.
  The card view holds no order. Every handle on the order calls `moveRow`,
  naming what it landed on, and writes nothing to the card view: the Settings
  rows, where the built-ins are rows too; a chip of the card editor dropped
  on another in its place; a list's heading dropped on another; a grip in the
  Columns drawer. The title and the description are no target and do not
  move. On a list the key and the title do not move either, because they
  open every row. Nothing in a list's head slides while one is carried,
  because the values under it cannot; a bar says where it lands. A finger
  never lifts a heading, because a finger on a heading is somebody scrolling
  a wide list.
  The move is one route, `POST /api/projects/{id}/row-order`, guarded as a
  property move is, and `planMove()` makes it: one new rank for a property
  that moved, between the properties around it, and every run of built-ins
  that no longer fits between its two properties spread out again. The
  browser runs the same `planMove()` for its guess and takes the route's
  answer, because a built-in sits by rank and a stale rank would draw it on
  the wrong side. Every writer of a property's rank asks the built-ins too:
  a property made now takes `rankForNewProperty()`, after the last property
  and before any built-in behind it. A writer that read only the properties
  would hand out the very rank a built-in holds.
  One rule sits on top, on a card only: until somebody moves the key, in each
  place a square of colour — a chip in mode `colour` — comes first, so a card
  nobody rearranged still opens with its square. Once `_key` holds a rank the
  order alone decides, so the key can stand before a square or after it. That
  is the owner's decision of 2026-11-30, after the one of 2026-11-29 that
  sent a face and a checkbox's icon back into the order. `buildCard` keys it
  off the mode and the key, never off a property. The card view used to keep
  an `order` of its own, so a property dragged up in Settings moved in the
  panel and stayed where it was on the card. Old rows still carry that
  `order`; `readCardView()` does not read it and does not write it back. Do
  not give the card view an order again, and do not keep a second order for
  the built-ins: it would drift from Settings the same way.
- **The card view is read afresh, never cleaned up**, exactly as a filter is. A
  row can name a property that has been deleted, so `readCardView()` throws
  those away every time — on the server in `loadBoard`, and again on the write.
  It settles the invariants in the same pass: the title never moves, one row at
  most holds the edge, and a mode a row's kind cannot read becomes one it can.
  An `order` saved by an older release is dropped in the same pass. Do not add a
  cleanup pass to the delete transaction; it would lose the same race the filter
  one would.
- **A look is copied, never linked, and it goes both ways.** Settings → Card
  copies another project's default card and the icon and colour of its
  options and checkboxes into this one with **Copy from…**, and puts this
  project's on the projects somebody ticks with **Apply to…**, once, on a
  press. Nothing remembers where it came from: a link would change a board for
  people who pressed nothing, and a card view shared by two projects has no
  owner. Ids belong to one project, so `src/lib/look.ts` is the one module
  that decides the match — a property by its name as `sameOptionName` reads
  it and by its card kind, an option by its name inside a matched pair — and
  the counts and the words of both questions. **Apply to…** counts from this
  project's side with `appliedMatch`, which turns the write's own match round
  rather than matching again. `writeLook()` in `src/lib/look-write.ts` is the
  one write of a project, and both routes call it. Apply writes every ticked
  project in one transaction under `withProjectLocks`, which takes the locks
  in id order, so a failure writes nothing anywhere and the numbers in the
  question stay true; a project the caller is not in refuses the whole
  request. A copy makes, renames, moves and deletes nothing, and never touches
  a view's own card: a property with no match keeps the row it has.
- **Nine rows of the card view are not properties.** `_key`, `_title`,
  `_desc`, `_parent`, `_checklist`, `_parts`, `_comments`, `_created` and
  `_updated` are the task row the board already has, given rows so that
  somebody can take them off. `_parts` is the count of a parent's children
  that are done, worked out by `loadBoard` from `isOver`. `_parent` is the
  task this one is a part of, under the title by default and on a card
  arranged before it existed too. It is not a property because a parent is
  a link, read on the server: `loadBoard` sends `parentId`, and the card is
  handed the parent's key and title as two strings, so renaming a parent
  draws its parts again and nothing else. A parent that was deleted is on no
  board, so it draws nothing. `_created` and `_updated` are the two
  moments the server stamps, drawn as the day in the project's zone; they
  start off, also on a card somebody arranged before they existed, because
  every task has both. They are not fields on a task and must never become
  any: nothing writes them, and the words are fixed. All but `_title` and
  `_desc` move in the one order, by a rank on the project, never on a task.
- **The board has one tab stop.** The cursor is a card, and that card is the
  only card `Tab` can reach; `BoardCanvas` holds which one and `TaskCard` sets
  `tabIndex` after dnd-kit's own attributes, which hand every card a stop. Give
  the cards their stops back and `Tab` walks all forty before it leaves the
  board. The cursor is also the focused element, so the arrow keys move focus
  and the drag sensor keeps working — which is why `BoardCanvas` ignores the
  arrows while a card is lifted. Those arrows belong to the drag.
- **Nothing on this board may be picked by the distance between corners.** A
  column is as tall as the board, so an empty one has two corners hundreds of
  pixels away and loses every sum to a small card one column further over. That
  is why `collision` reaches for the pointer first and rectangle overlap second,
  and why the arrow keys of a lifted card work the columns out themselves in
  `liftedCardCoordinates` instead of asking `sortableKeyboardCoordinates`. Both
  halves have to hold: the drop target is one decision, where the key puts the
  card is another, and a release that fixed only the first one read as fixed.

## Views, lists, roadmap and timeline

- **A view has a kind, and a list is the same tasks lying down.** `views.kind`
  is `board`, `list`, `roadmap` or `timeline`, and nothing else about a view changes with it: one
  filter set, one card view, one card order. The kind touches the card view in
  one place, `readCardView()` for a view with no copy, below. A list groups by
  nothing on purpose — sections would need a second drop model, where a drag writes a
  property value, which is what a board already is. It keeps `groupById`
  unread, so turning it back into a board restores the same columns; that is
  also why the property delete route counts only the kinds in `GROUPED_KINDS`,
  and why `defaultGroupById()` asks only those. Let a list answer either one
  and a remembered word starts pinning a property nobody is grouping by, or a
  property comes back onto every card in the project.
- **A view may keep a copy of the card view, and nothing else of it.**
  `views.card_view` is null until somebody changes that view's card, and a null
  view draws the project's and follows it. `readCardView()` takes the view's
  rows first and the project's second, so there is still one reader; the store
  asks it once for the open view, and `cardAccent()` and `listColumns()` read
  that answer. The project's card is arranged for the main board, so a view
  that follows it reads it once more for what it is, in that reader and
  nowhere else: a board leaves its own columns off, so a card under 0.2 does
  not say 0.2 again, and a list puts the main board's columns on, so a list
  has its Status. Nothing is written. The first change to such a view copies
  what it drew, so the copy keeps both. A copy is a whole card view, never a set of changes on top of
  the project's: a diff would need its own rules for a row the project later
  moved. It holds no order and no edge rule of its own, for the reasons above.
- **A roadmap is a row per dated option, and reads its property as a board
  does.** Its `groupById` is always a select, because only a select option
  carries dates. `roadmapRows()` in `src/lib/roadmap.ts` is the one place that
  says which rows there are and where a bar starts and ends; the fill is
  `progressOf`, the column header's own. A filter on the roadmap's property
  takes rows away through `allowedColumns`, exactly as it takes columns. An
  archived task carries no values on the board, so the board sends what a
  roadmap needs of them in `archivedUnder`: the oldest day and the count per
  dated option. An archived task does carry `shippedIn`, the name of the
  shipped release the changelog lists it under, so the Archived page can say
  why it left. That is a word worked out on the read, not a value: nothing
  writes it, and no filter, sort or card reads it. One thing on a roadmap
  drags: the right end of a bar that has not shipped, which moves its target by whole days, and the arrow keys do
  the same from a focused bar, with Enter to write and Escape to put it back.
  It writes `targetAt` through the option PATCH Settings uses, so the roadmap
  decides nothing new, and only for somebody that PATCH answers: the board
  carries `project.mayStructure`, false for an agent with **Change
  structure** off. A bar's start, a whole bar and a row's place do not drag;
  those stay in Settings, and the panel a bar opens says so with a link.
- **A timeline is a row per task, between two pointers.** `views.config.dates`
  holds `startBy` and `endBy`, two date properties somebody made, and
  `readTimelineDates()` reads them afresh on the server and on the write, as
  `readStartFolded` is read: a pointer to a property that is gone or is no
  longer a date reads as none, and the property delete route neither cleans it
  up nor refuses. `timelineRows()` in `src/lib/timeline.ts` is the one place
  that says which rows there are, which section each is in and where a bar
  starts and ends; the days come from `roadmap.ts` through `Days.tsx`, the one
  axis a roadmap and a timeline share. A timeline keeps `groupById` unread, as
  a list does, and takes its rows, its order and its seed as a list does. A
  start after the end is drawn, never corrected. There is no date range type
  on purpose: two date properties are already values every other view, filter
  and agent reads, while a range would be a second way to say a date that
  nothing else understands.
- **An iteration is a select whose options always carry dates.** It shares
  everything with a dated select: the option ids, the columns, the header date,
  Ship, "is current", the roadmap, the changelog and the option drag. So a
  check that means "a select" asks `isSelect()` or `hasOptions()` in
  `types.ts`, and `carriesDates()` answers true for an iteration and for a
  select whose stored `config.dated` is on. No screen offers that flag any
  more: **Use releases** makes a select with it on, and a select that had it
  keeps its boxes. It is its own type because a sprint is not a version:
  many, short, made by a cadence, and closed rather than shipped. Those
  differences hang off the type, never off the name Sprint. A version or an
  epic stays a plain dated select. A shipped option of any dated property
  folds away all the same: `isOpenOption()` asks `carriesDates()`, so a
  shipped sprint and a shipped release both leave the columns, the pickers,
  the filter and Settings, and stay on the tasks that hold them.
- **Releases and sprints are two switches, and each is a pointer.**
  `projects.releaseBy` and `projects.sprintBy` name the select and the
  iteration, in the `typeBy` pattern: no foreign key, read afresh by
  `readReleaseBy()` and `readSprintBy()`. "Are sprints on?" asks the pointer
  and never a name, so a plain select named Sprint is just a select. Off
  clears the pointer and nothing else; on takes the property the pointer
  names, or else the first dated select or iteration there is, before it
  makes one, so off and on again never makes a second. Two dated selects
  still both date, ship and draw a roadmap: the pointer says which one is the
  releases, and `carriesDates()` never reads it.
- **A row draws the card view and decides nothing**, exactly as a card does.
  `listColumns()` in `src/lib/list-view.ts` is the one place that says which
  columns a list has: a row that is off the card is off the list, the edge is
  the stripe and not a column, the description joins the title because a line
  has one line, and the key and the title open the row because a table is read
  from the left. The rest follow `cardOrder()`, as the chips on a card do. The
  five places of a card collapse to "a column" — a place says where a chip sits
  on a _card_ — so adding a property type is still one line in `KIND_OF_TYPE`
  plus one width. `buildRow()` sits beside `buildCard()` and shares `chipsFor`,
  so a value cannot read one way on a card and another in a list. Its one
  deliberate difference is that a colour chip and a face get their names
  back: a column's heading names the property, never the value, and two
  initials under Assignee name nobody to a newcomer. The key always opens a
  list, even when the card leaves it off, because it is what somebody pastes
  to name a task.
  A list arranges its columns in the **Columns** drawer, where a board has its
  **Layout** drawer, and it writes the same card view: a tick is a place off or
  on, a look is a mode. So the drawer offers only the looks a row draws,
  `listLooks()`, and never Colour or Avatar alone. It always writes the list's
  own copy and never asks about the default card, because a list draws no
  card and nobody arranging columns is thinking of one. Every column but the
  key and the title has a grip, in the one order, and the grip calls
  `moveRow`, like the heading drag.
- **One view is the main one, and it is named rather than unnamed.** The word
  says two things at once: which view a board opens on when nobody has picked
  one, and which view cannot be deleted. So the route takes `isDefault: true`
  and nothing else — the flag comes off the old view and goes on the new one in
  one transaction, because a project with two main views, or with none, answers
  "which view opens?" twice. It is `adminOnly`, beside deleting a view, and it
  moves what `defaultGroupById` answers: on a project that never arranged a
  card view, the main view is the one that says which property the columns are.
- **A view is dragged by naming what it landed on, never a rank.** The strip
  and the settings page write the same one order, so `landedAfter` in
  `src/lib/landed.ts` is the only place that works the neighbour out and the
  route is the only place that makes a rank, under the project lock. A
  row in Settings is dragged the same way: `moveRow` takes what it landed on
  and asks that one helper. So is a project on Home, with one
  difference: the order is the person's, a `position` on their membership, so
  its route reads only their memberships and locks their user row instead of
  a project. `joinProject` in `src/lib/membership.ts` writes every membership,
  at the top of that person's list.
  A pill is a button first: the drag starts after five pixels and dnd-kit
  swallows the click that follows, so picking a view and moving one cannot
  happen at once. The pill's colour follows the view and not its place, because
  a pill that changed colour as it passed its neighbour would read as another
  view. The keyboard route is the grip in settings; the strip keeps Space and
  Enter for picking a view, which is what a top bar is for.
- **A list can show each parent's parts under it, and the filter picks the
  top rows.** `views.config.nested` turns it on, read afresh by `readNested()`
  and written `humanOnly`, as the starting fold is. `listTree()` in
  `src/lib/list-tree.ts` is the one place that decides the rows: a task that
  passes the filters is a top row unless its parent passes too, an open
  parent shows all of its parts whether they pass or not, and a part whose
  parent does not pass is a top row of its own. That is the owner's decision
  of 2026-11-28, made for the Epics view: a view filtered to the epics asks
  what is in each one, and a part hidden by the same filter would answer
  nothing. It is the one place a filter and the screen give two answers, and
  only in this mode; the task count still counts what passes. What is open is
  the person's, in the browser, as a folded column is, and everything starts
  folded. The cursor walks the rows on screen through `cursorTarget`, Right
  and Left open, fold and step between a parent and its parts. A part under
  its parent does not name it again. An unsorted tree drags: a top row among
  the top rows, carrying its open parts, and a part among its own parent's
  parts. Each row carries `peersOf()` in its sortable data, and the list's
  `closestCenter` and arrow keys see only the rows of the lifted one's set,
  so the targets are limited and the collision is not. The drop names its
  neighbours among those rows, so the one rank says where it is among its
  siblings. No drag changes a parent; **Part of…** does. A sorted tree
  holds still, as a sorted list does. In a tree the Children and Parent
  columns are not drawn, because a parent carries its parts bar by its title
  and a part under its parent needs no name; a part drawn as a top row names
  its parent by its title instead. `listColumns()` is still the one place that
  says so, with `{ nested }`, and the card view is never written for it.
- **A list is one column of rows, so it walks the board's own cursor.**
  `cursorTarget` over a single synthetic column already answers up, down, Home
  and End, and answers null sideways because its loop finds no second column.
  It must not grow a second walker. For the same reason a list uses dnd-kit's
  own `closestCenter` and `sortableKeyboardCoordinates`: the board overrides
  both to beat a column as tall as the whole board, which loses every sum of
  corner distances. A list has no such container, and unifying the two breaks
  the board.
- **`allowedColumns()` has no equivalent in a list, and must not gain one.** It
  removes a drop target a card could not survive. A list has one drop target
  and every visible task lives in it, so there is nothing to remove.
- **A task added to a list is seeded for the whole filter.** `seedValues()`
  skips the grouping property because the column decides it; a list has no
  column, so it passes `null` and the filter answers for that property too.
  Without it the row is written and hidden in the same breath.
- **A fold is the person's; a view's starting fold is only where a browser
  starts.** `views.config.startFolded` names the options whose columns a
  browser draws folded while it has never folded or opened a column on that
  view, and the server draws it, so the first paint is right. Once a browser
  writes any fold, even none at all, `foldedOf()` answers with its own for
  good. `readStartFolded()` reads it afresh as a filter is read, and the
  write is `humanOnly` for the same reason. The column head's fold button
  stays "fold it for me".

## Sort

- **A sort writes nothing, which is why a sorted view holds still.** The rank a
  task carries is the one order every view shares; `src/lib/sort.ts` decides
  only what a screen draws, and never writes. So a drag that wrote an order
  nobody on that screen can see would leave the card where the sort puts it,
  which reads as the drag having failed. A list answers by holding every row:
  `useSortable` is disabled and `Space` is swallowed. A board cannot answer that
  way, because a card still has to be able to reach another column — so it holds
  only the inside of a column. `HELD` in `Column.tsx` is a strategy that moves
  nothing, `liftedCardCoordinates` swallows up and down while a card is lifted,
  and a drop into another column writes that column's value through `setValue`
  and no rank at all. One chip is the way back out of both. A board is asked for
  the order from a **Sort** button beside **Filter**, because it has no heading
  to press; its rows are `listColumns()`, the columns a list would draw, named
  as a list names them, so one question has one set of words. The order itself
  is applied once over the whole board before `buildColumns`, which keeps the
  order it is given — there is no second comparator and no pass per column. A
  sort is read afresh like a filter: `readSort()` throws away one that names a
  column that is gone, on the server in `toViewDTO` and again on the write. It
  is not `humanOnly` — a filter is guarded because it hides work from the
  people, and a sort hides nothing.
- **A sort belongs to the person who picked it.** A sorted board holds still,
  so an order written on the view stopped the whole team dragging inside a
  column with nothing on their screens to say why. `setSort` writes the lens,
  beside the rules in the same `filters` jsonb, so there is no second row and
  no migration; `readLensSort()` reads it afresh as `readSort()` does. Mine
  wins over the view's while it exists, and the store's `sort` is that one
  answer, so everything that orders or holds still asks it and a board holds
  still only for the person whose order it is. A lens is put whole, so every
  write of it — the rules, the order, the widths, the board width, and the
  filter box's `useSaveOnLeave` — carries all four; a write that left one out
  would take it away. The lens writes go out one at a time, in order, because
  a slider walked with the arrows puts one a key.
  The board width is how wide one person draws a board's open columns,
  `board: { width }`, read afresh by `readLensBoardWidth()` in
  `src/lib/board-width.ts`: off the range or the step reads as the nearest
  width the slider can stand on, and anything else as 272. It is one
  variable, `--column-w`, on the board canvas, never a prop of a column or a
  card, so the slider in the Layout drawer moves no card. The slider draws as
  it moves and writes on its release. A folded column keeps its 40, and a
  phone ignores it. A lens of the default width alone is deleted.
  The widths a person drags a list's columns to sit in the lens too, as
  `widths`, read afresh by `readLensWidths()`, for the same reason as the
  order: what fits one screen does not fit the next. They are shares of the
  list, never pixels, drawn as `max(floor, calc(var(--list-panel) * share))`, where
  `--list-panel` is the width of the list's window, measured. A drag keeps the row's
  width: `dragColumns` in `src/lib/column-fit.ts` takes a growing column's
  room from the empty space at the end, then from the columns to its right,
  and stops at their floor. The page listens for the release, not the edge,
  because an edge that missed it kept resizing under a plain hover. Promote
  leaves the widths in the lens, and Clear leaves them alone, because they
  hide and order nothing. The board width stays through both, for the same
  reason.
  **Save for everyone** moves the order with the rules in the one transaction
  it already has. `pressSort()` is the one place a press is worked out against
  the view's order: mine never repeats the view's, and a press that would fall
  back to the order already on the screen turns it around instead. The view
  can still carry an order for everybody, and its chip asks before its ✕
  takes it away, as a shared rule does.
- **A sort keys off the card kind, and off the type only where it must.** A
  select orders by its option index, because that order was arranged by hand
  and is the meaning; a multi-select by its lowest index, because its values
  arrive in whatever order somebody clicked them. Empty always sorts last, both
  ways; an unticked checkbox is not empty but a value, because a checkbox draws
  no empty state, so it sorts Ticked first or Not ticked first. Equal keys fall
  back to `position` so a list never shuffles and always agrees with the board.
  Words go through one named `Intl.Collator`, not `localeCompare`: the list is
  drawn on the server and again in the browser, and the default locale differs
  between them — the same hazard the written-out month names in `board.ts`
  exist for.

## Filters

- **A filter is read afresh, never cleaned up.** Nothing rewrites a view when
  the property or the option one of its rules names is deleted, so a saved rule
  can point at nothing. `readFilters()` throws those away every time the board
  is read — on the server in `toViewDTO`, and again on the write in the view
  route. Do not add a cleanup pass to the delete transactions instead: it would
  have to run in four places and would still lose a race. A rule nobody can see
  must never keep hiding cards, which is why the chips and the hiding are drawn
  from the same reading.
- **A filter a person adds is theirs, and the two sets join by being put end to
  end.** `view_lenses` holds one person's rules for one view; the view's rules
  are the team's. `mergeFilters()` is the one place they meet — the view's
  first, then theirs — and everything that hides, counts, seeds or drops a
  column reads that one answer, so `visibleTasks`, `allowedColumns`,
  `seedValues` and the pill's count can never disagree with the screen. The
  strip is the only place the two are told apart, because it is the only place
  where it matters which ✕ you pressed. A lens narrows and can never widen: a
  member cannot see past a view's rule, which is what the main view is for.
  `readFilters()` runs on both sets, on the server and on every write. Writing
  a lens broadcasts nothing — it moves one screen, and the stream is for what
  the team shares — while **Save for everyone** is one transaction under the
  project lock and does broadcast. An agent has no lens and never reads one:
  `filters` on the view DTO stays the view's.
- **One property carries one rule, whoever asked.** Two rules about one
  property empty the board with two chips that fight each other, and promoting
  them hands that to the team. `clashOf()` in `src/lib/filters.ts` is the one
  place that decides it, as `hasAnswer()` is for a question: the panel refuses
  the pick with the sentence `clashSaid()` builds, and both routes a rule comes
  in by — the lens `PUT` and the promote `POST` — answer 409 with the same
  sentence. It counts the property and not the operator, because nobody reading
  two chips can tell a pair that narrows from a pair that can never both pass.
  That counts a date, which is the price: two date rules inside one set are
  still two rules on purpose, but a date rule of a lens on a property the view
  already dates is refused with the rest. `mergeFilters` stays a plain joining
  — the guard belongs at the doors a rule comes in by, and a lens can become a
  clash after it is written, which is why every door carries it. `clashOf`
  answers null for a property it cannot name, and that is safe rather than lax:
  every caller reads both sets with `readFilters` first, so a rule about a
  deleted property is gone before the guard sees it.
- **Every rule has to pass, and "is not" keeps the empties.** A filter narrows;
  there is no "any of these rules". A task with no priority is not High, so
  `Priority is not High` shows it. Jira's `!=` drops those, which is how people
  ship a board they believe is complete. "Nothing yet" is a _value_ in a rule's
  set — `NO_VALUE_KEY` — and not an operator, so "Doing, or nothing yet" is one
  rule rather than two that can never both pass.
- **A filter that names the grouping property takes its columns with it.** An
  empty column you may still drop a card into is a trap: the card would vanish
  where it landed. `allowedColumns()` removes them, and nothing is lost, because
  a task in one of them failed the same rule. For the same reason a column
  cannot be _dragged_ through such a filter — a drop can only name the column it
  landed after, and the option order belongs to the property that everybody
  shares. And a new column made under one joins the rule, because nobody makes
  a column in order not to see it.
- **Picking a property asks a question; it never answers it.** A new rule
  carries no value, so nothing is written to the view, nothing is broadcast and
  no chip is drawn until somebody says what they meant. `hasAnswer()` is the one
  place that decides, and both the panel and `readFilters()` ask it, so a rule
  that reaches a board always means something. The operator may have a default —
  that is the shape of the question, not the answer.
- **Adding a task under a filter fills in what the filter asks for.** Otherwise
  the card is written and hidden in the same breath with nothing on screen to
  say why. `seedValues()` answers only a rule it can answer without guessing —
  one value, positive, and not the grouping property, which the column decides.
  The composer says what it will write before it writes it.

## Search

- **A search is not a filter, so it must not read one.** `searchTasks()` in
  `src/lib/search.ts` looks at every task in the project and never at
  `visibleTasks`: a filter decides what a view shows and everybody sees it,
  while a search hides nothing, writes nothing and ends by opening one task.
  Narrow it to the view and the one thing a person does with a key somebody
  sent them — paste it in, open the task — stops working on any filtered
  board. What is owed instead is a word on the row: a hit the view is not
  drawing says so. **Find a task** sits in the top bar and not in the view
  strip for the same reason; the strip holds what belongs to a view. It, `/`
  and Mod+K open search as a palette in the middle of the board, a dialog
  whose one input holds the focus the whole time, so there is no trap to
  keep. Every key is caught on the way down there, so its Escape closes it
  and nothing else: an open task and the picks stay. The words live in
  `Search`, not in the palette, so it opens again on them. The board carries
  an archived task without its description, so `searchArchived()` looks
  through those on the server, and `joinArchived()` puts what it finds under
  the browser's hits: a description-only archived hit is the last rank there
  is, so it can arrive late without moving the row under the cursor.
  The palette also jumps, and `src/lib/jumps.ts` decides its rows: the
  views, the pages and the person's other projects are matched by name in
  the browser, from what the board and the sidebar hold, so it sends no
  request for them and `searchTasks()` stays about tasks. A page is offered
  only where the top bar or the sidebar offers it. "Opened lately" is the
  browser's, per project, read as the palette opens. New task rings
  `NEW_TASK`, which `useNewTask` hears beside `n`, so the two cannot put a
  task in two places.
- **The palette's pane names no property.** Beside the hits it draws the
  task under the cursor from what the board already holds, so moving through
  the hits asks the server nothing. Its values are `buildPane()` in
  `card-view.ts`: every property that holds a value, from `cardItems`, so in
  the one order of Settings, and never asking which rows the card view has
  off, because a value the card hides is still worth seeing before opening
  the task. A value reads as a list cell does, by `buildRow`'s rule through
  `chipsFor`. How much of a line a value takes is its type's, in
  `PANE_ROOM`, a `Record` over every type, so a new type cannot be added
  without saying half or whole. Six lines, then a count of the rest. Who made
  the task comes on the board as `createdBy`, an id read through
  `personOf()`, for the same reason. An archived hit draws no values: the
  board carries none for it, and the pane does not ask.
  The description is the page's `Markdown`, so marked and DOMPurify stay
  out of the first load, and it is `inert`: a link in it takes no press,
  which lands on the pane and opens the task. The words a search matched
  are marked by `markFound()` in `src/lib/mark-found.ts` after the
  sanitiser, as text wrapped in `<mark>` and never inside code, so marking
  adds no tag of the markdown's own. The run's line is `RunRow`, the card's,
  and the parent is `nameOf`, as a card names it.
  A view's pane is `viewPane()` in `src/lib/view-pane.ts`: the view's own
  filters and sort, the team's and never a lens, through the same
  `applyFilters`, `sortTasks`, `buildColumns` and `allowedColumns` the view
  draws with, so its counts are the view's. It names one property, the one
  the columns follow, because the view names it too.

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
  `src/lib/inbox.ts` decides the words. Read state is `users.inbox_seen_at`,
  one moment per person, moved forward to the newest line the page drew and
  never to now. It is never a mark on a row: no read flag, no "mark all
  read". The sidebar's count rides on `/api/home/projects`, two statements
  more on the read it already makes on a ring, so there is no second stream
  and no timer. Moving the cursor writes no line and rings nothing.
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
- **Pause and Stop are requests, not commands.** The server cannot reach into
  another machine. It writes a word on the run; the agent reads it in the answer
  to its next report and obeys because it said it would. Only **Take over**
  decides anything, because it acts on our own database.
- **A beat is not a report.** `updated_at` is the last thing an agent said.
  `beat_at` is the last sign that its process is alive. The lease that closes a
  silent run counts reports and never beats. Let a beat write `updated_at` and
  a heartbeat left behind by a killed session holds a card open all day, which
  is the exact fault the lease exists to fix.

## Files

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
- **The box is Markdown, and shows it rendered.** The description is a
  CodeMirror editor that draws every line but the cursor's as the page would,
  and it never stores another format: the agents read and write Markdown, and
  a block editor's own format round-trips Markdown with loss. `pieces()` in
  `src/lib/live-markdown.ts` decides what a line draws; the files and the task
  keys come from the page's own rules through `previewContextFor()`, so a
  file or a key cannot read one way in the box and another on the page. The
  parser is Lezer's GFM plus the single tilde marked strikes, and
  `live-markdown-parity.test.ts` holds it to marked. The editor is a lazy chunk
  that imports none of those rules: imported from there, they move into one
  more chunk the board page has to fetch. The page's own Markdown is lazy too:
  `markdown-html.ts` is the one place Markdown becomes HTML, the render and
  the sanitiser together, and `Markdown` imports it only after it mounts, so
  no first load carries marked or DOMPurify. `task-keys.ts` stays free of
  marked, because the board and the live box read it.
- **Read mode is the person's, and lasts the tab.** The lock in the
  description's head draws the words as the page's `Markdown`, so a stray
  click or key changes nothing and a link opens. A lock on the task would be
  a fixed field, and it would stand in the agents' way, so it is one switch
  in `sessionStorage`, read by `src/lib/read-mode.ts`, for every task: a
  reload keeps it and a new tab starts open, so a lock forgotten costs one
  click and never a day. A press on the locked words says so by the lock,
  with **Edit**. Nothing reaches the server.
- **The sidebar's fold is the one browser preference the server reads.** It
  moves the whole page, so `FOLD_COOKIE` in `src/lib/sidebar.ts` is read in
  the `(app)` layout and the first paint is already right; anything else a
  browser keeps, a column fold or a view, is read after the paint. The layout
  outlives each page, so the sidebar holds the tab's one stream: a board lends
  its own through `useLendStream`, and Home hears it through `useTabRings`
  rather than opening a second one.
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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
