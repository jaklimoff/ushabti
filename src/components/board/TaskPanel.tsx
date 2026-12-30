"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { copyText } from "@/lib/clipboard";
import { clampPanelWidth, PANEL_MIN_WIDTH } from "@/lib/board";
import { cardAccent } from "@/lib/card-view";
import { WAITS } from "@/lib/filters";
import { questionComment } from "@/lib/question";
import { isWaiting } from "@/lib/run-state";
import { checklistField, editingSaid } from "@/lib/presence";
import { trackWrites } from "@/lib/writes";
import { backoff } from "@/lib/reopen";
import type { AgentRunDTO, TaskDTO, TaskDetailDTO, TaskValue } from "@/lib/types";
import { Avatar } from "@/components/ui/Avatar";
import { Button, IconButton } from "@/components/ui/Button";
import { useMenu } from "@/components/ui/useMenu";
import { PropertyControl } from "./controls/PropertyControl";
import { isTyping } from "./keys";
import { leaveRoom, makeRoom, showBeside } from "./card-in-view";
import { useKeyLinks } from "./key-links";
import { FilesStrip } from "./FilesStrip";
import { withRemoved } from "@/lib/removed-file";
import { useImageViewer } from "./useImageViewer";
import { useBoard, useCardLook, usePresence } from "./store";
import boardStyles from "./board.module.css";
import styles from "./panel.module.css";
import { hasOptions } from "@/lib/types";
import { useStable } from "@/components/ui/useStable";
import { changeAsked, droppedBy, isShown, withoutHidden } from "@/lib/when";
import { ConfirmRow } from "@/components/ui/ConfirmRow";
import { useVersions, type PutBackAnswer } from "./DescriptionChanges";
import type { DescriptionVersionDTO } from "@/lib/description-versions";
import { concerns, REMOTE_CHANGE, type RemoteChange } from "@/lib/board-live";
import type { Counted, PanelProject, Saved } from "./panel/shared";
import { HeadRun } from "./panel/HeadRun";
import { type PanelTab, PanelTabs } from "./panel/PanelTabs";
import { useBringTabs } from "./panel/tab-row";
import { type LinkWay, LINK_LISTS, type PanelLinks, Links } from "./panel/Links";
import { AgentRunBlock } from "./panel/AgentRun";
import { ActivityFeed } from "./panel/ActivityFeed";
import { PastRuns } from "./panel/PastRuns";
import { ArchivedAgo, TaskStamp } from "./panel/TaskStamp";
import { TitleField } from "./panel/TitleField";
import { Description } from "./panel/Description";
import { Checklist } from "./panel/Checklist";
import { Comments } from "./panel/Comments";
import { errorText } from "@/lib/error-text";

/** One person's answer about their own screen, kept in their own browser. */
const WIDTH_KEY = "ushabti:panel-width";

/**
 * The tab a task opens on. While an agent works — running or paused — the work
 * is what somebody opens the task to see. A run that waits asked a question or
 * handed the task on, and both of those are read in the comments. The board
 * carries only open runs, so no run here means nobody is working.
 */
function openingTab(run: AgentRunDTO | null): PanelTab {
  return run && !isWaiting(run.status) ? "agent" : "comments";
}

export function TaskPanel({
  taskId,
  onClose,
  onGone = onClose,
  onOpenTask,
  answer = 0,
  pointAt = null,
}: {
  taskId: string;
  onClose: () => void;
  /** The panel shuts because its task is gone: no step Back could take again. */
  onGone?: () => void;
  /** The board's own way to open a task, which search uses too. */
  onOpenTask: (task: { id: string; key: string }) => void;
  /**
   * Above zero when the task was opened from the waiting list, to answer an
   * agent. A new number is a new pick, and each pick asks for the comment
   * box once.
   */
  answer?: number;
  /**
   * The comment a link points at. A new number is a new reading of the
   * address, and each one opens Comments and marks the comment once.
   */
  pointAt?: { id: string; n: number } | null;
}) {
  const {
    data,
    user,
    cardItems,
    setValue,
    deleteTask,
    archiveTask,
    restoreTask,
    addOption,
    syncTaskCounts,
    controlRun,
    runOf,
    notify,
    refresh,
    wrote,
  } = useBoard();
  const { faces, inField, editing } = usePresence(taskId);
  /* A key in the words below opens its task. An archived task still has a
     panel, so the archive answers a key as the board does. */
  const links = useKeyLinks(onOpenTask);
  /*
   * What the last read answered, and the task it was asked about. Only a
   * different task clears what is on screen, and holding the two together is
   * how: an answer about the task before this one simply does not match, so
   * there is nothing to reset afterwards. Nothing unmounts either, which is
   * what keeps the note somebody is part-way through writing in the comment
   * box when a new `load` arrives.
   */
  const [loaded, setLoaded] = useState<{ taskId: string; task: TaskDetailDTO | null } | null>(null);
  const detail = loaded?.taskId === taskId ? loaded.task : null;
  /* Every task this panel draws a line of: itself and each it links to. */
  const drawn = useMemo(
    () => [
      taskId,
      ...(detail
        ? [
            ...detail.links.blockedBy,
            ...detail.links.blocks,
            ...(detail.parent ? [detail.parent] : []),
            ...detail.children,
            ...detail.pointedBy.flatMap((p) => p.tasks),
          ].map((t) => t.id)
        : []),
    ],
    [taskId, detail],
  );
  /*
   * The tab is picked once, when a task opens, and belongs to that task. A
   * board read that moves the run on must not move the person off the tab they
   * chose, so the run is asked only here and never again while the task stays
   * open. Another task opening is the one thing that asks again.
   */
  const [picked, setPicked] = useState(() => ({
    taskId,
    tab: pointAt || answer > 0 ? ("comments" as const) : openingTab(runOf(taskId)),
  }));
  if (picked.taskId !== taskId) setPicked({ taskId, tab: openingTab(runOf(taskId)) });
  const tab = picked.taskId === taskId ? picked.tab : openingTab(runOf(taskId));
  const setTab = (next: PanelTab) => {
    setPicked({ taskId, tab: next });
    /* The mark was for the moment the link opened; coming back to the tab
       does not mark again, nor move the panel. */
    setMarked(null);
    setPlacing(null);
  };
  /* `still`: the act of going to the question places it, so the comment
     does not scroll itself. */
  const [marked, setMarked] = useState<{ id: string; n: number; still?: boolean } | null>(null);
  /*
   * Going to the question: the one act every way to it asks for, the
   * waiting list, a link with `answer=1` and the head strip. It opens
   * Comments, owes the comment box the focus until it has it, and once the
   * comments are here marks the question and brings it and the box into view.
   */
  const [answered, setAnswered] = useState(0);
  const [owed, setOwed] = useState(false);
  const [going, setGoing] = useState<{ taskId: string; n: number } | null>(null);
  const [placing, setPlacing] = useState<{
    taskId: string;
    n: number;
    questionId: string | null;
  } | null>(null);
  /* The count only grows, so each act is told from the one before. */
  const acts = useRef(0);
  const goAnswer = () => {
    acts.current += 1;
    setPicked({ taskId, tab: "comments" });
    setOwed(true);
    setMarked(null);
    setGoing({ taskId, n: acts.current });
  };
  if (answer !== answered) {
    setAnswered(answer);
    if (answer > 0) goAnswer();
    else setOwed(false);
  }
  /* A link to a comment opens on Comments even while an agent works: the
     comment is what it was sent for. The comment is looked for once the
     task's comments are here, and the answer belongs to the reading that
     asked, so a later task never answers an older link. */
  const [pointRead, setPointRead] = useState(0);
  const [seeking, setSeeking] = useState<{ taskId: string; id: string; n: number } | null>(null);
  if (pointAt && pointAt.n !== pointRead) {
    setPointRead(pointAt.n);
    setPicked({ taskId, tab: "comments" });
    setSeeking({ taskId, id: pointAt.id, n: pointAt.n });
  }
  /* The question is the newest comment of the agent that waits which begins
     with the run's step. With none, the box alone comes into view. */
  if (going && (detail || going.taskId !== taskId)) {
    setGoing(null);
    if (going.taskId === taskId && detail) {
      const asker = runOf(taskId) ?? detail.run;
      const question = asker?.status === WAITS ? questionComment(asker, detail.comments) : null;
      setPlacing({ taskId, n: going.n, questionId: question?.id ?? null });
      setMarked(question ? { id: question.id, n: going.n, still: true } : null);
    }
  }
  /* The reading whose comment is gone, said once. */
  const [missing, setMissing] = useState(0);
  if (seeking && (detail || seeking.taskId !== taskId)) {
    setSeeking(null);
    if (seeking.taskId === taskId && detail) {
      if (detail.comments.some((c) => c.id === seeking.id)) setMarked(seeking);
      else setMissing(seeking.n);
    }
  }
  useEffect(() => {
    if (missing > 0) notify("That comment was deleted.", "info");
  }, [missing, notify]);
  /* The names the fields and the tabs point at. One stem for the panel, so an
     id never has to be made inside a loop. */
  const ids = useId();
  const bringTabs = useBringTabs(ids, taskId);
  const [menuOpen, setMenuOpen] = useState(false);
  /* Which list is taking a key, and on which task. A task with no links draws
     nothing here at all, so the way in is the menu — the panel stays as quiet
     at rest as it was before links existed.
     The task is held beside the answer rather than cleared in an effect: the
     panel does not unmount when somebody opens another task, and a box left
     open on the task before this one would be asking about nothing. */
  const [linking, setLinking] = useState<{ taskId: string; way: LinkWay } | null>(null);
  const addingLink = linking?.taskId === taskId ? linking.way : null;
  const taskMenu = useMenu(menuOpen, setMenuOpen);
  /*
   * An archived task has no card, and its panel still opens: a link and a
   * search hit both end here. The board carries every task either way — a card
   * in `tasks`, or the lighter row in `archived` that holds the key and the
   * title.
   *
   * So the panel asks the board first and the answer it fetched second. The
   * board is the part the stream keeps fresh, which settles both halves of
   * this at once: the head is drawn before the first fetch lands, and a task
   * somebody else archives — or puts back — says so within a beat, without
   * waiting for a second read. The detail keeps what only it carries: the
   * values, the checklist, the comments, the activity and the run.
   *
   * The other reading was to reload the detail on every broadcast and go on
   * drawing the archived row from it. That leaves two answers to one question,
   * and the row then waits for a read that the rule below may drop.
   */
  const liveTask = data.tasks.find((t) => t.id === taskId) ?? null;
  const archivedRow = data.archived.find((t) => t.id === taskId) ?? null;

  /* A whole card-shaped task, for the things that need one. */
  const boardTask: TaskDTO | null = liveTask ?? detail;

  const shown = useMemo(() => {
    const row = liveTask ?? archivedRow ?? detail;
    if (!row) return null;
    return {
      key: row.key,
      title: row.title,
      /* An archived row carries no values and no description. The detail
         does. */
      description: liveTask?.description ?? detail?.description ?? "",
      values: boardTask?.values ?? {},
      archivedAt: row.archivedAt ?? null,
    };
  }, [archivedRow, boardTask, detail, liveTask]);

  /* The task's files, each with the line it reads as once the board removed
     it. The box, the page and the strip all read this one list. */
  const files = useMemo(
    () => withRemoved(detail?.attachments ?? [], shown?.archivedAt ?? null, data.project.timeZone),
    [detail?.attachments, shown?.archivedAt, data.project.timeZone],
  );

  /* An image of this task opens over the page, in the order the panel draws them. */
  const viewer = useImageViewer(
    taskId,
    shown?.description ?? "",
    detail?.comments,
    detail?.attachments,
  );

  /*
   * Every write this panel makes, watched until it is answered, exactly as the
   * board watches its own. A read of the task that crosses one answers with the
   * task as it may have been before the write, and drawing that quietly undoes
   * the value somebody just picked. Every change anybody makes starts such a
   * read here. A read dropped for a write is asked again once no write is out.
   *
   * One rule, two subjects: the panel writes some things itself and hands the
   * rest to the store, and a read that crosses either of them is as stale. So
   * every write the panel starts goes through `counted`.
   *
   * The store keeps watch of its own, for its own read of the board. Two
   * watches for two reads is the smaller answer: one would drop a read for a
   * write it cannot see, and a read dropped for a write that did not touch it
   * is a read lost for nothing.
   */
  const loadRef = useRef<() => Promise<void>>(async () => {});
  const [writes] = useState(() => trackWrites(() => void loadRef.current()));
  const counted = useCallback(
    <T,>(write: () => Promise<T>): Promise<T> => {
      const answered = writes.begin();
      return write().finally(answered);
    },
    [writes],
  );

  /*
   * A write the panel sends straight to a route, past the store. The board
   * draws some of it too — a title, a count of comments or of checklist
   * items — so the store watches it as well as the panel.
   */
  const direct = useCallback(
    <T,>(write: () => Promise<T>): Promise<T> => counted(write).finally(wrote()),
    [counted, wrote],
  );

  /*
   * The task the last read was started for. The panel stays where it is when
   * somebody opens another task, so a slow read of the one before it is still
   * on its way when the new one lands. Its answer is about a task nobody is
   * looking at any more: put away, it leaves the panel with nothing to draw
   * and no reason to read again. The counter above cannot see this, because
   * opening another task is not a write.
   */
  const asked = useRef(taskId);
  /* The task on screen, set as the panel draws. A write of the task before it
     ends by reading that task again, and that read must not take the slot the
     task on screen asked for. */
  const showing = useRef(taskId);
  showing.current = taskId;

  /* The read is something outside React, so what comes back from it is put on
     screen in the promise’s own callback rather than in the line that started
     the read. The effect below only asks; this is where the answer lands. */
  /*
   * A read that failed for any reason but a task that is gone is owed, as
   * the board's own is: the panel keeps what it drew, and the box somebody is
   * typing in, and asks again after a wait that grows. Only a task that is
   * not there shuts the panel. A first read that failed has drawn nothing
   * below the head, so `failed` says so there and offers to try again.
   */
  const [failed, setFailed] = useState<string | null>(null);
  const shownFor = useRef<string | null>(null);
  const retryRead = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number }>({
    timer: null,
    attempt: 0,
  });
  const stopOwing = useCallback(() => {
    if (retryRead.current.timer) clearTimeout(retryRead.current.timer);
    retryRead.current = { timer: null, attempt: 0 };
  }, []);
  /* Another task, or no panel: nothing is owed to the one before. */
  useEffect(() => stopOwing, [stopOwing, taskId]);
  /* A closed panel keeps no say over the screen: a read it sent may answer
     after the next panel opened, and its 404 must not shut that one. */
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(() => {
    /* A task that was left asks no read: the board's own read still brings
       its card the checklist and comment counts. */
    if (showing.current !== taskId) return refresh();
    const reading = writes.reading();
    asked.current = taskId;
    if (retryRead.current.timer) clearTimeout(retryRead.current.timer);
    retryRead.current.timer = null;
    return api
      .get<{ task: TaskDetailDTO | null }>(`/api/tasks/${taskId}`)
      .then((res) => {
        const counts = res.task && {
          checklistTotal: res.task.checklist.length,
          checklistDone: res.task.checklist.filter((c) => c.done).length,
          commentCount: res.task.comments.length,
        };
        /* The panel closed or moved on while the read was out, as it does
           when somebody ticks an item and closes at once. The tab skips its
           own echo, so the card hears the new count only here. The answer
           changes nothing else: it opens, closes and says nothing. */
        if (!mounted.current || showing.current !== taskId) {
          if (counts && writes.clean(reading)) syncTaskCounts(taskId, counts);
          return;
        }
        if (asked.current !== taskId || !writes.keep(reading)) return;
        retryRead.current.attempt = 0;
        setFailed(null);
        setLoaded({ taskId, task: res.task });
        if (!res.task || !counts) {
          onGone();
          return;
        }
        shownFor.current = taskId;
        syncTaskCounts(taskId, counts);
      })
      .catch((err) => {
        /* A read that was overtaken must not close the panel either: the task
           it failed on is not the one on screen. */
        if (!mounted.current || asked.current !== taskId || showing.current !== taskId) return;
        /* The session ran out. The board's read sends the person to sign in
           and back to this task, so closing the panel would lose the task
           from the way back. */
        if (err instanceof ApiError && err.status === 401) return void refresh();
        /* The task was deleted, or this person may no longer see it. */
        if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
          onGone();
          return;
        }
        /* A newer read is out, and it answers for this one. */
        if (!writes.newest(reading)) return;
        if (shownFor.current !== taskId) {
          setFailed(taskId);
          return;
        }
        if (retryRead.current.timer) return;
        if (retryRead.current.attempt === 0) notify("This task could not be read. Trying again.");
        retryRead.current.timer = setTimeout(() => {
          retryRead.current.timer = null;
          void loadRef.current();
        }, backoff(retryRead.current.attempt));
        retryRead.current.attempt += 1;
      });
  }, [notify, onGone, refresh, syncTaskCounts, taskId, writes]);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  /* A write of this panel’s own ends by reading the task again. Only the
     newest read lands, so the read a broadcast started before it is dropped
     rather than landing on top of it. */
  const reload = load;

  /* A field somebody typed in sends the text it started from, and the
     write goes straight to the route rather than through the store: the
     store turns every refusal into a toast, and a refused text save has to
     come back here, to the field, which asks in place what to do. The field
     keeps its words on screen until this answers, so nothing flickers back
     while the board is read again. */
  const patch = useCallback(
    async (
      fields: { title?: string; description?: string },
      base: { title?: string; description?: string },
    ): Promise<Saved> => {
      /* The store watches it too. A board read that crossed this save would
         otherwise put the old words back on the card and in the field, and
         the next edit would start from them. */
      let answer: Saved = "saved";
      try {
        await direct(() =>
          api.patch(`/api/tasks/${taskId}`, {
            ...fields,
            baseTitle: base.title,
            baseDescription: base.description,
          }),
        );
      } catch (err) {
        answer = err instanceof ApiError && err.status === 409 ? "changed" : "failed";
        if (answer === "failed") notify(errorText(err, "The change did not save."));
      }
      /* Either way the field needs the saved text: the new one to show, or the
         one somebody else wrote to show beside these words. */
      await Promise.all([reload(), refresh()]);
      return answer;
    },
    [direct, notify, refresh, reload, taskId],
  );

  /* The versions the Activity tab opened, kept while the panel is on this
     task, so a tab switched away and back does not read them again. */
  const versions = useVersions(taskId);

  /* A put-back is a description write like any other: it sends the text it
     started from, so it cannot land on an edit it did not see, and it goes
     past the store so that both watches see it. */
  const putBack = useCallback(
    async (version: DescriptionVersionDTO, current: string): Promise<PutBackAnswer> => {
      let answer: PutBackAnswer = "saved";
      try {
        await direct(() =>
          api.patch(`/api/tasks/${taskId}`, {
            description: version.before,
            baseDescription: current,
            restoredFrom: version.id,
          }),
        );
      } catch (err) {
        answer = err instanceof ApiError && err.status === 409 ? "changed" : "failed";
        notify(
          answer === "changed"
            ? "The description changed meanwhile, so nothing was put back."
            : errorText(err, "The description was not put back."),
        );
      }
      await Promise.all([reload(), refresh()]);
      return answer;
    },
    [direct, notify, refresh, reload, taskId],
  );

  /* Who wrote a field last, if the feed says and it was not me. A checklist
     item has no line of its own, so only the title and the description ask. */
  const wroteLast = (kind: "title" | "description") => {
    const line = detail?.activity.find((entry) => entry.kind === kind);
    return line?.actor && line.actor.id !== user.id ? line.actor.name : null;
  };

  const makeOption = useCallback(
    (propertyId: string, name: string) => counted(() => addOption(propertyId, name)),
    [addOption, counted],
  );

  /*
   * The store draws a new value on the card at once. An archived task has no
   * card, and its values are drawn from this read, so the panel patches the
   * same answer here. Reading the task again instead would leave the old
   * value on screen for the whole round trip, which is the fault in miniature.
   */
  const writeValue = useCallback(
    async (propertyId: string, value: TaskValue) => {
      setLoaded((current) =>
        current?.taskId === taskId && current.task
          ? {
              ...current,
              task: {
                ...current.task,
                values: withoutHidden(
                  { ...current.task.values, [propertyId]: value },
                  data.properties,
                ),
              },
            }
          : current,
      );
      await counted(() => setValue(taskId, propertyId, value));
      /* Read either way, after the write is answered. A saved write logged a
         line, and what it dropped, and the stream does not ring this tab for
         its own write. A refused one left this copy wrong: the store puts the
         board right, and on an archived task this copy is the only one. */
      await reload();
    },
    [counted, data.properties, reload, setValue, taskId],
  );

  /* A value that hides others asks first, in its own row, with the names.
     It belongs to one task: another one opening throws it away. */
  const [asking, setAsking] = useState<{
    taskId: string;
    propertyId: string;
    value: TaskValue;
    question: string;
  } | null>(null);
  const askingHere = asking?.taskId === taskId ? asking : null;

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    /* A ring that names a task this panel does not draw changes nothing on it. */
    const handler = (event: Event) => {
      const said = (event as CustomEvent<RemoteChange | undefined>).detail;
      if (concerns(said?.taskIds, drawn)) void load();
    };
    window.addEventListener(REMOTE_CHANGE, handler);
    return () => window.removeEventListener(REMOTE_CHANGE, handler);
  }, [load, drawn]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      /* A question in the panel answers its own Escape, and the panel stays. */
      if (event.key !== "Escape" || event.defaultPrevented || isTyping(event.target)) return;
      /* The key is answered: the picks behind the panel stay for the next one. */
      event.preventDefault();
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /* The task key is its address: the panel writes the open task into the
     query, so the address bar already holds the link a person wants to paste
     into a chat. This copies that same shape from wherever the board is
     served, so a link made behind a proxy still points at the proxy. */
  /* A follow moves only the reader's Inbox, so the answer is drawn here and
     nothing on the board reads it. The task is held with the answer, so one
     that lands after another task opened changes nothing. */
  const follow = useCallback(
    async (on: boolean) => {
      const path = `/api/tasks/${taskId}/follow`;
      try {
        await direct(() => (on ? api.post(path, {}) : api.del(path)));
        setLoaded((was) =>
          was?.taskId === taskId && was.task
            ? { taskId, task: { ...was.task, following: on } }
            : was,
        );
      } catch (err) {
        notify(errorText(err, "The follow did not save."));
      }
    },
    [direct, notify, taskId],
  );

  /* With a comment, the link opens the task at it. */
  const copyLink = useCallback(
    async (commentId?: string) => {
      const comment = commentId ? `&comment=${encodeURIComponent(commentId)}` : "";
      const link = `${window.location.origin}/p/${data.project.id}?task=${shown?.key ?? taskId}${comment}`;
      if (await copyText(link)) notify("Link copied", "info");
      else notify("The link did not copy. The address bar holds it.");
    },
    [data.project.id, notify, shown, taskId],
  );

  /* The comments, the activity and the description are memo, and each prop
     they take holds still while their task does, so a board read about
     another task, or a face on another task, draws none of them again. */
  const stillReload = useStable(reload);
  const stillCounted = useStable(counted) as Counted;
  const stillDirect = useStable(direct) as Counted;
  const stillNotify = useStable(notify);
  const stillCopyLink = useStable((commentId: string) => copyLink(commentId));
  const stillPutBack = useStable(putBack);
  const commitDescription = useStable((description: string, base: string) =>
    patch({ description }, { description: base }),
  );
  const answerFocused = useStable(() => setOwed(false));
  /* The members without the lease an agent's stream moves every ping. */
  const look = useCardLook();
  const panelProject = useMemo<PanelProject>(
    () => ({ id: data.project.id, name: data.project.name, role: data.project.role }),
    [data.project.id, data.project.name, data.project.role],
  );

  /* The band takes the colour the card wears: its edge stripe, or the first
     colour the card view puts on it. The panel and the card it came from are
     one thing, so they read the same colour out of the same place. */
  const accent = useMemo(
    () =>
      (boardTask ? cardAccent(cardItems, boardTask, data.members, data.former) : null) ??
      "var(--faint-3)",
    [boardTask, cardItems, data.members, data.former],
  );

  /* How wide the panel is lives on the element and never in state: a render
     for every pointer move would draw the comments, the description and the
     run log again, forty times a second. */
  const panelRef = useRef<HTMLElement>(null);
  const gripRef = useRef<HTMLDivElement>(null);

  const widen = useCallback((px: number) => {
    const panel = panelRef.current;
    if (!panel) return 0;
    const width = clampPanelWidth(px, window.innerWidth);
    panel.style.setProperty("--panel-w", `${width}px`);
    makeRoom(panel, width);
    gripRef.current?.setAttribute("aria-valuenow", String(width));
    /* The widest the window allows: asking for the window itself gets it. */
    gripRef.current?.setAttribute(
      "aria-valuemax",
      String(clampPanelWidth(window.innerWidth, window.innerWidth)),
    );
    return width;
  }, []);

  /* The width is one person's answer to their own screen, so it is kept in
     their browser and not on the board everybody shares. */
  const remember = useCallback((width: number) => {
    try {
      window.localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      /* private mode */
    }
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(WIDTH_KEY);
    } catch {
      /* private mode */
    }
    /* No answer means the width the stylesheet gives it, which still has to
       pass the window it opened in. */
    widen(Number(saved) || panel.getBoundingClientRect().width);

    const onResize = () => widen(panel.getBoundingClientRect().width);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [widen]);

  /* After the width above, which says how much of the board is left. It is
     asked here and not on the canvas, because a panel whose chunk came late
     has no width until now. The focus stays where the open put it. */
  useEffect(() => {
    if (panelRef.current) showBeside(panelRef.current, taskId);
  }, [taskId]);

  /* A layout effect, so it reads the board while the panel's room is there. */
  useLayoutEffect(() => {
    const shell = panelRef.current?.parentElement ?? null;
    return () => leaveRoom(shell);
  }, []);

  /* A drag that is under way, so a panel closed mid-drag still gives the
     page its text selection back. */
  const gripDrag = useRef<((keep: boolean) => void) | null>(null);
  useEffect(() => () => gripDrag.current?.(false), []);

  function onGripDown(event: React.PointerEvent<HTMLDivElement>) {
    const panel = panelRef.current;
    if (!panel || event.button !== 0) return;
    event.preventDefault();

    const grip = event.currentTarget;
    const startX = event.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    grip.setPointerCapture(event.pointerId);
    grip.dataset.dragging = "true";
    /* A drag over the panel would otherwise select every word it crosses. */
    document.body.style.userSelect = "none";

    /* The panel grows to the left, so the pointer moving left widens it. */
    const move = (e: PointerEvent) => widen(startWidth + (startX - e.clientX));
    /* A panel already gone has no width worth keeping. */
    const done = (keep = true) => {
      gripDrag.current = null;
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      delete grip.dataset.dragging;
      document.body.style.userSelect = "";
      if (keep) remember(panel.getBoundingClientRect().width);
    };
    grip.addEventListener("pointermove", move);
    const end = () => done();
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
    gripDrag.current = done;
  }

  /* The edge answers the arrow keys too, so the width is not a mouse-only
     setting. Shift takes the bigger step, as it does in every editor. */
  function onGripKey(event: React.KeyboardEvent<HTMLDivElement>) {
    const panel = panelRef.current;
    if (!panel) return;
    const way = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
    if (!way) return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 16;
    remember(widen(panel.getBoundingClientRect().width + way * step));
  }

  /*
   * The agent tab exists while a run does, and it stays for the record: a task
   * an agent worked on yesterday still answers "what did it do?". Deriving the
   * shown tab rather than resetting it in an effect keeps the choice in one
   * place.
   */
  const run = detail?.run ?? null;
  const pastRuns = detail?.pastRuns ?? [];
  const pastRunsTotal = detail?.pastRunsTotal ?? 0;
  /* The board knows an open run before the detail lands, so the tab a task
     opens on is drawn at once and not after a moment on Comments. */
  const anyRun = run ?? pastRuns[0] ?? runOf(taskId);
  const shownTab = tab === "agent" && !anyRun ? "comments" : tab;
  /* The open run the card's strip is drawn from, so the head and the card
     say the same thing; the detail answers until the board has it. */
  const headRun = runOf(taskId) ?? run;
  const headQuestion =
    headRun?.status === WAITS && detail
      ? (questionComment(headRun, detail.comments)?.body ?? null)
      : null;

  /* The board knows every task this panel can be opened on, so there is
     nothing left to wait for before the head is drawn. */
  if (!shown) return null;

  /* The first read failed, so there is nothing below the head to draw. */
  const unread =
    failed === taskId && !detail ? (
      <div className={styles.loading} role="alert" data-testid="panel-unread">
        <p className={styles.unreadSaid}>This task could not be loaded.</p>
        <Button
          variant="ghost"
          onClick={() => {
            setFailed(null);
            void load();
          }}
        >
          Try again
        </Button>
      </div>
    ) : null;

  const panelLinks: PanelLinks | null = detail
    ? {
        ...detail.links,
        parent: detail.parent ? [detail.parent] : [],
        children: detail.children,
      }
    : null;
  /* Links sit between the fields and the description, where "why is this not
     moving" belongs. A task with none offers them last instead, so the
     description still comes first. */
  const hasLinks =
    LINK_LISTS.some((way) => (panelLinks?.[way] ?? []).length > 0) ||
    (detail?.pointedBy.length ?? 0) > 0;
  /* Its own state — what is typed, and the line a refusal left — belongs to
     one task, so the key throws it away when another one opens. */
  const linksBlock = (
    <Links
      key={taskId}
      taskId={taskId}
      links={panelLinks}
      pointedBy={detail?.pointedBy ?? []}
      unpoint={(otherId, propertyId) =>
        direct(() => api.del(`/api/tasks/${otherId}/values/${propertyId}/${taskId}`))
      }
      refresh={refresh}
      adding={addingLink}
      setAdding={(way) => setLinking(way ? { taskId, way } : null)}
      reload={reload}
      counted={counted}
      onError={notify}
      onInfo={(message) => notify(message, "info")}
      onOpenTask={onOpenTask}
    />
  );

  return (
    <aside
      className={styles.panel}
      data-testid="task-panel"
      data-drawer-panel
      ref={panelRef}
      aria-label={`Task ${shown.key}`}
      onClick={viewer.onClick}
    >
      {viewer.node}
      {/* The panel is dragged wider by its own left edge. There is no handle
          to look at: the cursor over the line is the whole invitation. */}
      <div
        className={styles.grip}
        data-testid="panel-grip"
        ref={gripRef}
        role="separator"
        aria-orientation="vertical"
        aria-label="Panel width"
        aria-valuemin={PANEL_MIN_WIDTH}
        tabIndex={0}
        onPointerDown={onGripDown}
        onKeyDown={onGripKey}
      />

      <div className={styles.accent} data-testid="panel-accent" style={{ background: accent }} />

      {/* One row, at the top, on an archived task. It says how long ago and
          offers the way back; nothing else about the panel changes, because an
          archived task is a whole task that no view is drawing. */}
      {shown.archivedAt && (
        <div className={styles.archivedRow} data-testid="archived-row">
          <ArchivedAgo archivedAt={shown.archivedAt} />
          <span className={styles.archivedSep}>·</span>
          <button
            className={styles.archivedBack}
            onClick={async () => {
              await counted(() => restoreTask(taskId));
              /* The task's own history gained a line, and this panel is the
                 thing showing it. */
              await reload();
            }}
          >
            Put back
          </button>
        </div>
      )}

      {/* The head takes no tint of the card's colour: an Urgent task's head
          read as red, and red is for loss. The band above says the colour. */}
      <div className={styles.head} ref={taskMenu.wrap}>
        <div className={styles.headRow}>
          <button
            type="button"
            className={styles.key}
            data-testid="task-key"
            title="Copy link to this task"
            aria-label={`Copy link to ${shown.key}`}
            onClick={() => void copyLink()}
          >
            {shown.key}
          </button>
          <span className={styles.spacer} />
          {/* Who else has this task open. Fields save on blur and the last
              write wins, so seeing somebody here is the warning. The tip is
              the one the listening agents wear: a title never shows on focus. */}
          {faces.length > 0 && (
            <span className={boardStyles.listening} data-testid="panel-present">
              {faces.map((person) => (
                <span
                  key={person.id}
                  className={boardStyles.listener}
                  data-testid="panel-present-face"
                  data-name={person.name}
                  role="img"
                  aria-label={`${person.name} has this task open`}
                  tabIndex={0}
                >
                  <Avatar
                    name={person.name}
                    color={person.color}
                    emoji={person.emoji}
                    size={20}
                    title={null}
                  />
                  <span className={boardStyles.listenerTip} aria-hidden="true">
                    <span className={boardStyles.listenerName}>{person.name}</span>
                    <span>Has this task open.</span>
                  </span>
                </span>
              ))}
            </span>
          )}
          <IconButton
            size={28}
            label="Task menu"
            className={`${styles.headButton} ${menuOpen ? styles.iconButtonOn : ""}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="More"
            ref={taskMenu.trigger}
            onClick={() => (menuOpen ? taskMenu.close() : setMenuOpen(true))}
          >
            ⋯
          </IconButton>
          <IconButton
            size={28}
            label="Close task"
            title="Close (Esc)"
            className={styles.headButton}
            onClick={onClose}
          >
            ✕
          </IconButton>
          {menuOpen && (
            <div
              ref={taskMenu.menu}
              className={styles.menu}
              role="menu"
              aria-label="Task menu"
              onKeyDown={taskMenu.walk}
            >
              <button
                role="menuitem"
                tabIndex={-1}
                className={styles.menuItem}
                onClick={() => {
                  setMenuOpen(false);
                  void copyLink();
                }}
              >
                Copy link
              </button>
              {detail && (
                <button
                  role="menuitem"
                  tabIndex={-1}
                  className={styles.menuItem}
                  data-testid="follow-task"
                  onClick={() => {
                    setMenuOpen(false);
                    void follow(!detail.following);
                  }}
                >
                  {detail.following ? "Unfollow" : "Follow"}
                </button>
              )}
              <div className={styles.menuSep} role="separator" />
              <button
                role="menuitem"
                tabIndex={-1}
                className={styles.menuItem}
                data-testid="add-blocker"
                onClick={() => {
                  setMenuOpen(false);
                  setLinking({ taskId, way: "blockedBy" });
                }}
              >
                Blocked by…
              </button>
              <button
                role="menuitem"
                tabIndex={-1}
                className={styles.menuItem}
                data-testid="add-parent"
                onClick={() => {
                  setMenuOpen(false);
                  setLinking({ taskId, way: "parent" });
                }}
              >
                Part of…
              </button>
              <button
                role="menuitem"
                tabIndex={-1}
                className={styles.menuItem}
                data-testid="add-child"
                onClick={() => {
                  setMenuOpen(false);
                  setLinking({ taskId, way: "children" });
                }}
              >
                Add a part…
              </button>
              <div className={styles.menuSep} role="separator" />
              {/* Archive is the everyday way to make a task go away: the
                  panel stays open on the row that puts it back. Delete is for
                  a mistake, and it is still the one that ends things. */}
              {!shown.archivedAt && (
                <button
                  role="menuitem"
                  tabIndex={-1}
                  className={styles.menuItem}
                  data-testid="archive-task"
                  onClick={async () => {
                    setMenuOpen(false);
                    await counted(() => archiveTask(taskId));
                    await reload();
                  }}
                >
                  Archive task
                </button>
              )}
              <button
                role="menuitem"
                tabIndex={-1}
                className={`${styles.menuItem} ${styles.menuItemDanger}`}
                onClick={() => {
                  setMenuOpen(false);
                  onGone();
                  void counted(() => deleteTask(taskId));
                }}
              >
                Delete task
              </button>
            </div>
          )}
        </div>

        {/* A box holds what was typed and the line a refusal left, and both
            belong to one task: the key throws them away when another one
            opens. A refusal of the task before that lands after the switch is
            lost without a word, as the description's is. */}
        <TitleField
          key={taskId}
          taskId={taskId}
          value={shown.title}
          changedBy={wroteLast("title")}
          sign={editingSaid(editing("title"), "the title")}
          inField={inField}
          onCommit={(title, base) => patch({ title }, { title: base })}
          onLeave={onClose}
          focusOnOpen={answer === 0}
        />
        {detail && (
          <TaskStamp
            createdAt={detail.createdAt}
            /* The board hears a link or a value first, and the detail hears a
               comment first, so the later of the two is the last change. */
            updatedAt={
              liveTask && liveTask.updatedAt > detail.updatedAt
                ? liveTask.updatedAt
                : detail.updatedAt
            }
            creator={detail.creator?.name ?? null}
            timeZone={data.project.timeZone}
          />
        )}
        {headRun && (
          <HeadRun
            run={headRun}
            question={headQuestion}
            /* No history step and no address: the task is already open. */
            onAnswer={goAnswer}
            onOpen={() => {
              setTab("agent");
              /* The tabs' content sits under the fields, a scroll away,
                 and the press is a way there. */
              bringTabs(true);
            }}
          />
        )}
      </div>

      <div className={styles.body} data-panel-scroll>
        {/* Everything below the head is the answer this panel fetched. An
            archived task has no card to draw it from, so while that answer is
            out the panel says so — an empty Priority on a task that has one
            would be an answer nobody asked for. */}
        {!boardTask ? (
          (unread ?? (
            <div className={styles.loading} data-testid="panel-loading">
              Loading…
            </div>
          ))
        ) : (
          <>
            <div className={styles.props}>
              {/* A property this task does not carry, by its own rule, is left
                  out, exactly as its chip is left off the card. */}
              {data.properties
                .filter((property) => isShown(property, shown.values, data.properties))
                .map((property) => (
                  <div key={property.id} style={{ display: "contents" }}>
                    <div className={styles.propLabel} id={`${ids}-field-${property.id}`}>
                      {property.name}
                    </div>
                    {/* The row is a grid of two cells, so the value carries the
                  name a test needs to reach it by. */}
                    <div className={styles.propValue} data-property={property.name}>
                      {/* A box holds what was typed and the line a refusal left,
                        and both belong to one task: the key throws them away
                        when another one opens. */}
                      <PropertyControl
                        key={taskId}
                        property={property}
                        value={shown.values[property.id] ?? null}
                        members={data.members}
                        former={data.former}
                        today={data.today}
                        labelId={`${ids}-field-${property.id}`}
                        taskId={taskId}
                        onOpenTask={onOpenTask}
                        onChange={(value: TaskValue) => {
                          const lost = droppedBy(shown.values, data.properties, property.id, value);
                          if (!lost.length) return void writeValue(property.id, value);
                          setAsking({
                            taskId,
                            propertyId: property.id,
                            value,
                            question: changeAsked(property, value, lost),
                          });
                        }}
                        onAddOption={
                          hasOptions(property.type)
                            ? (name) => makeOption(property.id, name)
                            : undefined
                        }
                      />
                    </div>
                    {askingHere?.propertyId === property.id && (
                      <div className={styles.propAsk} data-testid="value-confirm">
                        <ConfirmRow
                          question={askingHere.question}
                          confirmLabel="Yes, change"
                          onConfirm={() => {
                            setAsking(null);
                            void writeValue(askingHere.propertyId, askingHere.value);
                          }}
                          onCancel={() => setAsking(null)}
                        />
                      </div>
                    )}
                  </div>
                ))}
            </div>

            <div className={styles.section}>
              {hasLinks && linksBlock}

              <Description
                taskId={taskId}
                value={shown.description}
                changedBy={wroteLast("description")}
                sign={editingSaid(editing("description"), "the description")}
                inField={inField}
                links={links}
                counted={stillCounted}
                files={files}
                reload={stillReload}
                onCommit={commitDescription}
              />

              <FilesStrip
                files={files}
                archivedAt={shown.archivedAt}
                meId={user.id}
                send={counted}
                reload={reload}
                onError={notify}
              />

              {/* Keyed by the task, so a draft or an open item stays on the
                  task it was typed on. */}
              <Checklist
                key={`checklist-${taskId}`}
                taskId={taskId}
                items={detail?.checklist ?? []}
                loading={!detail && !unread}
                reload={reload}
                counted={direct}
                onError={notify}
                signOf={(itemId) => editingSaid(editing(checklistField(itemId)), "this item")}
                inField={inField}
              />

              {/* No links yet: the offer, and the box it opens, sit last. */}
              {!hasLinks && (detail || addingLink) && linksBlock}
            </div>

            <PanelTabs
              ids={ids}
              shown={shownTab}
              onPick={setTab}
              bringTabs={bringTabs}
              tabs={[
                { id: "comments", label: "Comments", count: detail?.comments.length },
                { id: "activity", label: "Activity" },
                ...(anyRun ? [{ id: "agent" as const, label: "Agent" }] : []),
              ]}
              agentDot={
                anyRun && (
                  <span
                    className={`${styles.tabDot} ${run?.status === "running" ? styles.tabDotLive : ""}`}
                    style={{ background: anyRun.agent.color }}
                  />
                )
              }
            />

            <div
              className={styles.tabPanel}
              role="tabpanel"
              id={`${ids}-tabpanel`}
              aria-labelledby={`${ids}-tab-${shownTab}`}
            >
              {!detail && (unread ?? <div className={styles.loading}>Loading…</div>)}

              {detail && shownTab === "comments" && (
                <Comments
                  key={`comments-${taskId}`}
                  taskId={taskId}
                  detail={detail}
                  files={files}
                  me={user}
                  links={links}
                  reload={stillReload}
                  counted={stillDirect}
                  onError={stillNotify}
                  focus={owed}
                  onFocused={answerFocused}
                  marked={marked}
                  place={placing?.taskId === taskId ? placing : null}
                  onCopyLink={stillCopyLink}
                  project={panelProject}
                />
              )}

              {detail && shownTab === "activity" && (
                <ActivityFeed
                  key={taskId}
                  taskId={taskId}
                  lines={detail.activity}
                  more={detail.activityMore}
                  projectName={data.project.name}
                  members={look.members}
                  former={look.former}
                  meId={user.id}
                  current={shown.description}
                  versions={versions}
                  putBack={stillPutBack}
                />
              )}

              {shownTab === "agent" && (
                <>
                  {run && (
                    <AgentRunBlock
                      run={run}
                      onControl={async (control) => {
                        await counted(() => controlRun(run.id, control));
                        await reload();
                      }}
                    />
                  )}
                  {pastRuns.length > 0 && (
                    <PastRuns key={taskId} taskId={taskId} runs={pastRuns} total={pastRunsTotal} />
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
