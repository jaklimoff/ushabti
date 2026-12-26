# Cards and rows

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

- **The card stays quiet.** One strip at the bottom: who, what, how long. The
  plan, the log and the buttons belong to the Agent tab of the panel, which
  exists only while a run does. A board with ten runs on it has to stay
  readable, which is why the step count and the log ticker never reached the
  card. The panel head carries the card's one line and nothing more, drawn by
  the same `RunRow`, as a button to that tab: the tab sits under the fields,
  and a task an agent is working on must not open on fields alone. While a
  run waits for an answer, the head line shows the whole question instead, in
  plain words and up to eight lines, and leads to the answer box: the
  Comments tab, the question in view and the focus in the comment box. The
  card itself keeps its two lines. Going to the question is one act in
  `TaskPanel`, and the waiting list, a link with `answer=1` and the head
  line all ask for it.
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
- **A card and a row hold no Suspense boundary.** What a card or a row draws
  is there in the same render: `OptionIcon` draws from a static import of
  `ICON_OF`, with no `lazy` and no fallback. While a page the server drew
  hydrates, each card and row registers with dnd-kit; a boundary inside one
  that is not hydrated yet makes React hydrate that boundary alone and start
  the render again, and each start repeats every registration. With one round
  each icon, a board of 500 tasks opened by its address took 517 commits and a
  list 1,014, and stayed frozen for seconds after it looked ready; without it,
  13 and 14. A part that may come late comes round a whole canvas or a panel,
  once, never round something a card or a row draws many times.
  `e2e/long-columns.spec.ts` counts the commits.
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
