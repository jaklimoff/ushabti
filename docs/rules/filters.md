# Filters

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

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
