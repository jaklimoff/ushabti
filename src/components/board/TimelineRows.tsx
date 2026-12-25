"use client";

import { memo, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { formatDate } from "@/lib/board";
import { cardStripe, type CardItem } from "@/lib/card-view";
import { personName, personOf } from "@/lib/people";
import {
  lateWords,
  spanWords,
  sweptDates,
  type Grip,
  type HeldDays,
  type TimelineRow,
} from "@/lib/timeline";
import type { BoardData, TaskDTO } from "@/lib/types";
import { MONO_CH } from "./Days";
import styles from "./board.module.css";

/*
 * A timeline's rows are `memo`, as a card is, so a day the pointer crosses
 * draws the row under it and nothing else. The canvas hands a row the hover,
 * the sweep and the held days only when they are about its own task, and
 * every handler takes the row and comes from `useStable`, so the props of
 * every other row hold still.
 */

/* A task whose card wears no stripe: the neutral grey of a built-in row. */
const NEUTRAL = "#8b8f98";

/** What every row shares, and that changes only with the card view or the axis. */
type Shared = {
  cardItems: CardItem[];
  members: BoardData["members"];
  former: BoardData["former"];
  /** Where a day stands on the track, in pixels. */
  at: (day: string) => number;
  day: number;
  track: number;
  open: boolean;
  onOpenTask: (task: TaskDTO) => void;
};

/** The name cell: the title, and under it the key and the stripe's value. */
function RowName({
  task,
  cardItems,
  members,
  former,
  onOpenTask,
}: Pick<Shared, "cardItems" | "members" | "former" | "onOpenTask"> & { task: TaskDTO }) {
  const stripe = cardStripe(cardItems, task, members, former);
  return (
    <button
      type="button"
      className={styles.roadmapName}
      data-testid="timeline-name"
      onClick={() => onOpenTask(task)}
    >
      <span className={styles.roadmapSwatch} style={{ background: stripe?.color ?? NEUTRAL }} />
      <span className={styles.roadmapWords}>
        <span className={styles.roadmapTitle} title={task.title}>
          {task.title}
        </span>
        <span className={styles.roadmapCount}>
          {task.key}
          {stripe && ` · ${stripe.word}`}
        </span>
      </span>
    </button>
  );
}

export type DatedRowProps = Shared & {
  r: TimelineRow<TaskDTO>;
  /** The person the card's face names, if the card has one. */
  face: CardItem | null;
  /** The days this row's bar is held at, and only when it is this row's. */
  held: { days: HeldDays; keys: boolean } | null;
  onGrab: (e: PointerEvent<HTMLElement>, r: TimelineRow<TaskDTO>, grip: Grip) => void;
  onPull: (e: PointerEvent<HTMLElement>, r: TimelineRow<TaskDTO>) => void;
  onLetGo: (r: TimelineRow<TaskDTO>) => void;
  onDrop: () => void;
  /** A press on the bar, which a drag of its body does not count as. */
  onPress: (task: TaskDTO) => void;
  onBarKey: (e: KeyboardEvent<HTMLButtonElement>, r: TimelineRow<TaskDTO>) => void;
  onBarBlur: (r: TimelineRow<TaskDTO>) => void;
};

/** A row with a place on the days: a bar, a diamond or a backwards chip. */
export const DatedRow = memo(function DatedRow(props: DatedRowProps) {
  const { r, held, face, at, day, track, open, cardItems, members, former } = props;
  const task = r.task;
  const color = cardStripe(cardItems, task, members, former)?.color ?? NEUTRAL;
  const person = face?.property ? personOf(task.values[face.property.id], members, former) : null;
  /* A held bar is drawn where it will land: the bar, its days on the axis
     and its words all read the days it is held at. */
  const shown = held?.days ?? { start: r.start, end: r.end };
  const left = at(shown.start);
  const width = at(shown.end) - left + day;
  const wasLeft = at(r.start);
  const wasWidth = at(r.end) - wasLeft + day;
  const spoken = `${task.key} ${task.title}`;

  /* What is said after the bar: the face, then the end day and its state.
     A held bar says the days it will stand on instead. */
  const said = formatDate(r.end);
  const state = r.over ? "done" : r.late ? lateWords(r.late) : "";
  const span = held ? spanWords(held.days, formatDate) : null;
  const hint = held?.keys ? "Enter to save, Esc to undo" : null;
  const words = span ? (hint ? `${span} · ${hint}` : span) : state ? `${said} · ${state}` : said;
  const wordsWidth = words.length * MONO_CH + (person ? 22 : 0);

  const hold = (grip: Grip) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => props.onGrab(e, r, grip),
    onPointerMove: (e: PointerEvent<HTMLElement>) => props.onPull(e, r),
    onPointerUp: () => props.onLetGo(r),
    onPointerCancel: props.onDrop,
  });
  const keys = {
    "aria-keyshortcuts": "ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight",
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => props.onBarKey(e, r),
    /* Leaving the bar keeps the days, as a field saves on blur. */
    onBlur: () => props.onBarBlur(r),
  };
  const name = (
    <RowName
      task={task}
      cardItems={cardItems}
      members={members}
      former={former}
      onOpenTask={props.onOpenTask}
    />
  );

  let shape: React.ReactNode;
  let after = left + width + 6;
  let start = left;
  if (r.shape === "bar") {
    const share = r.over ? 1 : r.checklist ? r.checklist.done / r.checklist.total : 0;
    shape = (
      <>
        {held && (
          <span
            className={styles.timelineGhost}
            data-testid="timeline-ghost"
            style={{ left: wasLeft, width: wasWidth }}
            aria-hidden
          />
        )}
        <button
          type="button"
          className={`${styles.roadmapBar} ${styles.timelineBar}`}
          data-testid="timeline-bar"
          data-over={r.over || undefined}
          data-movable=""
          data-held={held ? "" : undefined}
          style={{ left, width, "--c": color } as CSSProperties}
          aria-label={`${spoken}: ${formatDate(shown.start)} to ${formatDate(shown.end)}${state && !held ? `, ${state}` : ""}`}
          title={`${formatDate(r.start)} – ${said}`}
          onClick={() => props.onPress(task)}
          {...hold("body")}
          {...keys}
        >
          <span className={styles.roadmapFill} style={{ width: `${share * 100}%` }} />
          {r.checklist && !r.over && (
            <span className={styles.timelineCount}>
              {r.checklist.done}/{r.checklist.total}
            </span>
          )}
        </button>
        <span
          className={`${styles.roadmapGrip} ${styles.timelineGripStart}`}
          style={{ left: left - 7 }}
          title="Drag to move the start"
          aria-hidden
          data-testid="timeline-grip-start"
          data-held={held ? "" : undefined}
          {...hold("start")}
        />
        <span
          className={styles.roadmapGrip}
          style={{ left: left + width - 7 }}
          title="Drag to move the end"
          aria-hidden
          data-testid="timeline-grip-end"
          data-held={held ? "" : undefined}
          {...hold("end")}
        />
      </>
    );
  } else if (r.shape === "point") {
    const x = left + day / 2;
    after = x + 12;
    start = x - 8;
    shape = (
      <>
        {held && (
          <span
            className={`${styles.timelineGhost} ${styles.timelineGhostPoint}`}
            data-testid="timeline-ghost"
            style={{ left: wasLeft + day / 2 }}
            aria-hidden
          />
        )}
        <button
          type="button"
          className={styles.timelineDiamond}
          data-testid="timeline-point"
          data-over={r.over || undefined}
          data-movable=""
          data-held={held ? "" : undefined}
          style={{ left: x, "--c": color } as CSSProperties}
          aria-label={`${spoken}: ${formatDate(shown.end)}${state && !held ? `, ${state}` : ""}`}
          title={said}
          onClick={() => props.onPress(task)}
          {...hold("body")}
          {...keys}
        />
      </>
    );
  } else {
    const text = `Starts ${formatDate(r.said ?? r.end)}, after its end ${said}`;
    const chipWidth = (text.length + 3) * MONO_CH + 12;
    return (
      <div
        className={styles.roadmapRow}
        data-testid="timeline-row"
        data-task-id={task.id}
        data-open={open || undefined}
      >
        {name}
        <div className={styles.roadmapTrack}>
          <button
            type="button"
            className={styles.timelineBackwards}
            data-testid="timeline-backwards"
            style={left + chipWidth > track ? { right: 4 } : { left }}
            onClick={() => props.onOpenTask(task)}
          >
            <span aria-hidden>! </span>
            {text}
          </button>
        </div>
      </div>
    );
  }

  /* After the bar where the axis has room, else before it. */
  const before = after + wordsWidth > track && start - 6 - wordsWidth >= 0;
  return (
    <div
      className={styles.roadmapRow}
      data-testid="timeline-row"
      data-task-id={task.id}
      data-open={open || undefined}
    >
      {name}
      <div className={styles.roadmapTrack}>
        {shape}
        <span
          className={styles.timelineAfter}
          data-testid="timeline-end"
          data-held={held ? "" : undefined}
          style={before ? { right: track - start + 6 } : { left: after }}
        >
          {person && (
            <Avatar
              name={personName(person)}
              color={person.color}
              emoji={person.emoji}
              kind={person.kind}
              gone={person.gone}
              size={16}
            />
          )}
          {span ? (
            <>
              <span>{span}</span>
              {hint && (
                <>
                  <span aria-hidden> · </span>
                  <span className={styles.timelineHint}>{hint}</span>
                </>
              )}
            </>
          ) : (
            <span>{said}</span>
          )}
          {!span && state && (
            <>
              <span aria-hidden> · </span>
              <span className={r.over ? undefined : styles.timelineLate}>{state}</span>
            </>
          )}
        </span>
      </div>
    </div>
  );
});

export type EmptyRowProps = Shared & {
  task: TaskDTO;
  /** Whether the view has a start date, which a sweep then writes too. */
  withStart: boolean;
  /** The sweep across this row's days, and only when it is this row's. */
  sweep: { from: string; to: string } | null;
  /** The day the mouse is over on this row, and only when it is this row's. */
  hover: string | null;
  onSweepFrom: (e: PointerEvent<HTMLElement>, task: TaskDTO) => void;
  onSweepOver: (e: PointerEvent<HTMLElement>, task: TaskDTO) => void;
  onSweepEnd: (e: PointerEvent<HTMLElement>, task: TaskDTO) => void;
  onSweepCancel: () => void;
  onLeave: (taskId: string) => void;
};

/* A row under Not scheduled. The pointer over its days says what a drag will
   do, and a drag across them draws the bar it will write. */
export const EmptyRow = memo(function EmptyRow(props: EmptyRowProps) {
  const { task, sweep, hover, withStart, at, day, track, open } = props;
  const swept = sweep ? sweptDates(sweep.from, sweep.to, withStart) : null;
  const over = !swept ? hover : null;
  const said = withStart
    ? "Drag across the days to give it a start and an end"
    : "Drag to the day it ends on";
  const left = swept ? at(swept.start) : over ? at(over) : 0;
  const width = swept ? at(swept.end) - left + day : day;
  const words = swept ? spanWords(swept, formatDate) : said;
  const before = left + width + 6 + words.length * MONO_CH > track;
  return (
    <div
      className={styles.roadmapRow}
      data-testid="timeline-row"
      data-task-id={task.id}
      data-unscheduled=""
      data-open={open || undefined}
    >
      <RowName
        task={task}
        cardItems={props.cardItems}
        members={props.members}
        former={props.former}
        onOpenTask={props.onOpenTask}
      />
      <div
        className={`${styles.roadmapTrack} ${styles.timelineEmpty}`}
        data-testid="timeline-empty"
        onPointerDown={(e) => props.onSweepFrom(e, task)}
        onPointerMove={(e) => props.onSweepOver(e, task)}
        onPointerUp={(e) => props.onSweepEnd(e, task)}
        onPointerCancel={props.onSweepCancel}
        onPointerLeave={() => props.onLeave(task.id)}
      >
        {(swept || over) && (
          <>
            <span
              className={swept ? styles.timelineSweep : styles.timelineHoverDay}
              data-testid={swept ? "timeline-sweep" : "timeline-hover"}
              style={{ left, width }}
              aria-hidden
            />
            <span
              className={`${styles.timelineAfter} ${swept ? "" : styles.timelineHint}`}
              data-testid="timeline-hint"
              style={before ? { right: track - left + 6 } : { left: left + width + 6 }}
            >
              {words}
            </span>
          </>
        )}
      </div>
    </div>
  );
});
