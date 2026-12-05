"use client";

import { MentionText } from "./MentionText";
import { forwardRef, memo, useMemo } from "react";
import type { AgentRunDTO, StoppedRunDTO, TaskDTO } from "@/lib/types";
import { buildCard, type CardChip, type CardItem, type TaskName } from "@/lib/card-view";
import { stoppedAt } from "@/lib/run-state";
import { Avatar } from "@/components/ui/Avatar";
import { Chip } from "./Chip";
import { RunRow, useRunNow } from "./RunRow";
import { useCardLook } from "./store";
import styles from "./board.module.css";

type Props = {
  task: TaskDTO;
  selected?: boolean;
  /** This card carries the board cursor, so it is the board's tab stop. */
  cursor?: boolean;
  ghost?: boolean;
  overlay?: boolean;
  /** The task reached the board a moment ago, so the card rises into place. */
  arrived?: boolean;
  /** This card is one of the picked ones. */
  picked?: boolean;
  /** The task's open run, which the strip draws. */
  run?: AgentRunDTO | null;
  /** The run the board closed for silence, when there is no open one. */
  stopped?: StoppedRunDTO | null;
  onOpen?: () => void;
  /**
   * The key and the title of the task this one is a part of, read from the
   * board's tasks. Two strings rather than an object, so they hold still
   * while the parent does and a rename draws only its parts again.
   */
  parentKey?: string | null;
  parentTitle?: string | null;
  /** Opens a task by id: the parent the line under the title names. */
  onOpenTask?: (taskId: string) => void;
  /**
   * Picks this card, or puts it back: the check in the corner, and a
   * Shift-click anywhere on the card. The event says which, because a range
   * is only a range when Shift is down. Absent on the drag overlay, which is
   * a picture of a card rather than one.
   */
  onPick?: (event: React.MouseEvent) => void;
  style?: React.CSSProperties;
  dragProps?: Record<string, unknown>;
  /**
   * The rows to draw, when they are not the open view's: the settings preview
   * draws the card view it is editing, which may belong to another view.
   */
  items?: CardItem[];
};

/**
 * A card draws what the card view asks for and nothing else. Which rows those
 * are, where they sit and how they read all live in the project's card view,
 * which the settings page arranges; this file only knows how to draw a chip.
 */
export const TaskCard = memo(forwardRef<HTMLDivElement, Props>(TaskCardDrawn));

/*
 * It is `memo`, and it reads only `useCardLook()` of the store, so it draws
 * again when its own task, its own props or the card view change, and for
 * nothing another task does. Everything a parent hands it has to hold still
 * for that to mean anything: a handler that takes the id, a style made once.
 */
function TaskCardDrawn(
  {
    task,
    selected,
    cursor,
    ghost,
    overlay,
    arrived = false,
    picked: mine = false,
    run = null,
    stopped: closed = null,
    onOpen,
    parentKey = null,
    parentTitle = null,
    onOpenTask,
    onPick,
    style,
    dragProps,
    items,
  }: Props,
  ref: React.ForwardedRef<HTMLDivElement>,
) {
  const look = useCardLook();
  const cardItems = items ?? look.items;
  const { members, former, timeZone, today, keys, picking } = look;
  /* A new run answers the line, so the two never share a card. */
  const stopped = run ? null : closed;

  /* The card wears a border and nothing more. The check stays on the whole
     board while anything is picked, so the way out of a pick is where the way
     in was, on every card at once. */

  const parentId = task.parentId;
  const parent = useMemo<TaskName | null>(
    () =>
      parentId && parentKey !== null && parentTitle !== null
        ? { id: parentId, key: parentKey, title: parentTitle }
        : null,
    [parentId, parentKey, parentTitle],
  );

  const slots = useMemo(
    () => buildCard(cardItems, task, members, former, timeZone, keys, parent),
    [cardItems, members, former, timeZone, task, keys, parent],
  );

  /* One glyph, and never a list. A card with ten runs on it has to stay
     readable, and so does a board where half the cards are waiting. What it
     waits on is in the tooltip and in the panel. It is not a row of the card
     view and never will be: a link is not a field, as a run is not. */
  const blocked = task.blockedBy.length > 0;

  const hasHeader = blocked || slots.headerL.length > 0 || slots.headerR.length > 0;
  const hasBody = slots.body !== null || slots.bodyChips.length > 0;
  const hasFooter = slots.footerL.length > 0 || slots.footerR.length > 0;

  const className = [
    styles.card,
    slots.edge ? styles.cardEdged : "",
    mine ? styles.cardPicked : "",
    selected ? styles.cardSelected : "",
    ghost ? styles.cardGhost : "",
    overlay ? styles.cardOverlay : "",
    arrived ? styles.cardNew : "",
  ]
    .filter(Boolean)
    .join(" ");

  // dnd-kit puts its keyboard handler in dragProps. Ours has to run after it,
  // and only when the drag sensor did not already claim the key.
  const dragKeyDown = dragProps?.onKeyDown as
    ((event: React.KeyboardEvent<HTMLDivElement>) => void) | undefined;

  return (
    <div
      ref={ref}
      className={className}
      data-testid={overlay ? "card-overlay" : "card"}
      style={style}
      data-task-id={task.id}
      data-picked={mine ? "true" : undefined}
      /* A plain click still opens the task. Shift is what says "and this one
         too", so it never opens anything. */
      onClick={(event: React.MouseEvent) => {
        if (event.shiftKey && onPick) return onPick(event);
        onOpen?.();
      }}
      /* A Shift-mousedown means "and the ones in between", never "select the
         words in between", so the browser's own text selection is stopped
         before it starts. Without it a range leaves the table striped blue
         from the heading down. */
      onMouseDown={(event: React.MouseEvent) => {
        if (event.shiftKey) event.preventDefault();
      }}
      {...dragProps}
      /* The card holds the check and the parent's chip, and the children of a
         button are only pictures to a screen reader, so the card is a group
         named for its task. It keeps the drag, the focus and the click; the
         title is the button a reader presses to open it. */
      role="group"
      aria-label={`${task.key} ${task.title}`}
      /* dnd-kit hands every card a tab stop. The board keeps one, so Tab
         reaches the cursor in one press and the arrow keys move it. */
      tabIndex={cursor && !overlay ? 0 : -1}
      onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
        dragKeyDown?.(event);
        if (event.key === "Enter" && !event.defaultPrevented && onOpen) {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      {onPick && !overlay && (
        /* It sits over the corner rather than in the strip: a place of its own
           would move every chip on the card the moment a pointer arrived, and
           the card is supposed to hold still. */
        <button
          className={styles.cardPick}
          data-testid="card-pick"
          /* The button is where it is pressed; the box inside it is what is
             drawn. Where there is no hover the button is a 24 px square and
             the box is the same check it always was. */
          data-on={picking ? "true" : undefined}
          aria-pressed={mine}
          aria-label={mine ? `Deselect ${task.key}` : `Select ${task.key}`}
          /* The board has one tab stop, which is the card carrying the cursor.
             Forty checks would give it forty-one. `x` is the keyboard way in,
             exactly as the grip in settings is the keyboard way to drag. */
          tabIndex={-1}
          /* The card is the drag handle and this button sits on top of it. */
          onPointerDown={(event) => event.stopPropagation()}
          /* The press must not move the focus off the cursor card. */
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onPick(event);
          }}
        >
          <span className={styles.cardPickBox} data-testid="card-pick-box" aria-hidden>
            {mine ? "✓" : ""}
          </span>
        </button>
      )}

      {slots.edge && (
        <span
          className={styles.cardEdge}
          data-testid="card-edge"
          style={{ background: slots.edge }}
          aria-hidden
        />
      )}

      {hasHeader && (
        <Strip
          left={slots.headerL}
          right={slots.headerR}
          className={styles.cardTop}
          onOpen={overlay ? undefined : onOpenTask}
        >
          {/* Before the key, because the key is what it sits beside and a
              header is read from the left. */}
          {blocked && (
            <span
              className={styles.cardChain}
              data-testid="card-chain"
              title={`Blocked by ${task.blockedBy.join(", ")}`}
              aria-label={`Blocked by ${task.blockedBy.join(", ")}`}
              role="img"
            >
              <Chain />
            </span>
          )}
        </Strip>
      )}

      {/* No handler and no tab stop of its own: a press here bubbles to the
          card, which opens the task, and a click still focuses the card. */}
      <div
        className={styles.cardTitle}
        data-testid="card-title"
        title={task.title}
        role={onOpen && !overlay ? "button" : undefined}
      >
        <MentionText text={task.title} people={look.people} />
      </div>

      {hasBody && (
        <div className={styles.cardBody}>
          {slots.body && (
            <span
              className={styles.cardDesc}
              data-testid="card-desc"
              style={{ WebkitLineClamp: slots.body.lines }}
            >
              {slots.body.text}
            </span>
          )}
          {slots.bodyChips.length > 0 && (
            <span className={styles.cardMetaRow}>
              {slots.bodyChips.map((chip) => (
                <Chip key={chip.key} chip={chip} onOpen={overlay ? undefined : onOpenTask} />
              ))}
            </span>
          )}
        </div>
      )}

      {hasFooter && (
        <Strip
          left={slots.footerL}
          right={slots.footerR}
          className={styles.cardMetaRow}
          onOpen={overlay ? undefined : onOpenTask}
        />
      )}

      {run && <CardRun run={run} overlay={overlay === true} />}
      {stopped && <CardStopped run={stopped} timeZone={timeZone} today={today} />}
    </div>
  );
}

/**
 * Two links of a chain, drawn rather than typed.
 *
 * The character for it, U+26D3, is in none of the fonts this board asks for,
 * so Chromium drew the missing-glyph box — and where a colour-emoji font did
 * answer, it came out in colour, which no `color` can grey. A path is the
 * same shade and the same shape on every machine, and it takes the colour of
 * the text around it.
 */
function Chain() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      focusable="false"
    >
      <rect x="0.9" y="5.1" width="9" height="5.8" rx="2.9" />
      <rect x="6.1" y="5.1" width="9" height="5.8" rx="2.9" />
    </svg>
  );
}

/** The header and the footer are the same shape: a left end and a right end. */
function Strip({
  left,
  right,
  className,
  onOpen,
  children,
}: {
  left: CardChip[];
  right: CardChip[];
  className: string;
  onOpen?: (taskId: string) => void;
  /** What the card draws of its own, at the left end. The chain glyph. */
  children?: React.ReactNode;
}) {
  return (
    <div className={className}>
      {children}
      {left.map((chip) => (
        <Chip key={chip.key} chip={chip} onOpen={onOpen} />
      ))}
      {right.length > 0 && (
        <>
          <span style={{ flex: 1 }} />
          {right.map((chip) => (
            <Chip key={chip.key} chip={chip} onOpen={onOpen} />
          ))}
        </>
      )}
    </div>
  );
}

/**
 * The strip of the board design: who is working, what it is doing, how long it
 * has been at it, and a bar that scans while it lives. The plan and the log
 * belong to the panel; a board full of runs has to stay readable. It is not a
 * row of the card view, because a run is not a field of a task.
 */
function CardRun({ run, overlay }: { run: AgentRunDTO; overlay: boolean }) {
  const { life, clock, still } = useRunNow(run);

  /* The status rides on the strip beside the life, so a run that waits for a
     person can wear its own warm ground. Nothing is added to the card: the
     same who, what and how long, in another colour. */
  return (
    <div
      className={styles.runStrip}
      data-testid="card-run"
      data-life={life}
      data-status={run.status}
    >
      <RunRow run={run} clock={clock} line={overlay ? "Drop to take over" : undefined} />
      <span className={styles.runScan} aria-hidden>
        <span className={`${styles.runScanFill} ${still ? styles.runScanPaused : ""}`} />
      </span>
    </div>
  );
}

/**
 * What is left on the strip's place when the board closed a run for silence:
 * who, that it stopped answering, and when. It is quieter than a live run on
 * purpose, with no scan and no step, because nothing is happening any more.
 * The server decides whether it is drawn, and a new run or a person's change
 * takes it away on the next read.
 */
function CardStopped({
  run,
  timeZone,
  today,
}: {
  run: StoppedRunDTO;
  timeZone: string;
  today: string;
}) {
  const at = stoppedAt(run.endedAt, timeZone, today);
  return (
    <div className={`${styles.runStrip} ${styles.runStopped}`} data-testid="card-stopped">
      <div className={styles.runStripRow}>
        <Avatar
          name={run.agent.name}
          color={run.agent.color}
          emoji={run.agent.emoji}
          kind="agent"
          size={16}
        />
        <span
          className={styles.runText}
          data-testid="card-stopped-text"
          title={`${run.agent.name} stopped answering · ${at}`}
        >
          {run.agent.name} stopped answering · {at}
        </span>
      </div>
    </div>
  );
}
