"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { reverseNameOf } from "@/lib/related";
import { childrenHead } from "@/lib/links";
import { SEARCH_LIMIT, searchTasks } from "@/lib/search";
import type { TaskDetailDTO, TaskLinkDTO } from "@/lib/types";
import { IconButton } from "@/components/ui/Button";
import { useDismiss } from "@/components/ui/useDismiss";
import { AskBox, Rows, type Row } from "../Ask";
import { useBoard } from "../store";
import styles from "../panel.module.css";
import { Label } from "@/components/ui/Form";
import { type Counted, LinkIcon } from "./shared";
import { errorText } from "@/lib/error-text";

/* ------------------------------------------------------------------ */
/* What a task waits on                                                 */
/* ------------------------------------------------------------------ */

/**
 * The two ends of the chain, and the two ends of a part. `blockedBy` is what
 * this task waits on; `parent` is the one task it is part of.
 */
export type LinkWay = "blockedBy" | "blocks" | "parent" | "children";

const LINK_WORDS: Record<LinkWay, { head: string; add: string; ask: string; empty: string }> = {
  blockedBy: {
    head: "Blocked by",
    add: "Add a task this one waits on",
    ask: "Which task blocks this one?",
    empty: "No task by that name.",
  },
  blocks: {
    head: "Blocks",
    add: "Add a task that waits on this one",
    ask: "Which task waits on this one?",
    empty: "No task by that name.",
  },
  parent: {
    head: "Parent",
    add: "Make this task part of another",
    ask: "Which task is this one part of?",
    empty: "No task by that name.",
  },
  children: {
    head: "Children",
    add: "Add a part to this task",
    ask: "Which task is part of this one?",
    empty: "No task by that name.",
  },
};

/** The lists in the order the panel draws them. */
export const LINK_LISTS: LinkWay[] = ["blockedBy", "blocks", "parent", "children"];

/** Open rows a parts or blocks list shows before Show all. */
const LINK_CAP = 8;

/** The three ways in that the task menu offers too, in its words. */
const LINK_OFFER: { way: LinkWay; label: string }[] = [
  { way: "blockedBy", label: "Blocked by…" },
  { way: "parent", label: "Part of…" },
  { way: "children", label: "Add a part…" },
];

/** What the panel holds of a task's links: the chain and its parts. */
export type PanelLinks = {
  blockedBy: TaskLinkDTO[];
  blocks: TaskLinkDTO[];
  parent: TaskLinkDTO[];
  children: TaskLinkDTO[];
};

/**
 * The short lists: what this task waits on, what waits on it, the task it is
 * part of, and its parts. A pick under Parent replaces the parent there is.
 *
 * A link is not a property and not a row of the card view, so it is not in the
 * grid above. It sits between the properties and the description because that
 * is where "why is this not moving" belongs.
 *
 * A task with no links draws one quiet row, "Link a task", in the place of
 * the checklist's "Add item": without it nothing in the panel says a task can
 * wait on another. It is a row and not a heading over an empty list, and the
 * task menu keeps its three entries.
 *
 * The ✕ asks nothing. Unlinking costs one key to undo, and `ConfirmRow` is
 * for what cannot be undone.
 */
export function Links({
  taskId,
  links,
  pointedBy,
  unpoint,
  refresh,
  adding,
  setAdding,
  reload,
  counted,
  onError,
  onInfo,
  onOpenTask,
}: {
  taskId: string;
  links: PanelLinks | null;
  /** The tasks whose Tasks value names this one, by property. */
  pointedBy: TaskDetailDTO["pointedBy"];
  /** Takes this task off another task's value, from this side. */
  unpoint: (otherId: string, propertyId: string) => Promise<unknown>;
  refresh: () => Promise<void>;
  adding: LinkWay | null;
  setAdding: (way: LinkWay | null) => void;
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  onInfo: (message: string) => void;
  onOpenTask: (task: { id: string; key: string }) => void;
}) {
  const { data, linkBlocker, linkParent } = useBoard();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  /** The sentence a refused link came back with — a circle, or itself. */
  const [refused, setRefused] = useState<string | null>(null);
  /* How far a parts or blocks list is open: all of it, or its done rows. */
  const [folds, setFolds] = useState<Partial<Record<LinkWay, { all?: boolean; done?: boolean }>>>(
    {},
  );

  /* Every task in the project, archived ones too, exactly as the search box
     reads them: a task off the board can still be what this one waits on. */
  const searchable = useMemo(() => [...data.tasks, ...data.archived], [data]);

  /* Only the links of the kind being added are taken: a part of this task
     may also be what it waits on. */
  const taken = useMemo(() => {
    const ids = new Set<string>([taskId]);
    const kin: LinkWay[] =
      adding === "parent" || adding === "children"
        ? ["parent", "children"]
        : ["blockedBy", "blocks"];
    for (const way of kin) for (const row of links?.[way] ?? []) ids.add(row.id);
    return ids;
  }, [adding, links, taskId]);

  const rows: Row[] = useMemo(() => {
    if (!adding) return [];
    return searchTasks(searchable, query, data.project.doneWhen, SEARCH_LIMIT, taken).map(
      (hit) => ({
        id: hit.task.id,
        name: `${hit.task.key}  ${hit.task.title}`,
        color: "#6b7280",
        note: hit.task.archivedAt ? "archived" : undefined,
      }),
    );
  }, [adding, data.project.doneWhen, query, searchable, taken]);

  /* One route writes both lists of each kind: which end of it this task is
     on is the only difference between them. */
  const ends = (way: LinkWay, other: string) =>
    way === "blockedBy" || way === "parent"
      ? { to: taskId, from: other }
      : { to: other, from: taskId };
  const write = async (way: LinkWay, other: string, on: boolean) => {
    const { to, from } = ends(way, other);
    if (way !== "parent" && way !== "children") return linkBlocker(to, from, on);
    const left = await linkParent(to, on ? from : null);
    /* A part added here may have left another parent. Under Parent the row
       that changed says so; under Children nothing on screen would. */
    if (left && way === "children") {
      const key = searchable.find((t) => t.id === other)?.key ?? "That task";
      onInfo(`${key} left ${left} and is now part of this task.`);
    }
  };

  /* Both go through the store, which counts the write before it sends it: a
     read of the board that was already out would otherwise land on top of it
     and take the chain glyph off again. The card comes off the board and the
     lists off this read, so both are asked for. */
  async function add(way: LinkWay, other: string) {
    try {
      await counted(() => write(way, other, true));
      setQuery("");
      setRefused(null);
      setAdding(null);
      await reload();
    } catch (err) {
      /* A circle is answered in the row somebody is looking at, never in a
         toast: the sentence says what to do instead. */
      setRefused(errorText(err, "That link did not save."));
    }
  }

  async function remove(way: LinkWay, other: string) {
    try {
      await counted(() => write(way, other, false));
      await reload();
    } catch (err) {
      onError(errorText(err, "That link did not go."));
    }
  }

  /* The other task holds the value, so its list is written there, and the
     board is read again for its card. The ✕ asks nothing, as above. */
  async function unlinkPointer(propertyId: string, other: string) {
    try {
      await unpoint(other, propertyId);
      await Promise.all([reload(), refresh()]);
    } catch (err) {
      onError(errorText(err, "That link did not go."));
    }
  }

  /* The other side of each Tasks property, under its reverse name. It is
     read and never added to here: a pick belongs to the task that holds
     the value, whose field has the search. */
  const pointers = pointedBy.flatMap(({ propertyId, tasks }) => {
    const property = data.properties.find((p) => p.id === propertyId);
    if (!property || tasks.length === 0) return [];
    const head = reverseNameOf(property);
    return [
      <div
        key={propertyId}
        className={styles.block}
        data-testid="links-pointed"
        aria-label={head}
        role="group"
      >
        <div className={styles.blockHead}>
          <Label>{head}</Label>
        </div>
        {tasks.map((row) => (
          <div key={row.id} className={styles.linkRow} data-testid="link-row">
            <button
              className={styles.linkOpen}
              aria-label={`Open ${row.key} ${row.title}`}
              onClick={() => onOpenTask({ id: row.id, key: row.key })}
            >
              <span className={`${styles.linkKey} mono`}>{row.key}</span>
              <span className={styles.linkTitle}>{row.title}</span>
              {row.archived && <span className={styles.linkNote}>archived</span>}
            </button>
            <IconButton
              danger
              className={styles.linkRemove}
              label={`Unlink ${row.key}`}
              title={`Take this task off ${property.name} of ${row.key}`}
              onClick={() => void unlinkPointer(propertyId, row.id)}
            >
              ✕
            </IconButton>
          </div>
        ))}
      </div>,
    ];
  });

  /* One row of a list. An over task still has a panel, so it opens too, and
     a blocker that is over is struck through: it blocks nothing any more. */
  const renderRow = (way: LinkWay, row: TaskLinkDTO) => (
    <div key={row.id} className={styles.linkRow} data-testid="link-row">
      <button
        className={styles.linkOpen}
        aria-label={`Open ${row.key} ${row.title}`}
        onClick={() => onOpenTask({ id: row.id, key: row.key })}
      >
        <span className={`${styles.linkKey} mono`}>{row.key}</span>
        <span className={`${styles.linkTitle} ${row.over ? styles.linkOver : ""}`}>
          {row.title}
        </span>
      </button>
      <IconButton
        danger
        className={styles.linkRemove}
        label={`Unlink ${row.key}`}
        title="Unlink"
        onClick={() => void remove(way, row.id)}
      >
        ✕
      </IconButton>
    </div>
  );

  const anything = LINK_LISTS.some((way) => (links?.[way] ?? []).length > 0);
  if (!anything && !adding) {
    if (pointers.length === 0) return <LinkOffer onPick={setAdding} />;
    return (
      <div className={styles.block} data-testid="task-links">
        {pointers}
        <LinkOffer onPick={setAdding} />
      </div>
    );
  }

  return (
    <div className={styles.block} data-testid="task-links">
      {LINK_LISTS.map((way) => {
        const list = links?.[way] ?? [];
        if (list.length === 0 && adding !== way) return null;
        const words = LINK_WORDS[way];
        const listId = `task-links-${way}`;

        /* Parts and blocks list the open rows first, eight at a time, and
           fold the done ones behind a count. The other lists draw all. */
        const capped = way === "children" || way === "blocks";
        const fold = folds[way] ?? {};
        const openRows = capped ? list.filter((r) => !r.over) : list;
        const doneRows = capped ? list.filter((r) => r.over) : [];
        const shownOpen = fold.all || !capped ? openRows : openRows.slice(0, LINK_CAP);
        const shownDone = fold.done ? (fold.all ? doneRows : doneRows.slice(0, LINK_CAP)) : [];
        const more =
          capped &&
          !fold.all &&
          (openRows.length > LINK_CAP || (!!fold.done && doneRows.length > LINK_CAP));

        return (
          <div key={way} className={styles.block} data-testid={`links-${way}`}>
            <div className={styles.blockHead}>
              <Label>{way === "children" ? childrenHead(list) : words.head}</Label>
              <span className={styles.spacer} />
              <IconButton
                className={styles.linkAdd}
                label={words.add}
                onClick={() => {
                  setQuery("");
                  setRefused(null);
                  setAdding(adding === way ? null : way);
                }}
              >
                +
              </IconButton>
            </div>

            {shownOpen.map((row) => renderRow(way, row))}
            {more && (
              <button
                type="button"
                className={styles.linkFold}
                onClick={() => setFolds({ ...folds, [way]: { ...fold, all: true } })}
              >
                Show all
              </button>
            )}
            {doneRows.length > 0 && (
              <button
                type="button"
                className={styles.linkFold}
                aria-expanded={!!fold.done}
                onClick={() => setFolds({ ...folds, [way]: { ...fold, done: !fold.done } })}
              >
                {doneRows.length} done
              </button>
            )}
            {shownDone.map((row) => renderRow(way, row))}

            {adding === way && (
              <>
                <AskBox
                  query={query}
                  onQuery={(value) => {
                    setQuery(value);
                    /* Looking for another task is the answer to the line. */
                    setRefused(null);
                  }}
                  rows={rows}
                  at={at}
                  setAt={setAt}
                  onPick={(row) => void add(way, row.id)}
                  listId={listId}
                  label={words.ask}
                  placeholder={words.ask}
                  testId={`link-search-${way}`}
                />
                {refused && (
                  <span className={styles.linkRefused} role="status" data-testid="link-refused">
                    {refused}
                  </span>
                )}
                {/* An empty box has asked nothing, so it is told nothing. */}
                {query.trim() && (
                  <Rows
                    rows={rows}
                    at={at}
                    listId={listId}
                    empty={words.empty}
                    onPick={(row) => void add(way, row.id)}
                  />
                )}
              </>
            )}
          </div>
        );
      })}
      {pointers}
    </div>
  );
}

/**
 * The row a task with no links ends its writing with. A press shows the three
 * ways a link can go, and a pick opens the same search the task menu opens.
 * Escape, or a press anywhere else, folds it back.
 */
function LinkOffer({ onPick }: { onPick: (way: LinkWay) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(() => setOpen(false), open);
  const first = useRef<HTMLButtonElement>(null);
  const offer = useRef<HTMLButtonElement>(null);
  /* Escape gives the focus back to the row it came from; a press elsewhere
     leaves it where it landed. */
  const back = useRef(false);

  useEffect(() => {
    if (open) first.current?.focus();
    else if (back.current) {
      back.current = false;
      offer.current?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <div className={styles.linkOffer} data-testid="link-offer">
        <button ref={offer} className={styles.addItem} onClick={() => setOpen(true)}>
          <LinkIcon />
          Link a task
        </button>
      </div>
    );
  }

  return (
    <div
      className={styles.linkOffer}
      data-testid="link-offer"
      ref={ref}
      role="group"
      aria-label="Link a task"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          back.current = true;
          setOpen(false);
        }
      }}
    >
      <LinkIcon />
      {LINK_OFFER.map(({ way, label }, i) => (
        <button
          key={way}
          ref={i === 0 ? first : undefined}
          className={styles.linkChoice}
          onClick={() => {
            setOpen(false);
            onPick(way);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
