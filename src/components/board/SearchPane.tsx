"use client";

import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { runLine } from "@/lib/run-state";
import { longAgo, shortDay } from "@/lib/board";
import { buildPane, cardAccent, type CardChip, type PaneValue } from "@/lib/card-view";
import { personName, personOf } from "@/lib/people";
import { markWords, type SearchHit } from "@/lib/search";
import type { AgentRunDTO, TaskDTO } from "@/lib/types";
import { Meter } from "@/components/ui/Layout";
import { Chip } from "./Chip";
import { Markdown, type TaskKeyLinks } from "./Markdown";
import { RunRow, useRunNow } from "./RunRow";
import { useBoard, useCardLook } from "./store";
import boardStyles from "./board.module.css";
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
          <LiveTask task={live} words={words} />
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

function LiveTask({ task, words }: { task: TaskDTO; words: readonly string[] }) {
  const { data, cardItems, keys, runOf, nameOf } = useBoard();
  const run = runOf(task.id);
  // A parent that was deleted is on no board, so it names nothing.
  const parent = task.parentId ? nameOf(task.parentId) : null;
  const zone = data.project.timeZone;
  const pane = useMemo(
    () => buildPane(cardItems, task, data.members, data.former, zone, keys),
    [cardItems, task, data.members, data.former, zone, keys],
  );
  const maker = personOf(task.createdBy, data.members, data.former);
  const made = `Made ${shortDay(task.createdAt, zone)}${maker ? ` by ${personName(maker)}` : ""}`;

  return (
    <>
      {parent && (
        <span className={styles.paneParent} data-testid="search-pane-parent">
          Part of <span className={styles.paneParentKey}>{parent.key}</span>
          <span className={styles.paneParentTitle}>{parent.title}</span>
        </span>
      )}
      {run && <PaneRun run={run} />}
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
      {task.description.trim() && <Description text={task.description} words={words} />}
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

/** The card's one line of the run: who, what, how long. */
function PaneRun({ run }: { run: AgentRunDTO }) {
  const { life, clock } = useRunNow(run);
  return (
    <div
      className={`${boardStyles.runStrip} ${styles.paneRun}`}
      data-testid="search-pane-run"
      data-life={life}
      data-status={run.status}
      aria-label={`${run.agent.name}: ${runLine(run)}, ${clock.text}`}
    >
      <RunRow run={run} clock={clock} />
    </div>
  );
}

/**
 * The description as the page draws it, cut by the pane and faded at the cut.
 * It is inert: a link in it takes no focus and no click, so a press lands on
 * the pane and opens the task. The board carries no files of a task, and the
 * pane asks for none, so a file reads as the page reads one it has not loaded.
 */
function Description({ text, words }: { text: string; words: readonly string[] }) {
  const { data } = useBoard();
  const { people } = useCardLook();
  const links = useMemo<TaskKeyLinks>(
    () => ({
      projectId: data.project.id,
      projectKey: data.project.key,
      tasks: [...data.tasks, ...data.archived],
      open: () => {},
    }),
    [data.project.id, data.project.key, data.tasks, data.archived],
  );

  /* The fade says there is more, so it is drawn only when there is. The
     Markdown draws late and images load later, so the cut is measured again
     whenever the words change size. */
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, [text]);

  return (
    <>
      <span className={styles.paneRule} />
      <div
        ref={box}
        className={styles.paneMd}
        data-testid="search-pane-description"
        data-cut={cut || undefined}
        inert
      >
        <Markdown
          text={text}
          testId="search-pane-markdown"
          links={links}
          people={people}
          marks={words}
          markClass={styles.mark}
        />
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
