"use client";

import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { longAgo, shortDay } from "@/lib/board";
import { buildPane, cardAccent, type CardChip, type PaneValue } from "@/lib/card-view";
import { personName, personOf } from "@/lib/people";
import { markWords, type SearchHit } from "@/lib/search";
import type { TaskDTO } from "@/lib/types";
import { Meter } from "@/components/ui/Layout";
import { Chip } from "./Chip";
import { useBoard } from "./store";
import styles from "./SearchPalette.module.css";

/**
 * The task under the palette's cursor, beside the hits, so a person sees it
 * is the right one before opening it.
 *
 * It reads only what the board already holds, so moving through the hits asks
 * the server nothing. It names no property: its values are `buildPane`'s,
 * every property that holds one in the order of Settings, drawn as a list row
 * draws them. A press anywhere on it opens the task, as Enter does; nothing
 * inside takes the focus or a press of its own, so the input keeps the caret.
 */
export function SearchPane({
  hit,
  words,
  onOpen,
}: {
  hit: SearchHit;
  words: readonly string[];
  onOpen: () => void;
}) {
  const { data, cardItems } = useBoard();
  const live = data.tasks.find((t) => t.id === hit.task.id) ?? null;
  const archived = live ? null : (data.archived.find((t) => t.id === hit.task.id) ?? null);
  const archivedAt = archived?.archivedAt ?? hit.task.archivedAt ?? null;

  const accent = live ? cardAccent(cardItems, live, data.members, data.former) : null;

  return (
    <div
      className={styles.pane}
      data-testid="search-pane"
      data-task={hit.task.key}
      aria-hidden
      onClick={onOpen}
    >
      {accent && (
        <span
          className={styles.paneAccent}
          style={{ background: accent }}
          data-testid="search-pane-accent"
        />
      )}
      <div className={styles.paneIn}>
        <div className={styles.paneHead}>
          <span className={styles.paneKey}>{hit.task.key}</span>
          <span className={styles.paneWhen}>
            {live
              ? `changed ${longAgo(live.updatedAt)}`
              : archivedAt
                ? `archived ${longAgo(archivedAt)}`
                : null}
          </span>
        </div>
        <h2 className={styles.paneTitle}>{hit.task.title}</h2>
        {live ? (
          <LiveTask task={live} />
        ) : (
          <>
            {archived?.shippedIn && (
              <span className={styles.paneShipped} data-testid="search-pane-shipped">
                Shipped in {archived.shippedIn}
              </span>
            )}
            {hit.snippet && (
              <p className={styles.paneFound} data-testid="search-pane-found">
                <Marked text={hit.snippet} words={words} />
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function LiveTask({ task }: { task: TaskDTO }) {
  const { data, cardItems, keys } = useBoard();
  const zone = data.project.timeZone;
  const pane = useMemo(
    () => buildPane(cardItems, task, data.members, data.former, zone, keys),
    [cardItems, task, data.members, data.former, zone, keys],
  );
  const maker = personOf(task.createdBy, data.members, data.former);
  const made = `Made ${shortDay(task.createdAt, zone)}${maker ? ` by ${personName(maker)}` : ""}`;

  return (
    <>
      {pane.lines.length > 0 && (
        <div className={styles.props} data-testid="search-pane-values">
          {pane.lines.map((line) =>
            line.map((value, i) => <Value key={value.id} value={value} first={i === 0} />),
          )}
        </div>
      )}
      {pane.more > 0 && (
        <span className={styles.paneMore} data-testid="search-pane-more">
          {pane.more} more in the task
        </span>
      )}
      <div className={styles.counts}>
        {task.checklistTotal > 0 && (
          <span className={styles.meter} data-testid="search-pane-checklist">
            Checklist
            <Meter
              done={task.checklistDone}
              total={task.checklistTotal}
              className={styles.meterBar}
            />
            {task.checklistDone} / {task.checklistTotal}
          </span>
        )}
        {task.commentCount > 0 && (
          <span data-testid="search-pane-comments">
            {task.commentCount} {task.commentCount === 1 ? "comment" : "comments"}
          </span>
        )}
        <span className={styles.made} data-testid="search-pane-made">
          {made}
        </span>
      </div>
    </>
  );
}

/** One property: its own name, and its value as a list cell draws it. */
function Value({ value, first }: { value: PaneValue; first: boolean }) {
  const whole = value.room === "whole";
  return (
    <>
      <span
        className={`${styles.pl} ${first ? styles.plFirst : ""}`}
        data-testid="search-pane-label"
      >
        {value.name}
      </span>
      <span
        className={`${styles.pv} ${whole ? styles.pvWide : ""}`}
        data-testid="search-pane-value"
        data-room={value.room}
      >
        {whole ? (
          <Cut chips={value.chips} />
        ) : (
          value.chips.map((c) => <Chip key={c.key} chip={c} />)
        )}
      </span>
    </>
  );
}

/**
 * A whole line of chips cut where it runs out, with how many it left out. It
 * measures before the paint and drops one chip at a time until the line fits,
 * so nothing is drawn cut in half. A single chip that is too long ends in an
 * ellipsis instead.
 */
function Cut({ chips }: { chips: CardChip[] }) {
  const line = useRef<HTMLSpanElement>(null);
  const said = chips.map((c) => c.key).join(" ");
  const [fit, setFit] = useState({ said, shown: chips.length });
  const shown = fit.said === said ? fit.shown : chips.length;

  useLayoutEffect(() => {
    const el = line.current;
    if (!el || shown <= 1) return;
    if (el.scrollWidth > el.clientWidth + 1) setFit({ said, shown: shown - 1 });
  }, [said, shown]);

  const left = chips.length - shown;
  return (
    <span ref={line} className={styles.cut}>
      {chips.slice(0, shown).map((c, i) => (
        <Fragment key={c.key}>
          {i > 0 && <span className={styles.sep}>·</span>}
          <Chip chip={c} />
        </Fragment>
      ))}
      {left > 0 && (
        <span className={styles.paneMoreInline} data-testid="search-pane-cut">
          and {left} more
        </span>
      )}
    </span>
  );
}

/** The words of a hit, with the ones the search matched marked. */
export function Marked({ text, words }: { text: string; words: readonly string[] }) {
  return (
    <>
      {markWords(text, words).map((piece, i) =>
        piece.matched ? (
          <mark key={i} className={styles.mark}>
            {piece.text}
          </mark>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}
