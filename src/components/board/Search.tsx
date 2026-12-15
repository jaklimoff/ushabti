"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { createPortal, flushSync } from "react-dom";
import { api } from "@/lib/client";
import { jumpSections, loadRecent, recentHits, type Jump, type Opened } from "@/lib/jumps";
import { modKeyFor } from "@/lib/mod-key";
import {
  joinArchived,
  searchCounted,
  type ArchivedFound,
  type Searchable,
  type SearchResult,
  wordsOf,
} from "@/lib/search";
import { useSidebar } from "@/components/ui/SidebarProvider";
import { useModKey } from "@/components/ui/useModKey";
import { NEW_TASK, useShortcut } from "./keys";
import { SearchPalette } from "./lazy-parts";
import type { Early } from "./SearchPalette";
import { useBoard } from "./store";
import { warmSearchPalette } from "./warm";
import styles from "./board.module.css";
import shell from "./SearchPalette.module.css";
/* The palette's pane drew Markdown, and so it carried the task panel's
   sheet into the first load. The panel is server-drawn for a link to a
   task, and without its sheet on the page it sometimes stayed hidden while
   the sheet came. So the sheet stays, and the pane's code goes. */
import "./panel.module.css";

/**
 * The button in the top bar, the palette it opens, and what it finds.
 *
 * It searches the project and not the view: a search opens one task and
 * changes nothing else, so hiding a hit because a filter is on would only
 * leave a person searching for a task they can see the key of. A hit the view
 * is not drawing says so on its own row instead — and so does an archived
 * task, which no view draws at all and which search is the way back to.
 *
 * The button sits above the view strip because what it finds does not belong
 * to a view. The filter, which does, sits inside the strip. The palette is
 * drawn from here, inside the board's store, so it can read the board.
 *
 * The words live here and not in the palette, so the palette opened again
 * holds the last words and their hits.
 */
const NOTHING: SearchResult = { hits: [], total: 0 };

export function Search({ onOpenTask }: { onOpenTask: (task: Searchable) => void }) {
  const { data, view, visibleTasks, picked, clearPicks, setViewId } = useBoard();
  const sidebar = useSidebar();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const modKey = useModKey();

  /* The box draws each key at once and the hits follow when React has a
     moment, so a long board never holds a key back. Everything worked out
     from the words reads this one, so the hits, their marks and the
     server's half always answer the same words. */
  const sought = useDeferredValue(query);

  /* The archived tasks join the live ones here and nowhere else on the board.
     A search is what makes an archived task reachable again. A closed
     palette searches nothing, so a board read while the words are kept
     costs no search; opened again, the same words answer from the cache. */
  const local = useMemo(
    () =>
      open
        ? searchCounted([...data.tasks, ...data.archived], sought, data.project.doneWhen)
        : NOTHING,
    [open, data.archived, data.tasks, data.project.doneWhen, sought],
  );

  /*
   * The board carries an archived task without its description, so the words
   * in those are asked of the server. The answer is held beside the words it
   * answers: an answer to words the box no longer holds matches nothing and
   * is never drawn. A closed palette asks nothing, and opened again on the
   * same words it draws the answer it already has.
   */
  const asked = sought.trim().toLowerCase();
  const askArchive = open && asked !== "" && data.archived.length > 0;
  const [found, setFound] = useState<{ asked: string; result: ArchivedFound } | null>(null);
  useEffect(() => {
    if (!askArchive || found?.asked === asked) return;
    let gone = false;
    /* A short wait, so a word typed fast asks once rather than per key. */
    const wait = setTimeout(() => {
      api
        .get<ArchivedFound>(
          `/api/projects/${data.project.id}/search?q=${encodeURIComponent(asked)}`,
        )
        .catch(() => null)
        .then((result) => {
          /* A failed ask finds nothing more; the browser's half still stands. */
          const sure = Array.isArray(result?.hits) ? result : { hits: [], total: 0 };
          if (!gone) setFound({ asked, result: sure });
        });
    }, 150);
    return () => {
      gone = true;
      clearTimeout(wait);
    };
  }, [askArchive, asked, data.project.id, found?.asked]);
  const answered = askArchive ? (found?.asked === asked ? found.result : null) : null;
  const looking = askArchive && found?.asked !== asked;

  /* A task put back or deleted since the server answered is no longer an
     archived hit. */
  const { hits, total } = useMemo(() => {
    if (!answered) return local;
    const still = new Set(data.archived.map((t) => t.id));
    const kept = answered.hits.filter((hit) => still.has(hit.task.id));
    return joinArchived(local, {
      hits: kept,
      total: answered.total - (answered.hits.length - kept.length),
    });
  }, [answered, data.archived, local]);
  /* Which hits the view is drawing. A search reaches past the filter, so it
     owes the person a word about the ones the board behind it is not showing. */
  const shown = useMemo(() => new Set(visibleTasks.map((t) => t.id)), [visibleTasks]);

  /*
   * What this browser opened lately in this project. It is read by the press
   * that opens the palette, so it is never part of the first paint, it is as
   * fresh as the last task opened, and a storage that throws leaves it empty.
   */
  const [recentIds, setRecentIds] = useState<Opened[]>([]);
  const projectId = useRef(data.project.id);
  projectId.current = data.project.id;
  /* Read by the palette as it mounts, whether it came at once or after the
     stand-in held the box for it. */
  const early = useRef<Early>({ from: null, caret: null, enter: false });
  const show = useCallback(() => {
    early.current = { from: document.activeElement, caret: null, enter: false };
    setRecentIds(loadRecent(projectId.current));
    setOpen(true);
  }, []);

  /*
   * `/` is the way in from anywhere on the board, and it wins over a pick.
   *
   * A search hides nothing, writes nothing and ends by opening one task,
   * while a pick is a handful of cards held for a moment — so one press drops
   * the picks and the palette is there. Below 900 px the pick bar also takes
   * the button off the top bar, and the drop gives it back.
   */
  useShortcut("/", () => {
    if (picked.length) flushSync(() => clearPicks());
    show();
  });

  /*
   * Mod+K is the other way in, and the one that works from inside a field:
   * it is no character, so it takes nothing from what somebody types. It
   * shuts the palette as well, because the same press twice reads as "never
   * mind". It leaves the picks, as everything about the palette does but `/`.
   *
   * Caught on the way down, before the task panel and a box's own keys. A
   * dialog of somebody else's is left alone: its keys are its own.
   */
  const shut = useRef(open);
  shut.current = open;
  useEffect(() => {
    const mac = modKeyFor(navigator.platform) === "⌘";
    function onKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return;
      if (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
      if (!shut.current && document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (shut.current) setOpen(false);
      else show();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [show]);

  const close = useCallback(() => setOpen(false), []);
  const noteEarly = useCallback((change: Partial<Early>) => {
    early.current = { ...early.current, ...change };
  }, []);

  /*
   * Everything the palette offers besides a task, from what the board and
   * the sidebar already hold. The pages are the ones the top bar and the
   * sidebar offer this person, so a page with no link has no row either.
   */
  const inSidebar = sidebar !== null;
  const inbox = sidebar?.inbox.count ?? 0;
  const others = sidebar?.projects;
  const sections = useMemo(() => {
    const projectId = data.project.id;
    const pages: Extract<Jump, { kind: "page" }>[] = [];
    if (inSidebar)
      pages.push({
        kind: "page",
        page: "inbox",
        name: "Inbox",
        href: "/inbox",
        fresh: inbox > 0 ? inbox : null,
      });
    pages.push({
      kind: "page",
      page: "archived",
      name: "Archived",
      href: `/p/${projectId}/archived`,
      fresh: null,
    });
    if (data.project.releaseBy)
      pages.push({
        kind: "page",
        page: "changelog",
        name: "Changelog",
        href: `/p/${projectId}/changelog`,
        fresh: null,
      });
    pages.push({
      kind: "page",
      page: "settings",
      name: "Settings",
      href: `/p/${projectId}/settings/properties${view ? `?from=${encodeURIComponent(view.id)}` : ""}`,
      fresh: null,
    });
    const projects = (others ?? [])
      .filter((p) => p.id !== projectId)
      .map((p) => ({
        kind: "project" as const,
        id: p.id,
        name: p.name,
        key: p.key,
        href: `/p/${p.id}`,
      }));
    /* A roadmap's `n` makes nothing, so it offers no New task. */
    const actions =
      view && view.kind !== "roadmap"
        ? [{ kind: "action" as const, action: "new" as const, name: "New task" }]
        : [];
    return jumpSections({
      words: wordsOf(sought),
      recent: recentHits(recentIds, [...data.tasks, ...data.archived]),
      hits,
      total,
      views: data.views,
      pages,
      projects,
      actions,
    });
  }, [
    data.project.id,
    data.project.releaseBy,
    data.tasks,
    data.archived,
    data.views,
    inSidebar,
    inbox,
    others,
    view,
    sought,
    recentIds,
    hits,
    total,
  ]);

  const pick = useCallback(
    (jump: Jump) => {
      /* The palette goes first, so the board is no longer inert when the
         panel, the view or the composer opens on it. The words stay: coming
         back to the same list is how somebody works through three hits. */
      flushSync(() => setOpen(false));
      if (jump.kind === "task") onOpenTask(jump.hit.task);
      else if (jump.kind === "view") setViewId(jump.view.id);
      else if (jump.kind === "page" || jump.kind === "project") router.push(jump.href);
      else window.dispatchEvent(new Event(NEW_TASK));
    },
    [onOpenTask, setViewId, router],
  );

  return (
    <div className={styles.searchAnchor}>
      <button
        type="button"
        className={styles.searchButton}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Find a task by its key, its title or its words"
        title={modKey ? `Find a task (/ or ${modKey}K)` : "Find a task (/)"}
        data-testid="search-button"
        onClick={show}
        onPointerEnter={warmSearchPalette}
        onFocus={warmSearchPalette}
      >
        <span className={styles.searchWord}>Find a task</span>
        {/* The key that opens the palette, on the button. */}
        <span className={styles.searchSlash} aria-hidden>
          /
        </span>
      </button>

      {open && (
        <SearchPalette
          query={query}
          sought={sought}
          onQuery={setQuery}
          sections={sections}
          openView={view?.id ?? null}
          looking={looking}
          shown={shown}
          onPick={pick}
          onClose={close}
          early={early}
          waiting={<Waiting query={query} onQuery={setQuery} onEarly={noteEarly} onClose={close} />}
        />
      )}
    </div>
  );
}

/**
 * The palette's box, before the palette's chunk has come. A press of `/`
 * opens it at once, so the focus is in a box on the first press and what is
 * typed goes into the words. Escape closes it, as it closes the palette, and
 * an Enter waits for the first hits. It draws no hits: those are the
 * palette's, and it replaces this the moment it comes.
 */
function Waiting({
  query,
  onQuery,
  onEarly,
  onClose,
}: {
  query: string;
  onQuery: (query: string) => void;
  /** Carries what happened here across to the palette. */
  onEarly: (change: Partial<Early>) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  /* Keys are caught on the way down and stopped there, as the palette does,
     so the board behind hears none of them. Mod+K is the opener's. */
  const latest = useRef({ onEarly, onClose });
  latest.current = { onEarly, onClose };
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) return;
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        latest.current.onClose();
      } else if (event.key === "Enter") {
        event.preventDefault();
        latest.current.onEarly({ enter: true });
      } else if (event.key === "Tab") event.preventDefault();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return createPortal(
    <div className={shell.layer} data-drawer-panel data-testid="search-waiting">
      <div
        className={shell.scrim}
        aria-hidden
        onMouseDown={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div className={shell.dialog} role="dialog" aria-modal="true" aria-label="Search or jump to">
        <div className={shell.ask}>
          <input
            ref={input}
            className={shell.input}
            aria-label="Find a task by its key, its title or its words, or jump to a view or a page"
            data-testid="search-box"
            placeholder="Search or jump to…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              onQuery(e.target.value);
              onEarly({ enter: false, caret: caretOf(e.target) });
            }}
            onSelect={(e) => onEarly({ caret: caretOf(e.currentTarget) })}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function caretOf(box: HTMLInputElement): [number, number] {
  return [box.selectionStart ?? 0, box.selectionEnd ?? 0];
}
