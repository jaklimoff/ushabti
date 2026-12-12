"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "@/components/ui/Button";
import { Meter } from "@/components/ui/Layout";
import { api } from "@/lib/client";
import { formatDate, shippedOn, sortByPosition } from "@/lib/board";
import { propertySettingsHref } from "@/lib/board-roles";
import { isOver } from "@/lib/links";
import { optionTasks } from "@/lib/roadmap";
import { sortTasks } from "@/lib/sort";
import { isTyping } from "./keys";
import { countOf, useRoadmap } from "./RoadmapCanvas";
import { Markdown, type TaskKeyLinks } from "./Markdown";
import { useBoard } from "./store";
import boardStyles from "./board.module.css";
import styles from "./panel.module.css";

type Openable = { id: string; key: string };

/**
 * What one bar of a roadmap holds, in the panel a task opens in.
 *
 * It writes nothing, and reads only which archived tasks the bar holds. The dates and the note are edited
 * in Settings, and a task moves between options on a board, so the only
 * thing to do here is open a task. The live tasks are the ones the bar fills
 * from: the view's filters, in the order the board draws them. A task opened
 * from here takes the panel's place, and closing it brings this list back.
 */
export function RoadmapPanel({
  optionId,
  backTo,
  onClose,
  onGone,
  onOpenTask,
}: {
  optionId: string;
  /** The task this list opened last, so the focus comes back to its row. */
  backTo: string | null;
  onClose: () => void;
  /** The row went, under a filter: the panel goes for good, not until it is back. */
  onGone: () => void;
  onOpenTask: (task: Openable) => void;
}) {
  const { data, view, visibleTasks, groupProperty, sort, cardItems, notify } = useBoard();
  const { drawn, countBy } = useRoadmap();
  const panelRef = useRef<HTMLElement>(null);

  /* A filter can take the row away while the panel is open, and then the
     panel goes with it, as a column's cards go with the column. */
  const row = drawn.find((r) => r.id === optionId) ?? null;
  const option = groupProperty?.options.find((o) => o.id === optionId) ?? null;

  const shown = row !== null && option !== null;

  /* The board carries how many tasks a ship archived under the option and not
     which, so the panel asks when it opens, and again when a board read moves
     the count or the first day. A read writes nothing, so no write counter. */
  const under = data.archivedUnder[optionId];
  const [heard, setHeard] = useState<{ optionId: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!shown || !under) return;
    let current = true;
    api
      .get<{ taskIds?: string[] }>(`/api/options/${optionId}/archived`)
      .then((res) => {
        if (current) setHeard({ optionId, ids: res.taskIds ?? [] });
      })
      .catch((err) => {
        if (current)
          notify(err instanceof Error ? err.message : "The archived tasks did not load.");
      });
    return () => {
      current = false;
    };
    // The option's two numbers say when what it holds changed, not the object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, optionId, under?.count, under?.firstAt, notify]);
  const archivedIds = useMemo(
    () => (under && heard?.optionId === optionId ? heard.ids : []),
    [under, heard, optionId],
  );

  const ordered = useMemo(
    () => sortTasks(sortByPosition(visibleTasks), sort, cardItems, data.members, data.former),
    [visibleTasks, sort, cardItems, data.members, data.former],
  );
  const tasks = useMemo(
    () =>
      groupProperty
        ? optionTasks(groupProperty.id, optionId, ordered, data.archived, archivedIds)
        : { live: [], archived: [] },
    [groupProperty, optionId, ordered, data.archived, archivedIds],
  );

  const links = useMemo<TaskKeyLinks>(
    () => ({
      projectId: data.project.id,
      projectKey: data.project.key,
      tasks: [...data.tasks, ...data.archived],
      open: onOpenTask,
    }),
    [data.project.id, data.project.key, data.tasks, data.archived, onOpenTask],
  );

  /* Otherwise the panel would come back by itself when the filter goes, and
     take the focus from wherever the person had moved on to. */
  useEffect(() => {
    if (!shown) onGone();
  }, [shown, onGone]);

  useEffect(() => {
    if (!shown) return;
    function onKey(event: KeyboardEvent) {
      /* An Escape that put a dragged bar back has been answered. */
      if (event.key !== "Escape" || event.defaultPrevented || isTyping(event.target)) return;
      /* The key is answered: the picks behind the drawer stay for the next one. */
      event.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, onClose]);

  /* The focus comes into the panel when it opens, so the keys reach the rows
     at once; back from a task, it lands on that task's row. */
  useEffect(() => {
    if (!shown) return;
    const panel = panelRef.current;
    const back = backTo
      ? panel?.querySelector<HTMLElement>(`[data-task="${CSS.escape(backTo)}"]`)
      : null;
    (back ?? panel)?.focus();
    // Once per option: a board read must not pull the focus back here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, optionId]);

  if (!row || !option) return null;

  /* The count is the board's, so an archived bar is not empty while its read is out. */
  const count = tasks.live.length + Math.max(tasks.archived.length, under?.count ?? 0);

  return (
    <aside
      className={styles.panel}
      data-testid="roadmap-panel"
      data-drawer-panel
      ref={panelRef}
      tabIndex={-1}
      aria-label={option.name}
    >
      <div className={styles.accent} style={{ background: option.color }} />
      <div className={styles.head}>
        <div className={styles.headRow}>
          <span
            className={`${styles.optionDates} ${boardStyles.roadmapPanelDates}`}
            data-testid="roadmap-panel-dates"
          >
            {/* The plan, then the day it shipped: a slip reads in one line. */}
            {formatDate(row.start)} – {formatDate(row.targetAt)}
            {row.shippedAt && (
              <span className={boardStyles.roadmapPanelShipped}> · {shippedOn(row.shippedAt)}</span>
            )}
          </span>
          <span style={{ flex: 1 }} />
          <IconButton
            size={28}
            label={`Close ${option.name}`}
            title="Close (Esc)"
            onClick={onClose}
          >
            ✕
          </IconButton>
        </div>
        <h2 className={styles.optionName}>{option.name}</h2>
        {/* The one number the bar stands for, where the bar is read. */}
        <div className={boardStyles.roadmapPanelProgress} data-testid="roadmap-panel-progress">
          <span className={boardStyles.roadmapPanelSaid}>{countOf(row, countBy)}</span>
          {/* The meter every progress line in the app is. Shipped is whole. */}
          <Meter
            done={row.shippedAt ? 1 : row.done}
            total={row.shippedAt ? 1 : row.total}
            color={row.shippedAt ? "var(--shipped)" : undefined}
          />
        </div>
        {/* Only the right end of a bar drags. A pull on the body opens this
            panel, so it says where the rest of the dates live. */}
        <Link
          className={boardStyles.roadmapPanelSettings}
          data-testid="roadmap-panel-settings"
          href={propertySettingsHref(data.project.id, groupProperty?.id, view?.id)}
        >
          Dates are set in Settings →
        </Link>
        {option.note?.trim() && (
          <div className={styles.optionNote} data-testid="roadmap-panel-note">
            <Markdown text={option.note} links={links} />
          </div>
        )}
      </div>

      <div className={styles.body}>
        {count === 0 ? (
          <p className={styles.optionEmpty}>No task is under {option.name}.</p>
        ) : (
          <ul className={styles.optionTasks} aria-label={`Tasks under ${option.name}`}>
            {/* Archived last: a ship archived them, so they are what is over. */}
            {[...tasks.live, ...tasks.archived].map((task) => {
              const archived = "archivedAt" in task && task.archivedAt !== null;
              /* An archived task says Archived; a live one that is over says so
                 with a tick, so the list shows which part of the bar is done. */
              const over = !archived && "values" in task && isOver(task, data.project.doneWhen);
              return (
                <li key={task.id}>
                  {/* The row a search hit and a waiting question are drawn
                      in, so a task reads one way in every list of tasks. */}
                  <button
                    type="button"
                    className={`${boardStyles.searchItem} ${styles.optionTask}`}
                    data-testid="roadmap-panel-task"
                    data-task={task.id}
                    data-archived={archived || undefined}
                    onClick={() => onOpenTask(task)}
                  >
                    <span className={boardStyles.searchLine}>
                      <span className={boardStyles.roadmapPanelDone}>
                        {over && (
                          <span role="img" aria-label="Done">
                            ✓
                          </span>
                        )}
                      </span>
                      <span className={boardStyles.searchKey}>{task.key}</span>
                      <span className={boardStyles.searchTitle}>{task.title}</span>
                      {archived && <span className={boardStyles.searchAway}>Archived</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
