"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hitNote, wordsOf, type SearchHit } from "@/lib/search";
import { useHighlightInView } from "./Ask";
import { Marked, SearchPane } from "./SearchPane";
import styles from "./SearchPalette.module.css";

const LIST = "board-search-hits";

/**
 * Search, as a palette in the middle of the board.
 *
 * One input holds the focus the whole time: the rows are options and not
 * buttons, `aria-activedescendant` names the highlighted one, and a press on
 * anything but the input keeps the caret where it is. So there is nothing to
 * trap, and no second way the focus could be somewhere else.
 *
 * Every key is caught on the way down and stopped there, as the image viewer
 * does: the task panel, the picks and the board all listen on the window, and
 * Escape here closes this and nothing else. The board behind is inert, so a
 * pointer cannot reach it either; a press on the scrim only closes.
 *
 * When it closes by Escape or the scrim, the focus goes back to where it was.
 * When it closes by opening a task, the panel is what is on screen next.
 */
export function SearchPalette({
  query,
  onQuery,
  hits,
  total,
  looking,
  shown,
  onOpen,
  onClose,
}: {
  query: string;
  onQuery: (query: string) => void;
  hits: SearchHit[];
  total: number;
  looking: boolean;
  shown: ReadonlySet<string>;
  onOpen: (hit: SearchHit) => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState(0);
  const layer = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /* Whether closing should hand the focus back. Opening a task says no. */
  const giveBack = useRef(true);

  /* A hit can go: somebody else deletes the task, or a late archived answer
     arrives under a highlight that was near the bottom. */
  const highlighted = hits.length ? Math.min(at, hits.length - 1) : 0;
  const words = wordsOf(query);
  const asking = words.length > 0;
  const list = useHighlightInView(highlighted, asking);
  const wide = useWide();

  /*
   * The board behind goes inert while the palette is up, and the focus comes
   * back on the way out. The palette is a child of the body, so every other
   * child of the body is what is behind it; one that was already inert is
   * left as it was found.
   */
  useLayoutEffect(() => {
    const before = document.activeElement;
    const own = layer.current;
    const made: Element[] = [];
    for (const child of Array.from(document.body.children)) {
      if (child === own || child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      made.push(child);
    }
    input.current?.focus();
    /* Opened again, the last words are there, chosen, so typing replaces
       them and Enter still opens the first hit. */
    input.current?.select();
    const back = giveBack;
    return () => {
      for (const child of made) child.removeAttribute("inert");
      if (back.current && before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, []);

  const latest = useRef({ hits, highlighted, onOpen, onClose });
  latest.current = { hits, highlighted, onOpen, onClose };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      /* Mod+K is the opener's, which shuts the palette. */
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) return;
      event.stopPropagation();
      if (event.isComposing) return;
      const { hits, highlighted, onOpen, onClose } = latest.current;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        /* The input is the only stop there is. */
        event.preventDefault();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!hits.length) return;
        const way = event.key === "ArrowDown" ? 1 : -1;
        setAt((highlighted + way + hits.length) % hits.length);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const hit = hits[highlighted];
        if (!hit) return;
        giveBack.current = false;
        onOpen(hit);
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  function open(hit: SearchHit) {
    giveBack.current = false;
    onOpen(hit);
  }

  /* A press on the palette that is not on the input keeps the caret in it. */
  function keepCaret(event: React.MouseEvent) {
    if (event.target !== input.current) event.preventDefault();
  }

  const listed = asking && hits.length > 0;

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
        aria-label="Find a task"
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
            aria-label="Find a task by its key, its title or its words"
            data-testid="search-box"
            placeholder="Find a task"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              onQuery(e.target.value);
              setAt(0);
            }}
          />
          <span className={styles.cap} aria-hidden>
            esc
          </span>
        </div>

        {asking && (
          <div
            className={`${styles.body} ${wide && hits.length ? styles.bodyTwo : ""}`}
            data-testid="search-hits"
          >
            {hits.length === 0 ? (
              <span className={styles.note}>
                {looking ? "Looking through the archive…" : "No task by those words."}
              </span>
            ) : (
              <>
                <div className={styles.hits}>
                  {/* Outside the scroller, so it never scrolls away. */}
                  <div className={styles.group} id={`${LIST}-head`}>
                    Tasks
                    <span className={styles.groupCount} data-testid="search-found">
                      {total}
                    </span>
                  </div>
                  <div
                    className={styles.list}
                    role="listbox"
                    id={LIST}
                    aria-labelledby={`${LIST}-head`}
                    ref={list}
                  >
                    {hits.map((hit, i) => {
                      const note = hitNote(hit.task, shown.has(hit.task.id));
                      const lit = i === highlighted;
                      return (
                        <div
                          key={hit.task.id}
                          id={`${LIST}-${i}`}
                          role="option"
                          aria-selected={lit}
                          data-at={lit}
                          data-testid="search-hit"
                          className={`${styles.row} ${lit ? styles.rowAt : ""}`}
                          onMouseMove={() => {
                            if (!lit) setAt(i);
                          }}
                          onClick={() => open(hit)}
                        >
                          <span className={styles.line}>
                            <span className={styles.key}>{hit.task.key}</span>
                            <span className={styles.title}>
                              <Marked text={hit.task.title} words={words} />
                            </span>
                            {note && (
                              <span
                                className={styles.away}
                                title={
                                  hit.task.archivedAt
                                    ? "It is archived. Open it to put it back."
                                    : "A filter on this view hides it"
                                }
                              >
                                {note}
                              </span>
                            )}
                          </span>
                          {hit.snippet && (
                            <span className={styles.snippet}>
                              <Marked text={hit.snippet} words={words} />
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {/* Outside the scroller too, and read after the hits. */}
                  {total > hits.length && (
                    <span className={styles.note} data-testid="search-count" aria-live="polite">
                      {hits.length} of {total}
                    </span>
                  )}
                </div>
                {/* Drawn only where there is room for it beside the list. */}
                {wide && (
                  <SearchPane
                    hit={hits[highlighted]}
                    words={words}
                    onOpen={() => open(hits[highlighted])}
                  />
                )}
              </>
            )}
          </div>
        )}

        <div className={styles.foot} aria-hidden>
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
        </div>
      </div>
    </div>,
    document.body,
  );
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
