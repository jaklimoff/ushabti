# Sort

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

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
