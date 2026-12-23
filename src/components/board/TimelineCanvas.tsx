"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useStable } from "@/components/ui/useStable";
import { Chevron } from "@/components/ui/Marks";
import { formatDate, sortByPosition } from "@/lib/board";
import { cardFace } from "@/lib/card-view";
import { seedNote, seedValues } from "@/lib/filters";
import { keptSeeds, startsWith } from "@/lib/when";
import { isOver } from "@/lib/links";
import { sortTasks } from "@/lib/sort";
import { dayOf } from "@/lib/roadmap";
import {
  changedDates,
  movedDates,
  NO_DATES,
  spanOf,
  spanWords,
  sweptDates,
  timelineRows,
  type Grip,
  type HeldDays,
  type TimelineRow,
} from "@/lib/timeline";
import type { TaskDTO } from "@/lib/types";
import { Composer } from "./Column";
import { Days, daysStyle, useDays } from "./Days";
import { useCursorBack, useNewTask } from "./keys";
import { TimelineDatesChips } from "./TimelineDates";
import { DatedRow, EmptyRow } from "./TimelineRows";
import { useBoard } from "./store";
import styles from "./board.module.css";
import { useOpenWhenStill } from "./useOpenWhenStill";

function sameDays(a: HeldDays, b: HeldDays): boolean {
  return a.start === b.start && a.end === b.end;
}

/**
 * The timeline.
 *
 * One row per task the view shows, in the order a list would draw them, and a
 * bar from the day it starts to the day it ends on the roadmap's line of
 * weeks. Which rows there are and where each bar stands is `timelineRows`';
 * this draws its answer and decides nothing. A bar, a diamond, a chip and a
 * row's name open the task, as a card does.
 *
 * A bar drags: its body moves both days, an end moves one, and a drag across
 * an empty row under Not scheduled gives it its days. Where a held bar lands
 * is `movedDates`'; letting go writes each date that changed through
 * `setValue`, as the task panel would, so the timeline decides nothing new.
 */
export function TimelineCanvas({
  selectedTaskId,
  onOpenTask,
}: {
  selectedTaskId: string | null;
  onOpenTask: (task: TaskDTO | null) => void;
}) {
  const {
    data,
    view,
    visibleTasks,
    filters,
    cardItems,
    sort,
    createTask,
    updateView,
    setValue,
    user,
  } = useBoard();
  const openWhenStill = useOpenWhenStill(selectedTaskId, onOpenTask);
  const [folded, setFolded] = useState(false);
  const [composing, setComposing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /* The bar being moved and the days it will stand on, before they are
     written. The ref is the truth a pointer reads between renders. */
  const [moving, setMoving] = useState<{ id: string; days: HeldDays; keys: boolean } | null>(null);
  const drag = useRef<{
    id: string;
    grip: Grip;
    x: number;
    moved: boolean;
    days: HeldDays;
  } | null>(null);
  /* A drag of the body ends in a click on it, which must not open the task. */
  const dragged = useRef(false);
  /* A drag across an empty row: the day it was pressed on and the day under it. */
  const [sweep, setSweep] = useState<{ id: string; from: string; to: string } | null>(null);
  const sweeping = useRef<{ id: string; from: string; x: number; moved: boolean } | null>(null);

  /* A timeline has one composer, under the last row, so `n` opens it as a
     list's does, and never while a bar or a sweep is held. */
  useNewTask(() => {
    if (!moving && !sweep) setComposing(true);
  });

  useEffect(() => {
    if (composing) inputRef.current?.focus();
  }, [composing]);

  /* A timeline row is not itself a stop: its name is, so the focus goes
     back there, as it goes back to a card or a list row. */
  useCursorBack(selectedTaskId, (taskId) => {
    const name = scrollRef.current?.querySelector<HTMLElement>(
      `[data-task-id="${taskId}"] [data-testid="timeline-name"]`,
    );
    name?.focus({ preventScroll: true });
    name?.scrollIntoView({ block: "nearest" });
  });
  const [hover, setHover] = useState<{ id: string; day: string } | null>(null);
  /* A write is one release: until its answer comes, nothing moves again. */
  const writing = useRef(false);

  const dates = view?.dates ?? NO_DATES;
  const ordered = useMemo(
    () => sortTasks(sortByPosition(visibleTasks), sort, cardItems, data.members, data.former),
    [visibleTasks, sort, cardItems, data.members, data.former],
  );
  const doneWhen = data.project.doneWhen;
  const { dated, unscheduled } = useMemo(
    () => timelineRows(ordered, dates, data.today, (t) => isOver(t, doneWhen)),
    [ordered, dates, data.today, doneWhen],
  );

  const { axis, day, track, measured, at } = useDays(
    scrollRef,
    dated.map(spanOf),
    data.today,
    styles.roadmapCorner,
    !!dates.endBy,
  );

  const face = useMemo(() => cardFace(cardItems), [cardItems]);

  /* Escape puts a dragged bar back, wherever the pointer is. */
  const pointerDrag = (!!moving && !moving.keys) || !!sweep;
  useEffect(() => {
    if (!pointerDrag) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = null;
      sweeping.current = null;
      setMoving(null);
      setSweep(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pointerDrag]);

  /* A timeline has no column, so the filter answers for every property, as
     a list's does. Without it the task is written and hidden at once. */
  /* Worked out again only when what it reads changes, not on every hover,
     drag or resize that draws the canvas again. */
  const named = useMemo(() => [...data.tasks, ...data.archived], [data.tasks, data.archived]);
  const seed = useMemo(
    () =>
      keptSeeds(
        seedValues(filters, data.properties, null, user.id, data.today, data.members, named),
        {},
        data.project.typeBy,
        data.properties,
      ),
    [filters, data.properties, user.id, data.today, data.members, named, data.project.typeBy],
  );
  const addNote = useMemo(
    () =>
      seedNote(
        seed,
        data.properties,
        data.members,
        startsWith(data.project.typeBy, seed, data.properties),
        named,
      ),
    [seed, data.properties, data.members, data.project.typeBy, named],
  );

  async function commit(title: string) {
    setComposing(false);
    if (!title) return;
    const opens = openWhenStill();
    const task = await createTask({
      title,
      values: seed,
      afterId: ordered.at(-1)?.id ?? null,
      atTop: false,
    });
    opens(task);
  }

  /* Moving dates is content, as the task panel's date boxes are: anybody
     who may write a value may drag. A backwards row has no bar to hold. */
  const movable = (r: TimelineRow<TaskDTO>) => r.shape !== "backwards";

  /* Both values are put on the screen at once, then sent together, so the
     bar never reads backwards between the two writes. */
  async function writeDates(
    task: TaskDTO,
    was: { start: string | null; end: string | null },
    now: HeldDays,
    withStart: boolean,
  ) {
    const changes = changedDates(was, now, dates, withStart);
    if (changes.length === 0 || writing.current) return;
    writing.current = true;
    try {
      await Promise.all(changes.map((c) => setValue(task.id, c.propertyId, c.value)));
    } finally {
      writing.current = false;
    }
  }

  function write(r: TimelineRow<TaskDTO>, days: HeldDays) {
    drag.current = null;
    setMoving(null);
    return writeDates(r.task, { start: r.start, end: r.end }, days, r.shape === "bar");
  }

  /* Every handler a row is handed is one function for the canvas's life, so
     a day crossed on one row leaves every other row's props as they were. */
  const grab = useStable((e: PointerEvent<HTMLElement>, r: TimelineRow<TaskDTO>, grip: Grip) => {
    dragged.current = false;
    if (e.button !== 0 || writing.current || !movable(r)) return;
    /* An end is only a grip; the body is also the button that opens the task. */
    if (grip !== "body") e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: r.task.id,
      grip,
      x: e.clientX,
      moved: false,
      days: { start: r.start, end: r.end },
    };
  });

  const pull = useStable((e: PointerEvent<HTMLElement>, r: TimelineRow<TaskDTO>) => {
    const held = drag.current;
    if (!held || held.id !== r.task.id) return;
    /* A press that wanders a pixel or two is still a click. */
    if (!held.moved && Math.abs(e.clientX - held.x) < 4) return;
    held.moved = true;
    const days = movedDates(r, held.grip, Math.round((e.clientX - held.x) / day));
    if (moving?.id === r.task.id && sameDays(held.days, days)) return;
    held.days = days;
    setMoving({ id: r.task.id, days, keys: false });
  });

  const letGo = useStable((r: TimelineRow<TaskDTO>) => {
    const held = drag.current;
    if (!held || held.id !== r.task.id) return;
    drag.current = null;
    if (!held.moved) return;
    dragged.current = held.grip === "body" || r.shape === "point";
    void write(r, held.days);
  });

  const drop = useStable(() => {
    drag.current = null;
    setMoving(null);
  });

  const openTask = useStable((task: TaskDTO) => onOpenTask(task));

  const press = useStable((task: TaskDTO) => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    onOpenTask(task);
  });

  /* Left and Right move the whole bar, Shift with them only its end. Enter
     writes and Escape puts it back, as on the roadmap. */
  const onBarKey = useStable((e: KeyboardEvent<HTMLButtonElement>, r: TimelineRow<TaskDTO>) => {
    if (!movable(r)) return;
    const held = moving?.id === r.task.id && moving.keys ? moving.days : null;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      if (writing.current) return;
      const from = held ?? { start: r.start, end: r.end };
      const days = movedDates(
        { shape: r.shape, ...from },
        e.shiftKey ? "end" : "body",
        e.key === "ArrowRight" ? 1 : -1,
      );
      setMoving({ id: r.task.id, days, keys: true });
      return;
    }
    if (held === null) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void write(r, held);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setMoving(null);
    }
  });

  /* Leaving the bar keeps the days, as a field saves on blur. */
  const onBarBlur = useStable((r: TimelineRow<TaskDTO>) => {
    if (moving?.id === r.task.id && moving.keys) void write(r, moving.days);
  });

  /* The day under the pointer on a row's track. */
  function dayUnder(e: PointerEvent<HTMLElement>): string {
    const box = e.currentTarget.getBoundingClientRect();
    const last = axis.weeks.length * 7 - 1;
    const i = Math.min(last, Math.max(0, Math.floor((e.clientX - box.left) / day)));
    return dayOf(axis.first + i);
  }

  const sweepFrom = useStable((e: PointerEvent<HTMLElement>, task: TaskDTO) => {
    if (e.button !== 0 || writing.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    sweeping.current = { id: task.id, from: dayUnder(e), x: e.clientX, moved: false };
  });

  const sweepOver = useStable((e: PointerEvent<HTMLElement>, task: TaskDTO) => {
    const held = sweeping.current;
    if (!held || held.id !== task.id) {
      if (e.pointerType === "mouse" && !writing.current) {
        const at = dayUnder(e);
        if (hover?.id !== task.id || hover.day !== at) setHover({ id: task.id, day: at });
      }
      return;
    }
    if (!held.moved && Math.abs(e.clientX - held.x) < 4) return;
    held.moved = true;
    const to = dayUnder(e);
    if (sweep?.id === task.id && sweep.to === to) return;
    setSweep({ id: task.id, from: held.from, to });
  });

  const sweepEnd = useStable((e: PointerEvent<HTMLElement>, task: TaskDTO) => {
    const held = sweeping.current;
    sweeping.current = null;
    setSweep(null);
    if (!held || held.id !== task.id || !held.moved) return;
    const days = sweptDates(held.from, dayUnder(e), !!dates.startBy);
    setHover(null);
    void writeDates(task, { start: null, end: null }, days, true);
  });

  const sweepCancel = useStable(() => {
    sweeping.current = null;
    setSweep(null);
  });

  const leave = useStable((taskId: string) => {
    if (hover?.id === taskId) setHover(null);
  });

  if (!view) return null;

  const endName = data.properties.find((p) => p.id === dates.endBy)?.name;
  if (!endName) {
    return (
      <div className={styles.timelineBlank} data-testid="timeline-view">
        <p className={styles.timelineBlankLead}>Pick the date the bars end on.</p>
        <div className={styles.timelineBlankPick}>
          <TimelineDatesChips
            properties={data.properties}
            dates={dates}
            onChange={(next) => void updateView(view.id, { dates: next })}
          />
        </div>
      </div>
    );
  }
  const startName = data.properties.find((p) => p.id === dates.startBy)?.name;

  /* What every row shares. Each holds still while the pointer moves. */
  const shared = {
    cardItems,
    members: data.members,
    former: data.former,
    at,
    day,
    track,
    onOpenTask: openTask,
  };

  const heldTask = moving?.keys ? data.tasks.find((t) => t.id === moving.id) : undefined;
  const heldSaid =
    moving && heldTask ? `${heldTask.key}: ${spanWords(moving.days, formatDate)}` : "";

  return (
    <div className={`${styles.roadmap} ${styles.timeline}`} data-testid="timeline-view">
      <div className={styles.roadmapScroll} ref={scrollRef}>
        <div
          className={styles.roadmapGrid}
          data-measured={measured || undefined}
          style={daysStyle(track, day)}
        >
          <Days
            axis={axis}
            day={day}
            today={data.today}
            lit={moving?.days ?? (sweep ? sweptDates(sweep.from, sweep.to, !!dates.startBy) : null)}
            corner={
              <>
                Task
                <span className={styles.timelineCornerDates}>
                  {" · "}
                  {startName ? `${startName} → ${endName}` : endName}
                </span>
              </>
            }
          />

          {dated.map((r) => (
            <DatedRow
              key={r.task.id}
              {...shared}
              r={r}
              face={face}
              open={selectedTaskId === r.task.id}
              held={moving?.id === r.task.id ? moving : null}
              onGrab={grab}
              onPull={pull}
              onLetGo={letGo}
              onDrop={drop}
              onPress={press}
              onBarKey={onBarKey}
              onBarBlur={onBarBlur}
            />
          ))}

          {unscheduled.length > 0 && (
            <>
              <div className={styles.timelineSection}>
                <button
                  type="button"
                  className={styles.timelineSectionHead}
                  aria-expanded={!folded}
                  data-testid="timeline-unscheduled"
                  onClick={() => setFolded((f) => !f)}
                >
                  <Chevron className={folded ? styles.timelineChevronShut : undefined} />
                  <span className={styles.timelineSectionName}>Not scheduled</span>
                  <span className={styles.timelineSectionCount}>{unscheduled.length}</span>
                  <span className={styles.timelineSectionSaid}>
                    No end date yet, so they have no place on the days.
                  </span>
                </button>
              </div>
              {!folded &&
                unscheduled.map((task) => (
                  <EmptyRow
                    key={task.id}
                    {...shared}
                    task={task}
                    open={selectedTaskId === task.id}
                    withStart={!!dates.startBy}
                    sweep={sweep?.id === task.id ? sweep : null}
                    hover={hover?.id === task.id ? hover.day : null}
                    onSweepFrom={sweepFrom}
                    onSweepOver={sweepOver}
                    onSweepEnd={sweepEnd}
                    onSweepCancel={sweepCancel}
                    onLeave={leave}
                  />
                ))}
            </>
          )}

          <div className={styles.timelineAddRow}>
            {composing ? (
              <div className={styles.timelineCompose}>
                <Composer
                  ref={inputRef}
                  note={addNote}
                  commit={(title) => void commit(title)}
                  cancel={() => setComposing(false)}
                />
              </div>
            ) : (
              <div className={styles.timelineAddStrip}>
                <button
                  type="button"
                  className={styles.roadmapAddButton}
                  data-testid="timeline-add"
                  onClick={() => setComposing(true)}
                >
                  <span aria-hidden className={styles.roadmapAddPlus}>
                    +
                  </span>
                  New task
                </button>
              </div>
            )}
          </div>

          {/* The names column runs on below the last row, beside the lines. */}
          <div className={styles.roadmapRest} aria-hidden>
            <div className={styles.roadmapName} />
          </div>
        </div>
      </div>
      {/* A bar moved with the keys says where it stands now; the bar's own
          label is read only when the focus comes to it. */}
      <span className={styles.srOnly} role="status" data-testid="timeline-said">
        {heldSaid}
      </span>
    </div>
  );
}
