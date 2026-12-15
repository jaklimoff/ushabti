"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cardAccent } from "@/lib/card-view";
import { waitedFor } from "@/lib/inbox";
import { jumpId, type Jump, type JumpSection } from "@/lib/jumps";
import { hitNote, wordsOf } from "@/lib/search";
import { PlusIcon } from "./icons";
import { JumpPane, Marked, PageIcon, SearchPane } from "./SearchPane";
import { useBoard } from "./store";
import { ViewMark } from "./ViewStrip";
import styles from "./SearchPalette.module.css";

const LIST = "board-search-hits";

/**
 * What the opener saw before the palette's chunk came. `Search` draws a
 * stand-in box in that moment, so a key pressed then is not lost: the words
 * go to the query, and this carries the rest across.
 */
export type Early = {
  /** Where the focus was when the palette was asked for. */
  from: Element | null;
  /** The caret of the stand-in's box, once somebody typed in it. */
  caret: [number, number] | null;
  /** An Enter pressed in the stand-in, owed to the first hits. */
  enter: boolean;
};

/**
 * Search, as a palette in the middle of the board, and the way to jump to a
 * view, a page, another project or New task.
 *
 * One input holds the focus the whole time: the rows are options and not
 * buttons, `aria-activedescendant` names the highlighted one, and a press on
 * anything but the input keeps the caret where it is. So there is nothing to
 * trap, and no second way the focus could be somewhere else. The arrows walk
 * every row across the headings, as one ring.
 *
 * Every key is caught on the way down and stopped there, as the image viewer
 * does: the task panel, the picks and the board all listen on the window, and
 * Escape here closes this and nothing else. The board behind is inert, so a
 * pointer cannot reach it either; a press on the scrim only closes.
 *
 * When it closes by Escape, the scrim or a view, the focus goes back to where
 * it was. When it closes by opening a task, a page or the composer, what is
 * on screen next takes it.
 */
export function SearchPalette({
  query,
  sought,
  onQuery,
  sections,
  openView,
  looking,
  shown,
  onPick,
  onClose,
  early,
}: {
  query: string;
  /** The words `sections` answer. They trail `query` by a render while the
      hits catch up with what was typed. */
  sought: string;
  onQuery: (query: string) => void;
  sections: JumpSection[];
  /** The view the board is drawing, whose mark is in its colour. */
  openView: string | null;
  looking: boolean;
  shown: ReadonlySet<string>;
  onPick: (jump: Jump) => void;
  onClose: () => void;
  /** What happened before this chunk came: see `Early`. A ref, because the
      stand-in writes it after the render that drew this, and it is read
      once, as the palette mounts. */
  early?: { readonly current: Early };
}) {
  /* Read in the render that mounts the palette, which is after every key
     the stand-in took. */
  const [said] = useState(() => early?.current);
  const [at, setAt] = useState(0);
  const layer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /* Whether closing should hand the focus back. Opening a task says no. */
  const giveBack = useRef(true);

  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections]);
  /* A row can go: somebody else deletes the task, or a late archived answer
     arrives under a highlight that was near the bottom. */
  const highlighted = rows.length ? Math.min(at, rows.length - 1) : 0;
  /* The marks read the words the rows were found by, so a row never lights
     up words it was not found for. */
  const words = wordsOf(sought);
  const fresh = sought === query;
  const asking = words.length > 0;
  const list = useRowInView(highlighted, rows.length);
  const wide = useWide();
  /* The palette mounts on each opening, so "opened 5m ago" is read once,
     as it opens, and does not tick while somebody looks. */
  const [now] = useState(() => Date.now());

  /* A task row wears its card's colour, by the card's own rule. An archived
     task carries no values, so it wears none. */
  const { data, cardItems } = useBoard();
  const accentOf = (taskId: string) => {
    const live = data.tasks.find((t) => t.id === taskId);
    return live ? cardAccent(cardItems, live, data.members, data.former) : null;
  };

  /*
   * The board behind goes inert while the palette is up, and the focus comes
   * back on the way out. The palette is a child of the body, so every other
   * child of the body is what is behind it; one that was already inert is
   * left as it was found.
   */
  useLayoutEffect(() => {
    /* The stand-in held the focus until now, so where it was before is
       what the opener saw. */
    const before = said ? said.from : document.activeElement;
    const own = layer.current;
    const made: Element[] = [];
    for (const child of Array.from(document.body.children)) {
      if (child === own || child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      made.push(child);
    }
    input.current?.focus();
    /* Opened again, the last words are there, chosen, so typing replaces
       them and Enter still opens the first hit. Words typed into the
       stand-in keep their caret, so the next key lands after them. */
    if (said?.caret) input.current?.setSelectionRange(...said.caret);
    else input.current?.select();
    const back = giveBack;
    return () => {
      for (const child of made) child.removeAttribute("inert");
      if (back.current && before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, as it opens
  }, []);

  function pick(jump: Jump | undefined) {
    if (!jump) return;
    /* A view leaves the person on the board they were on, so the focus goes
       back; everything else puts something new on screen to take it. */
    giveBack.current = jump.kind === "view";
    onPick(jump);
  }

  const latest = useRef({ rows, highlighted, pick, onClose, fresh });
  latest.current = { rows, highlighted, pick, onClose, fresh };

  /* An Enter pressed before the hits caught up with the box waits for them,
     so it opens a hit for the words the box holds and never for older ones.
     A key typed after it drops it, because those words were not asked. */
  const heldEnter = useRef(said?.enter ?? false);
  useEffect(() => {
    if (!heldEnter.current || !fresh) return;
    heldEnter.current = false;
    /* Out of the effect, so the palette's flushSync can close it: on the
       palette's first render, React is still committing it here. */
    const row = rows[highlighted];
    queueMicrotask(() => latest.current.pick(row));
  }, [fresh, rows, highlighted]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      /* Mod+K is the opener's, which shuts the palette. */
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) return;
      event.stopPropagation();
      if (event.isComposing) return;
      const { rows, highlighted, pick, onClose, fresh } = latest.current;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        /* The input is the only stop there is. */
        event.preventDefault();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!rows.length) return;
        const way = event.key === "ArrowDown" ? 1 : -1;
        setAt((highlighted + way + rows.length) % rows.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (fresh) pick(rows[highlighted]);
        else heldEnter.current = true;
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  /* A press on the palette that is not on the input keeps the caret in it. */
  function keepCaret(event: React.MouseEvent) {
    if (event.target !== input.current) event.preventDefault();
  }

  const listed = rows.length > 0;
  const current = rows[highlighted];
  /* The tasks found can be more than the list draws, and the line says so. */
  const tasks = sections.find((section) => section.id === "tasks");
  const cut = tasks && tasks.count !== null && tasks.count > tasks.rows.length ? tasks : null;

  /* Where each section's rows start in the one ring the arrows walk. */
  const starts = sections.map((_, n) =>
    sections.slice(0, n).reduce((sum, section) => sum + section.rows.length, 0),
  );

  return createPortal(
    /* The board's press outside a drawer closes it; this is not outside, so
       a click on the scrim leaves the task panel open. */
    <div ref={layer} className={styles.layer} data-drawer-panel data-testid="search-palette">
      <div
        className={styles.scrim}
        aria-hidden
        data-testid="search-scrim"
        onMouseDown={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Search or jump to"
        onMouseDown={keepCaret}
      >
        <div className={styles.ask}>
          <svg
            className={styles.askIcon}
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden
          >
            <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="m10.5 10.5 3 3"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <input
            ref={input}
            className={styles.input}
            role="combobox"
            aria-expanded={listed}
            aria-autocomplete="list"
            // The list exists only while there is something in it, so the
            // input points at it only then.
            aria-controls={listed ? LIST : undefined}
            aria-activedescendant={listed ? `${LIST}-${highlighted}` : undefined}
            aria-label="Find a task by its key, its title or its words, or jump to a view or a page"
            data-testid="search-box"
            placeholder="Search or jump to…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              heldEnter.current = false;
              onQuery(e.target.value);
              setAt(0);
            }}
          />
          <span className={styles.cap} aria-hidden>
            esc
          </span>
        </div>

        {(asking || listed) && (
          <div
            className={`${styles.body} ${wide && listed ? styles.bodyTwo : ""}`}
            data-testid="search-hits"
          >
            {!listed ? (
              <span className={styles.note}>
                {looking ? "Looking through the archive…" : "No task by those words."}
              </span>
            ) : (
              <>
                <div className={styles.hits}>
                  <div
                    className={styles.list}
                    role="listbox"
                    id={LIST}
                    aria-label="Search or jump to"
                    ref={list}
                  >
                    {sections.map((section, n) => (
                      <div
                        key={section.id}
                        role="group"
                        className={styles.section}
                        aria-labelledby={`${LIST}-${section.id}`}
                        data-testid={`search-section-${section.id}`}
                      >
                        <div className={styles.group} id={`${LIST}-${section.id}`}>
                          {section.title}
                          {section.count !== null && (
                            <span
                              className={styles.groupCount}
                              data-testid={section.id === "tasks" ? "search-found" : undefined}
                            >
                              {section.count}
                            </span>
                          )}
                        </div>
                        {section.rows.map((jump, r) => {
                          const i = starts[n] + r;
                          const lit = i === highlighted;
                          return (
                            <Row
                              key={jumpId(jump)}
                              id={`${LIST}-${i}`}
                              jump={jump}
                              openView={openView}
                              lit={lit}
                              words={words}
                              shown={shown}
                              accent={jump.kind === "task" ? accentOf(jump.hit.task.id) : null}
                              now={now}
                              onHover={() => {
                                if (!lit) setAt(i);
                              }}
                              onPick={() => pick(jump)}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                  {/* Outside the scroller, so it never scrolls away. */}
                  {cut && (
                    <span className={styles.note} data-testid="search-count" aria-live="polite">
                      {cut.rows.length} of {cut.count}
                    </span>
                  )}
                </div>
                {/* Drawn only where there is room for it beside the list. */}
                {wide &&
                  (current?.kind === "task" ? (
                    <SearchPane hit={current.hit} words={words} onOpen={() => pick(current)} />
                  ) : current ? (
                    <JumpPane jump={current} openView={openView} onOpen={() => pick(current)} />
                  ) : null)}
              </>
            )}
          </div>
        )}

        <div className={styles.foot} aria-hidden data-testid="search-foot">
          <span className={styles.hint}>
            <span className={styles.cap}>↑</span>
            <span className={styles.cap}>↓</span>
            move
          </span>
          <span className={styles.hint}>
            <span className={styles.cap}>↵</span>
            open
          </span>
          <span className={styles.hint}>
            <span className={styles.cap}>esc</span>
            close
          </span>
          {!asking && <span className={styles.footSays}>Type to search this project</span>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * One row. Every row has one rhythm: a 16 px lead for its mark, then its key
 * or its name, and on the right at most one quiet word. A task hit keeps its
 * snippet on a second line, under the title.
 */
function Row({
  id,
  jump,
  openView,
  lit,
  words,
  shown,
  accent,
  now,
  onHover,
  onPick,
}: {
  id: string;
  jump: Jump;
  openView: string | null;
  lit: boolean;
  words: readonly string[];
  shown: ReadonlySet<string>;
  /** The colour the task's card wears, or null for an empty lead. */
  accent: string | null;
  now: number;
  onHover: () => void;
  onPick: () => void;
}) {
  const own = {
    id,
    role: "option",
    "aria-selected": lit,
    "data-at": lit,
    onMouseMove: onHover,
    onClick: onPick,
  } as const;
  const className = `${styles.row} ${lit ? styles.rowAt : ""}`;

  if (jump.kind === "task") {
    const { task, snippet } = jump.hit;
    const note = hitNote(task, shown.has(task.id));
    return (
      <div {...own} data-testid="search-hit" className={className}>
        <span className={styles.line}>
          <span className={styles.lead} aria-hidden data-testid="search-lead">
            {accent && (
              <span
                className={styles.square}
                style={{ background: accent }}
                data-testid="search-hit-accent"
              />
            )}
          </span>
          <span className={styles.key}>{task.key}</span>
          <span className={styles.title}>
            <Marked text={task.title} words={words} />
          </span>
          {note && (
            <span
              className={styles.end}
              title={
                task.archivedAt
                  ? "It is archived. Open it to put it back."
                  : "A filter on this view hides it"
              }
            >
              {note}
            </span>
          )}
          {jump.openedAt && (
            <time
              className={`${styles.end} ${styles.time}`}
              dateTime={jump.openedAt}
              title="When you opened it here"
              data-testid="search-opened"
            >
              {waitedFor(jump.openedAt, now)}
            </time>
          )}
        </span>
        {snippet && (
          <span className={styles.snippet}>
            <Marked text={snippet} words={words} />
          </span>
        )}
      </div>
    );
  }

  const name = jump.kind === "view" ? jump.view.name : jump.name;
  return (
    <div {...own} data-testid="search-jump" data-jump={jumpId(jump)} className={className}>
      <span className={styles.line}>
        <span className={styles.lead} aria-hidden data-testid="search-lead">
          {jump.kind === "view" ? (
            <ViewMark view={jump.view} active={jump.view.id === openView} />
          ) : jump.kind === "project" ? (
            <span className={styles.dot} />
          ) : jump.kind === "action" ? (
            <PlusIcon size={13} />
          ) : (
            <PageIcon page={jump.page} />
          )}
        </span>
        {jump.kind === "project" && <span className={styles.key}>{jump.key}</span>}
        <span className={styles.title}>
          <Marked text={name} words={words} />
        </span>
        {jump.kind === "view" ? (
          jump.view.isDefault && (
            <span className={styles.tag} title="The view the board opens on">
              main
            </span>
          )
        ) : jump.kind === "page" ? (
          jump.fresh !== null && (
            <span className={styles.badge} title={`${jump.fresh} new`} data-testid="search-badge">
              {jump.fresh}
            </span>
          )
        ) : jump.kind === "project" ? (
          <span className={styles.end}>Project</span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * Keeps the highlighted row in sight. A row that opens its section brings the
 * heading with it, and the first row scrolls the list back to the top, so a
 * wrap shows the first heading again.
 */
function useRowInView(at: number, count: number) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[data-at="true"]');
    if (!box || !row) return;
    if (at === 0) {
      box.scrollTop = 0;
      return;
    }
    const group = row.parentElement;
    const first = group?.querySelector('[role="option"]') === row;
    const from = first && group ? group : row;
    const edge = box.getBoundingClientRect();
    const top = from.getBoundingClientRect().top;
    const bottom = row.getBoundingClientRect().bottom;
    if (top < edge.top) box.scrollTop -= edge.top - top;
    else if (bottom > edge.bottom) box.scrollTop += bottom - edge.bottom;
  }, [at, count]);
  return list;
}

/** Above this width the task under the cursor stands beside the hits. */
const WIDE = "(min-width: 901px)";

/**
 * Whether the screen is wide enough for the pane. The pane is not drawn at
 * all below it, rather than hidden, so a narrow screen builds no values.
 */
function useWide(): boolean {
  const [wide, setWide] = useState(
    () => typeof window !== "undefined" && window.matchMedia?.(WIDE).matches === true,
  );
  useEffect(() => {
    const query = window.matchMedia?.(WIDE);
    if (!query) return;
    const follow = () => setWide(query.matches);
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  return wide;
}
