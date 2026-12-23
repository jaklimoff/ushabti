# Interface and style

These rules were moved out of [AGENTS.md](../../AGENTS.md) word for word.
AGENTS.md keeps the first sentence of each and the files it governs.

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
