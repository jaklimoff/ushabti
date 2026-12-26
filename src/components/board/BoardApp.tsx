"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { taskByAddress } from "@/lib/board";
import { WAITS } from "@/lib/filters";
import { saveRecent } from "@/lib/jumps";
import { waitingCount } from "@/lib/waiting";
import { drawsCards, type BoardData } from "@/lib/types";

/** What opening a task needs: which one, and the key its link carries. */
type Openable = { id: string; key: string };
import { SidebarMark } from "@/components/ui/Sidebar";
import { useOwnProject, type OwnRun } from "@/components/ui/SidebarProvider";
import { AppAction, AppHome, AppSep, useHomeInBar } from "@/components/ui/AppBar";
import { ProjectMark } from "@/components/ui/Marks";
import { UserMenu, type ProjectLink, type SessionUser } from "@/components/ui/UserMenu";
import { useBlurOnStep } from "@/components/ui/stepAway";
import { BoardCanvas } from "./BoardCanvas";
/* The sheet the Card drawer's editor draws with, here and not in its chunk.
   Loaded only by that lazy chunk, the CSS chunking hoisted it into the sheet
   every page loads; here it keeps the place it always had on the board. */
import "@/components/settings/settings.module.css";
import { FilterChips } from "./Filters";
import {
  CardPanel,
  ColumnsPanel,
  ListCanvas,
  RoadmapCanvas,
  RoadmapPanel,
  TaskPanel,
  TimelineCanvas,
} from "./lazy-parts";
import { focusBar } from "./roadmap-focus";
import { Listening } from "./Listening";
import { Search } from "./Search";
import { Selection } from "./Selection";
import { Waiting } from "./Waiting";
import { BoardProvider, BoardToasts, useBoard } from "./store";
import { warmTaskPanel, warmWhenIdle } from "./warm";
import { ViewStrip } from "./ViewStrip";
import styles from "./board.module.css";

/** The open task’s key, in the address bar, so the link is ready to paste.
    An open and a close are each a step the browser's Back can take; nothing
    else on the board is. A `quiet` write corrects the address in place: Back
    must not walk into a task that has gone. An older link names the task by
    its uuid, so a task the address already names by either takes no step.
    A comment the address points at, and `answer`, belonged to the link that
    opened the task, so every write takes them away, and taking only them
    takes no step. */
function writeAddress(task: Openable | null, quiet = false) {
  const url = new URL(window.location.href);
  const was = url.searchParams.get("task");
  const pointed = url.searchParams.has("comment") || url.searchParams.has("answer");
  url.searchParams.delete("comment");
  url.searchParams.delete("answer");
  if (task ? was === task.key || was === task.id : was === null) {
    if (pointed) window.history.replaceState(null, "", url.toString());
    return;
  }
  if (task) url.searchParams.set("task", task.key);
  else url.searchParams.delete("task");
  if (quiet) window.history.replaceState(null, "", url.toString());
  else window.history.pushState(null, "", url.toString());
}

/** Blurs the focused part of a drawer, so a box in it saves what it holds
    before the drawer changes or goes. */
function blurDrawer() {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest("[data-drawer-panel]")) focused.blur();
}

/** The comment a link points at, and which reading of the address asked. */
type Pointed = { taskId: string; commentId: string; n: number };

/** A link with `answer=1` asks for the answer box only while the task's run
    waits for an answer: a hand-over is not a question, and a question that
    was answered leaves a plain link. A link that points at a comment wins. */
function asksAnswer(
  runs: readonly { taskId: string; status: string; endedAt: string | null }[],
  taskId: string,
  answer: string | null,
  comment: string | null,
): boolean {
  return (
    answer === "1" &&
    !comment &&
    runs.some((run) => run.taskId === taskId && run.status === WAITS && !run.endedAt)
  );
}

export function BoardApp({
  initial,
  user,
  initialTask,
  initialComment = null,
  initialAnswer = false,
  initialView = null,
}: {
  initial: BoardData;
  user: SessionUser;
  /** What the query said: a task key, or the uuid an older link carries. */
  initialTask: string | null;
  /** The comment of that task the link points at. */
  initialComment?: string | null;
  /** The link asks for the answer box: `answer=1`. */
  initialAnswer?: boolean;
  /** The view the link names. One this project does not have is ignored. */
  initialView?: string | null;
}) {
  return (
    <BoardProvider initial={initial} user={user} initialView={initialView}>
      <BoardShell
        initialTask={initialTask}
        initialComment={initialComment}
        initialAnswer={initialAnswer}
      />
    </BoardProvider>
  );
}

/** What a press may land on without putting an open drawer away. */
const KEEPS_DRAWER = [
  "[data-drawer-panel]",
  "[data-task-id]",
  '[data-testid="roadmap-bar"]',
  '[data-testid="toast"]',
  /* The box a list's cell opens changes one row and leaves the drawer be. */
  "[data-cell-box]",
  /* Search opens over the drawer and leaves it open until a hit replaces it. */
  '[data-testid="search-button"]',
].join(", ");

/** The Card button, or Columns on a list. */
const CARD_BUTTON = '[data-testid="card-button"]';

/** The board inside its store. A component test draws it inside a store of its own. */
export function BoardShell({
  initialTask,
  initialComment = null,
  initialAnswer = false,
}: {
  initialTask: string | null;
  initialComment?: string | null;
  initialAnswer?: boolean;
}) {
  const { data, user, view, live, groupProperty, filters, lens, visibleTasks, setLens } =
    useBoard();
  /* A link to an archived task opens its panel, and the board behind it still
     does not draw the card. So the address is answered from both lists. */
  const [selected, setSelected] = useState<string | null>(
    () => taskByAddress([...data.tasks, ...data.archived], initialTask)?.id ?? null,
  );
  /* The comment a link points at, on the task it opened. The count tells one
     reading of the address from the next, so Back onto the same link points
     again. Read on the first paint too, so a task an agent is working on
     never opens on the Agent tab first. */
  const [pointed, setPointed] = useState<Pointed | null>(() =>
    selected && initialComment ? { taskId: selected, commentId: initialComment, n: 1 } : null,
  );
  /* The count never goes back, because the panel outlives every task it shows. */
  const pointings = useRef(1);
  /* The chip line and the two buttons above it are on two rows but are one
     control, so the row can hold its space open while somebody is choosing.
     Without it the first answer pushes the whole board down a line under the
     panel that is still open. */
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  /* The panels hold a place in one view's rules, so another view closes them:
     a jump from search left the panel open on the old place, and the next
     tick changed a different rule of the new view. */
  const [panelView, setPanelView] = useState(view?.id ?? null);
  if (panelView !== (view?.id ?? null)) {
    setPanelView(view?.id ?? null);
    setFilterOpen(false);
    setSortOpen(false);
  }
  /* One panel shows at a time: opening the card closes the task, and opening
     a task closes the card. */
  const [cardOpen, setCardOpen] = useState(false);
  /* The column the Columns drawer is changing, so the list lights its heading. */
  const [litColumn, setLitColumn] = useState<string | null>(null);
  /* The sidebar reads the open project's count from here, so it and the top
     bar never disagree. */
  const ownRuns = useMemo<OwnRun[]>(() => {
    const keys = new Map(data.tasks.map((t) => [t.id, t.key]));
    return data.runs
      .filter((run) => !run.endedAt && keys.has(run.taskId))
      .map((run) => ({ ...run, taskKey: keys.get(run.taskId) ?? null }));
  }, [data.tasks, data.runs]);
  const counts = waitingCount(data.tasks, data.runs);
  useOwnProject(data.project.id, counts.waiting, counts.handedOver, ownRuns);
  const homeInBar = useHomeInBar();

  /* One list for the bar and for a phone's menu, so the two never lead to
     different places. Settings keeps the view it was opened from. */
  const { id: barProject, releaseBy } = data.project;
  const viewId = view?.id ?? null;
  const projectLinks = useMemo<ProjectLink[]>(
    () => [
      {
        href: `/p/${barProject}/archived`,
        label: "Archived",
        title: "The tasks that are archived",
      },
      ...(releaseBy
        ? [
            {
              href: `/p/${barProject}/changelog`,
              label: "Changelog",
              title: "The options that shipped, and their tasks",
            },
          ]
        : []),
      {
        href: `/p/${barProject}/settings/properties${viewId ? `?from=${encodeURIComponent(viewId)}` : ""}`,
        label: "Settings",
        title: "Project settings",
      },
    ],
    [barProject, releaseBy, viewId],
  );
  const menuProject = useMemo(
    () => ({ name: data.project.name, links: projectLinks }),
    [data.project.name, projectLinks],
  );

  /* A task opened from the waiting list, or by a link that asks for it,
     opens to be answered: the question in view and the focus in the comment
     box, never the title. The count tells one pick from the next, so picking
     the same task again asks again. A link is read on the first paint, as a
     linked comment is, so the title never takes the focus first. */
  const [answering, setAnswering] = useState<{ taskId: string; n: number } | null>(() =>
    selected && asksAnswer(data.runs, selected, initialAnswer ? "1" : null, initialComment)
      ? { taskId: selected, n: 1 }
      : null,
  );
  const answerings = useRef(1);

  /* The task itself arrives, not its id, because the query carries the key a
     person reads on the card and only the task knows it. An archived task is
     carried light, so this asks for the two parts every one of them has. */
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const open = useCallback((task: Openable | null) => {
    /* Another task takes the panel's boxes away, and a removed box raises no
       blur. A parent line or a chip keeps the focus where it was, so blur
       the box first and let it save as a press outside would. A close is
       left alone: Escape has already told its box to save nothing. */
    if (task && task.id !== selectedRef.current) blurDrawer();
    if (task) setCardOpen(false);
    setSelected(task?.id ?? null);
    setAnswering(null);
    setPointed(null);
    writeAddress(task);
  }, []);

  /* What the palette offers as opened lately is this browser's own, written
     as a task opens, however it opened. */
  useEffect(() => {
    if (selected) saveRecent(data.project.id, selected);
  }, [selected, data.project.id]);

  const answer = useCallback((task: Openable) => {
    if (task.id !== selectedRef.current) blurDrawer();
    setCardOpen(false);
    setSelected(task.id);
    setPointed(null);
    setAnswering({ taskId: task.id, n: ++answerings.current });
    writeAddress(task);
  }, []);

  /* The bar whose tasks are open, on the view it was pressed on, and the task
     it opened last. Another view drops it without an effect to clear it. */
  const [bar, setBar] = useState<{ viewId: string; optionId: string; task: string | null } | null>(
    null,
  );
  const openBar = view?.kind === "roadmap" && bar?.viewId === view.id ? bar : null;
  const pressBar = useCallback(
    (optionId: string) => {
      if (!view) return;
      setCardOpen(false);
      setBar({ viewId: view.id, optionId, task: null });
      open(null);
    },
    [view, open],
  );
  const closeBar = useCallback(() => {
    const optionId = bar?.optionId;
    setBar(null);
    if (optionId) focusBar(optionId);
  }, [bar?.optionId]);
  const dropBar = useCallback(() => setBar(null), []);
  const openFromBar = useCallback(
    (task: Openable) => {
      setBar((was) => (was ? { ...was, task: task.id } : was));
      open(task);
    },
    [open],
  );

  // TaskPanel builds its loader from this, so a new function on every render
  // would make the panel reload — and reset — every time the board re-renders.
  const closePanel = useCallback(() => open(null), [open]);
  /* A task that is gone shuts the panel in place, so Back does not walk into it. */
  const gonePanel = useCallback(() => {
    setSelected(null);
    setAnswering(null);
    setPointed(null);
    writeAddress(null, true);
  }, []);
  /* A drawer that shuts by its own ✕ or Escape hands the focus back to the
     button that opened it, so the keyboard does not land on the page. */
  const cardOpener = useRef<HTMLElement | null>(null);
  const closeCard = useCallback(() => {
    setCardOpen(false);
    const opener = cardOpener.current;
    const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>(CARD_BUTTON);
    back?.focus();
  }, []);
  const pressCard = useCallback(() => {
    if (cardOpen) return setCardOpen(false);
    const active = document.activeElement;
    cardOpener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    open(null);
    setBar(null);
    setCardOpen(true);
  }, [cardOpen, open]);
  /* A roadmap draws no card, so another view kind puts the panel away. */
  const cardShown = cardOpen && view != null && drawsCards(view.kind);

  /* A task that another person removed must not keep the panel open. The board
     answers that here rather than in an effect, so the panel is never drawn one
     more time on a task that has already gone. An archived one is not removed:
     it keeps its panel, and its way back. */
  const removed =
    selected !== null &&
    !data.tasks.some((t) => t.id === selected) &&
    !data.archived.some((t) => t.id === selected);
  const openTask = removed ? null : selected;

  /* The address still names the task that went. Only the address bar is
     written here; what the panel shows was decided above. */
  useEffect(() => {
    if (removed) writeAddress(null, true);
  }, [removed]);

  /* Back and Forward land on an address an open or a close wrote, and the
     board answers it as a plain open, without a step of its own. The view is
     the board's and not the entry's: an entry written before a view switch
     still names the old one, so the address takes the open view back. */
  const tasksRef = useRef([data.tasks, data.archived] as const);
  tasksRef.current = [data.tasks, data.archived];
  const runsRef = useRef(data.runs);
  runsRef.current = data.runs;
  const viewRef = useRef(view?.id ?? null);
  viewRef.current = view?.id ?? null;
  const projectId = data.project.id;
  /* A step takes the panel's boxes away, so each is blurred first and saves
     what it holds; the value boxes have no leave of their own to ask for it. */
  useBlurOnStep();
  useEffect(() => {
    /* `stepped` is a popstate; without it this is the mount. A board that
       Back brings in from another page is drawn from Next's cache, with the
       task its first load named, so the address is read again here too. */
    function answerAddress(stepped: boolean) {
      const url = new URL(window.location.href);
      /* A step back to another page, another board too, is still a popstate
         this board hears before it goes. That entry is not this board's to
         read or to write. */
      if (url.pathname !== `/p/${projectId}`) return;
      const address = url.searchParams.get("task");
      const [tasks, archived] = tasksRef.current;
      const task = address ? taskByAddress([...tasks, ...archived], address) : null;
      const comment = task ? url.searchParams.get("comment") : null;
      const answers =
        !!task && asksAnswer(runsRef.current, task.id, url.searchParams.get("answer"), comment);
      if (stepped || task) {
        if (task) setCardOpen(false);
        setSelected(task?.id ?? null);
        /* As with a comment: the first paint already asked, a step asks anew. */
        const a = ++answerings.current;
        setAnswering((was) =>
          !task || !answers
            ? null
            : !stepped && was?.taskId === task.id
              ? was
              : { taskId: task.id, n: a },
        );
        const n = ++pointings.current;
        /* The first paint already read this address; reading it again here
           would point twice. A step reads it anew. */
        setPointed((was) =>
          !task || !comment
            ? null
            : !stepped && was?.taskId === task.id && was.commentId === comment
              ? was
              : { taskId: task.id, commentId: comment, n },
        );
      }
      if (address && !task) url.searchParams.delete("task");
      if (!task) {
        url.searchParams.delete("comment");
        url.searchParams.delete("answer");
      }
      const viewId = viewRef.current;
      if (stepped && viewId) url.searchParams.set("view", viewId);
      if (url.href !== window.location.href) window.history.replaceState(null, "", url.toString());
    }
    answerAddress(false);
    const onPopState = () => answerAddress(true);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [projectId]);

  useEffect(() => warmWhenIdle(), []);

  /* A drawer lies over the board, and the board makes room past its end. */
  const drawer = openTask !== null || openBar !== null || cardShown;

  /* A press outside a drawer puts it away, as a press outside a menu does.
     A card, a row and a bar are not outside: pressing one opens it in the
     drawer instead. A toast is not either, because its button answers the
     drawer's own work. */
  useEffect(() => {
    if (!drawer) return;
    function onPointerDown(event: PointerEvent) {
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target || target.closest(KEEPS_DRAWER)) return;
      /* The close unmounts the drawer before the press moves the focus, and
         a removed box raises no blur, so what it was typing was lost. Blur it
         first: each box's own onBlur sends what it owes. */
      blurDrawer();
      /* A press on the button of the card drawer that is shown is that
         button's own: the click that follows shuts it. Shut here, the click
         would find it shut and open it again. */
      if (cardShown && target.closest(CARD_BUTTON)) return;
      setCardOpen(false);
      setBar(null);
      open(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [drawer, cardShown, open]);

  return (
    <div className={styles.shell} data-drawer={drawer ? "true" : undefined}>
      <div className={styles.main}>
        {/* The bar itself is named, so a test that measures what hangs out
            of it holds the bar and not whatever the mark sits in. */}
        <header className={styles.top} data-testid="top-bar">
          {/* The bar reads as the one on every project page: the project, then
              quiet words at the end. The sidebar leads Home, and where none is
              drawn the Ushabti mark does. The name is plain words: the sidebar
              is the way to another project. On a phone the mark opens it, as a
              sheet. */}
          {homeInBar && (
            <>
              <AppHome word={false} />
              <AppSep />
            </>
          )}
          <SidebarMark
            className={styles.barMark}
            name={
              <h1 className={styles.crumbName} data-testid="board-crumb">
                {data.project.name}
              </h1>
            }
          >
            <ProjectMark
              projectKey={data.project.key}
              color={data.project.color}
              data-testid="board-mark"
            />
          </SidebarMark>
          {/* The view is not named here: the strip under the bar already
              names it, on the pill that is lit. */}
          <div className={styles.spacer} />
          {/* What is picked belongs to no view either, so it stands beside the
              search box and not in the strip. It is here only while something
              is picked. It is told whether a drawer is open, because Escape
              puts away one thing and the drawer is the nearer one. */}
          <Selection drawerOpen={drawer} />
          {/* The questions are the project's too, so the count stands beside
              the box and not in the strip. It is drawn only while one waits. */}
          <Waiting onAnswer={answer} />
          {/* Search reaches the whole project, so its button sits above the
              view strip rather than in it, beside the things that belong to
              no view. */}
          <Search onOpenTask={open} />
          <Listening />
          {/* A dot alone said nothing to a newcomer. It carries its word for a
              screen reader always, and on a wide screen for everybody. */}
          <span
            className={styles.live}
            title={live ? "Live: changes from others arrive by themselves" : "Not live right now"}
          >
            <span
              className={live ? styles.liveDot : styles.liveDotOff}
              data-testid={live ? "live-dot" : "live-dot-off"}
            />
            <span className={styles.liveWord}>{live ? "Live" : "Offline"}</span>
          </span>
          {/* The project's pages off the board. A 26 px ⚙ was the only route
              to settings, and the only pictograph in an otherwise geometric
              set. With releases off the changelog is not found, so no link
              leads to it. On a phone they leave the bar by CSS, so the first
              paint is right, and the menu under the picture draws them. */}
          <div className={styles.barActions}>
            {projectLinks.map((link) => (
              <AppAction
                key={link.label}
                className={styles.iconLink}
                href={link.href}
                title={link.title}
              >
                {link.label}
              </AppAction>
            ))}
          </div>
          <UserMenu user={user} project={menuProject} />
        </header>

        <ViewStrip
          filterOpen={filterOpen}
          setFilterOpen={setFilterOpen}
          sortOpen={sortOpen}
          setSortOpen={setSortOpen}
          cardOpen={cardShown}
          onCard={pressCard}
        />
        <FilterChips
          panelOpen={filterOpen || sortOpen}
          onSort={view?.kind === "board" ? () => setSortOpen(true) : undefined}
        />
        {/* The same tasks, drawn three ways. Everything above and below this line
            is the view's, whichever shape it takes. A list, a timeline and a
            roadmap come in chunks of their own; one picked before its chunk is
            here waits under this line rather than blanking the page. */}
        {/* The one main landmark, and it lays nothing out: each canvas sits in
            the column as it always has. */}
        {/* A card under the pointer or the focus is about to be opened, so
            the panel's chunk is fetched then if the idle board has not. */}
        <main className={styles.canvasMain} onPointerOver={warmTaskPanel} onFocus={warmTaskPanel}>
          <Suspense fallback={null}>
            {view?.kind === "list" ? (
              <ListCanvas
                selectedTaskId={openTask}
                onOpenTask={open}
                litColumnId={cardShown && !openTask ? litColumn : null}
              />
            ) : view?.kind === "timeline" ? (
              <TimelineCanvas selectedTaskId={openTask} onOpenTask={open} />
            ) : view?.kind === "roadmap" ? (
              <RoadmapCanvas openOptionId={openBar?.optionId ?? null} onOpenOption={pressBar} />
            ) : (
              <BoardCanvas selectedTaskId={openTask} onOpenTask={open} />
            )}
          </Suspense>
        </main>

        {/* The project has tasks; this view is hiding all of them. Saying so
            is the difference between a filter and a board that looks broken. */}
        {data.tasks.length > 0 && visibleTasks.length === 0 && (
          <div className={styles.filterBlank}>
            <div className={styles.filterBlankInner}>
              <span>
                No task passes {filters.rules.length === 1 ? "the filter" : "all the filters"}.
              </span>
              {/* Only the rules this person added. A rule of the view belongs
                  to the whole board, and it goes through the question its own
                  chip asks rather than through a button on an empty screen. */}
              {lens.rules.length > 0 && (
                <button className={styles.ghost} onClick={() => void setLens([])}>
                  Clear {lens.rules.length === 1 ? "your filter" : "your filters"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* A roadmap says what it needs in its own blank, and a list under
            its own way in. */}
        {data.tasks.length === 0 && view?.kind === "board" && (
          <div className={styles.firstHint}>
            <div className={styles.firstHintInner}>
              The columns come from a property called <b>{groupProperty?.name ?? "Status"}</b>. So
              do Priority, Assignee and the rest — every field on a task is yours to rename or
              delete in <Link href={`/p/${data.project.id}/settings/properties`}>Settings</Link>.
            </div>
          </div>
        )}
      </div>

      {cardShown &&
        !openTask &&
        (view?.kind === "list" ? (
          <ColumnsPanel key={view.id} onClose={closeCard} onLit={setLitColumn} />
        ) : (
          <CardPanel onClose={closeCard} />
        ))}

      {openTask && (
        <TaskPanel
          taskId={openTask}
          onClose={closePanel}
          onGone={gonePanel}
          onOpenTask={open}
          answer={answering?.taskId === openTask ? answering.n : 0}
          pointAt={pointed?.taskId === openTask ? { id: pointed.commentId, n: pointed.n } : null}
        />
      )}

      {/* A task opened from a bar takes the panel's place; closing it brings
          the bar's list back. */}
      {openBar && !openTask && (
        <RoadmapPanel
          optionId={openBar.optionId}
          backTo={openBar.task}
          onClose={closeBar}
          onGone={dropBar}
          onOpenTask={openFromBar}
        />
      )}

      <BoardToasts />
    </div>
  );
}
