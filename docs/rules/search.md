# Search

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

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
