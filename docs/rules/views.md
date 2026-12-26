# Views, lists, roadmap and timeline

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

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
  A cell of a select, a sprint, a person or a date opens the panel's own
  control under it, drawn open with no trigger (`bare` on `PropertyControl`),
  so there is one menu and one date box on the board. `cellsInPlace()` in
  `src/lib/cell-change.ts` says which cells do, and leaves out a property the
  task does not carry; the row is told, draws those cells as buttons outside
  the Tab order, and calls a handler. The list draws the one box, `CellBox`,
  which comes in a lazy chunk, writes the one task through `setValue`, and
  asks first inside itself when the value would hide others. A cell changes
  only its own row: **Set…** is the way to change the picked ones.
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
