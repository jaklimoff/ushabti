"use client";

import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { api, ApiError } from "@/lib/client";
import { reverseNameOf } from "@/lib/related";
import { copyText } from "@/lib/clipboard";
import {
  clampPanelWidth,
  fullTime,
  longAgo,
  PANEL_MIN_WIDTH,
  relativeTime,
  shortDay,
} from "@/lib/board";
import { cardAccent } from "@/lib/card-view";
import { ink } from "@/lib/colors";
import { commentDraftKey } from "@/lib/draft";
import { editedText } from "@/lib/leave";
import {
  duration,
  elapsed,
  isOpen,
  isWaiting,
  leaseLeft,
  lifeOf,
  LIFE_WORD,
  pastRunWords,
  progressOf,
  runLine,
  STATUS_WORD,
} from "@/lib/run-state";
import { checklistField, editingSaid } from "@/lib/presence";
import { childrenHead } from "@/lib/links";
import { SEARCH_LIMIT, searchTasks } from "@/lib/search";
import { trackWrites } from "@/lib/writes";
import { backoff } from "@/lib/reopen";
import { joinLog } from "@/lib/run-log";
import { personName, personOf } from "@/lib/people";
import type {
  ActivityDTO,
  FormerDTO,
  MemberDTO,
  AgentRunDTO,
  AgentRunDetailDTO,
  AgentRunLogDTO,
  AgentRunRowDTO,
  AgentRunStepDTO,
  ChecklistItemDTO,
  RunControl,
  TaskDTO,
  TaskDetailDTO,
  TaskLinkDTO,
  TaskValue,
} from "@/lib/types";
import { Avatar } from "@/components/ui/Avatar";
import { Button, IconButton } from "@/components/ui/Button";
import { LockIcon, PencilIcon } from "@/components/ui/Marks";
import { onReadMode, readModeOn, readModeOnServer, setReadMode } from "@/lib/read-mode";
import { MINUTE_TICK, useNow } from "@/components/ui/useElapsed";
import { useDismiss } from "@/components/ui/useDismiss";
import { useMenu } from "@/components/ui/useMenu";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { useDraft } from "@/components/ui/useDraft";
import { useModKey } from "@/components/ui/useModKey";
import { AskBox, Rows, type Row } from "./Ask";
import { PropertyControl } from "./controls/PropertyControl";
import { RunRow, useRunNow } from "./RunRow";
import { isTyping } from "./keys";
import { Markdown, type TaskKeyLinks, useKeyLinks } from "./Markdown";
import { FilesStrip } from "./FilesStrip";
import { loadLiveEditor, MarkdownBox } from "./MarkdownBox";
import { withoutUploadLines, type FileFacts } from "@/lib/uploads";
import { withRemoved } from "@/lib/removed-file";
import { previewContextFor } from "@/lib/live-context";
import { useImageViewer } from "./useImageViewer";
import type { TextBox } from "./Mentions";
import { MentionText } from "./MentionText";
import { useBoard, useCardLook, usePresence } from "./store";
import boardStyles from "./board.module.css";
import styles from "./panel.module.css";
import controlStyles from "./controls/controls.module.css";
import { hasOptions } from "@/lib/types";
import { useStable } from "@/components/ui/useStable";
import { changeAsked, droppedBy, droppedSaid, isShown, withoutHidden } from "@/lib/when";
import { ConfirmRow } from "@/components/ui/ConfirmRow";
import {
  ChangesToggle,
  DescriptionChanges,
  useVersions,
  type PutBackAnswer,
  type Versions,
} from "./DescriptionChanges";
import type { DescriptionVersionDTO } from "@/lib/description-versions";
import { canManage } from "@/lib/roles";
import { Label } from "@/components/ui/Form";
import { Meter } from "@/components/ui/Layout";
import { concerns, REMOTE_CHANGE, type RemoteChange } from "@/lib/board-live";
import { sourceName } from "@/lib/import/source";

/** One person's answer about their own screen, kept in their own browser. */
const WIDTH_KEY = "ushabti:panel-width";

/* Sends one write of the panel's, watched until it is answered. */
type Counted = <T>(write: () => Promise<T>) => Promise<T>;

/** What a comment reads of its project, held still while those words do. */
type PanelProject = { id: string; name: string; role: string };

type PanelTab = "comments" | "activity" | "agent";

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
    patchTask,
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
  const links = useKeyLinks(
    data.project.id,
    data.project.key,
    data.tasks,
    data.archived,
    onOpenTask,
  );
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
    tab: pointAt ? ("comments" as const) : openingTab(runOf(taskId)),
  }));
  if (picked.taskId !== taskId) setPicked({ taskId, tab: openingTab(runOf(taskId)) });
  const tab = picked.taskId === taskId ? picked.tab : openingTab(runOf(taskId));
  const setTab = (next: PanelTab) => {
    setPicked({ taskId, tab: next });
    /* The mark was for the moment the link opened; coming back to the tab
       does not mark again. */
    setMarked(null);
  };
  /* An answer is written in the comment box, so a pick from the waiting list
     opens on Comments and owes that box the focus until it has it. */
  const [answered, setAnswered] = useState(0);
  const [owed, setOwed] = useState(false);
  if (answer !== answered) {
    setAnswered(answer);
    setOwed(answer > 0);
    if (answer > 0) setPicked({ taskId, tab: "comments" });
  }
  /* A link to a comment opens on Comments even while an agent works: the
     comment is what it was sent for. The comment is looked for once the
     task's comments are here, and the answer belongs to the reading that
     asked, so a later task never answers an older link. */
  const [pointRead, setPointRead] = useState(0);
  const [seeking, setSeeking] = useState<{ taskId: string; id: string; n: number } | null>(null);
  const [marked, setMarked] = useState<{ id: string; n: number } | null>(null);
  if (pointAt && pointAt.n !== pointRead) {
    setPointRead(pointAt.n);
    setPicked({ taskId, tab: "comments" });
    setSeeking({ taskId, id: pointAt.id, n: pointAt.n });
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
        if (asked.current !== taskId || !writes.keep(reading)) return;
        retryRead.current.attempt = 0;
        setFailed(null);
        setLoaded({ taskId, task: res.task });
        if (!res.task) {
          onGone();
          return;
        }
        shownFor.current = taskId;
        syncTaskCounts(taskId, {
          checklistTotal: res.task.checklist.length,
          checklistDone: res.task.checklist.filter((c) => c.done).length,
          commentCount: res.task.comments.length,
        });
      })
      .catch((err) => {
        /* A read that was overtaken must not close the panel either: the task
           it failed on is not the one on screen. */
        if (asked.current !== taskId || showing.current !== taskId) return;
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

  /* What the panel hands to the store is counted on the way out, as its own
     writes are.

     A field somebody typed in also sends the text it started from, and then
     the write goes straight to the route rather than through the store: the
     store turns every refusal into a toast, and a refused text save has to
     come back here, to the field, which asks in place what to do. The field
     keeps its words on screen until this answers, so nothing flickers back
     while the board is read again. */
  const patch = useCallback(
    async (
      fields: { title?: string; description?: string },
      base?: { title?: string; description?: string },
    ): Promise<Saved> => {
      if (!base) {
        await counted(() => patchTask(taskId, fields));
        return "saved";
      }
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
        if (answer === "failed")
          notify(err instanceof Error ? err.message : "The change did not save.");
      }
      /* Either way the field needs the saved text: the new one to show, or the
         one somebody else wrote to show beside these words. */
      await Promise.all([reload(), refresh()]);
      return answer;
    },
    [counted, direct, notify, patchTask, refresh, reload, taskId],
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
            : err instanceof Error
              ? err.message
              : "The description was not put back.",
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
      if (event.key !== "Escape" || isTyping(event.target)) return;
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
        notify(err instanceof Error ? err.message : "The follow did not save.");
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
            onOpen={() => {
              setTab("agent");
              /* The tabs sit under the fields, a scroll away, and the press
                 is a way there. */
              requestAnimationFrame(() =>
                document
                  .getElementById(`${ids}-tab-agent`)
                  ?.scrollIntoView({ block: "start", behavior: "smooth" }),
              );
            }}
          />
        )}
      </div>

      <div className={styles.body}>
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

              <Checklist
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
                    <PastRuns taskId={taskId} runs={pastRuns} total={pastRunsTotal} />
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

/**
 * A running agent in the head: the card's own strip, as one line that opens
 * the Agent tab. The tab sits under the fields, so without this line a task
 * an agent is working on opens on fields and no sign of the agent. The plan,
 * the log and the buttons stay on the tab.
 */
function HeadRun({ run, onOpen }: { run: AgentRunDTO; onOpen: () => void }) {
  const { life, clock } = useRunNow(run);
  return (
    <button
      type="button"
      className={`${boardStyles.runStrip} ${styles.headRun}`}
      data-testid="panel-head-run"
      data-life={life}
      data-status={run.status}
      aria-label={`${run.agent.name}: ${runLine(run)}, ${clock.text}. Open the Agent tab`}
      onClick={onOpen}
    >
      <RunRow run={run} clock={clock} />
    </button>
  );
}

const TAB_STEPS: Record<string, (at: number, count: number) => number> = {
  ArrowRight: (at, count) => (at + 1) % count,
  ArrowLeft: (at, count) => (at - 1 + count) % count,
  Home: () => 0,
  End: (_at, count) => count - 1,
};

/**
 * Comments, Activity and Agent. They are one tab stop, and the arrows walk
 * them, so Tab goes from the checklist to the comment box in one press. A tab
 * opens as the arrow lands on it: all three are already loaded, so there is
 * nothing to wait for.
 */
function PanelTabs({
  ids,
  tabs,
  shown,
  onPick,
  agentDot,
}: {
  ids: string;
  tabs: { id: PanelTab; label: string; count?: number }[];
  shown: PanelTab;
  onPick: (tab: PanelTab) => void;
  agentDot: React.ReactNode;
}) {
  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const step = TAB_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const at = tabs.findIndex((t) => t.id === shown);
    const next = tabs[step(Math.max(at, 0), tabs.length)];
    onPick(next.id);
    document.getElementById(`${ids}-tab-${next.id}`)?.focus();
  }

  return (
    <div
      className={styles.tabs}
      role="tablist"
      aria-label="Comments and history"
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => {
        const on = tab.id === shown;
        return (
          <button
            key={tab.id}
            id={`${ids}-tab-${tab.id}`}
            className={`${styles.tab} ${on ? styles.tabOn : ""}`}
            role="tab"
            aria-selected={on}
            aria-controls={`${ids}-tabpanel`}
            tabIndex={on ? 0 : -1}
            onClick={() => onPick(tab.id)}
            data-testid={tab.id === "agent" ? "agent-tab" : undefined}
          >
            {/* No count on the Agent label. The tab opens; the list is the
                count. The dot pulses only while an agent is working. */}
            {tab.id === "agent" && agentDot}
            {tab.label}
            {/* The space keeps the name "Comments 2", as it was read before. */}
            {tab.count !== undefined && (
              <>
                {" "}
                <span className={styles.tabCount}>{tab.count}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* What a task waits on                                                 */
/* ------------------------------------------------------------------ */

/**
 * The two ends of the chain, and the two ends of a part. `blockedBy` is what
 * this task waits on; `parent` is the one task it is part of.
 */
type LinkWay = "blockedBy" | "blocks" | "parent" | "children";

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
const LINK_LISTS: LinkWay[] = ["blockedBy", "blocks", "parent", "children"];

/** Open rows a parts or blocks list shows before Show all. */
const LINK_CAP = 8;

/** The three ways in that the task menu offers too, in its words. */
const LINK_OFFER: { way: LinkWay; label: string }[] = [
  { way: "blockedBy", label: "Blocked by…" },
  { way: "parent", label: "Part of…" },
  { way: "children", label: "Add a part…" },
];

/** What the panel holds of a task's links: the chain and its parts. */
type PanelLinks = {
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
function Links({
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
      setRefused(err instanceof Error ? err.message : "That link did not save.");
    }
  }

  async function remove(way: LinkWay, other: string) {
    try {
      await counted(() => write(way, other, false));
      await reload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "That link did not go.");
    }
  }

  /* The other task holds the value, so its list is written there, and the
     board is read again for its card. The ✕ asks nothing, as above. */
  async function unlinkPointer(propertyId: string, other: string) {
    try {
      await unpoint(other, propertyId);
      await Promise.all([reload(), refresh()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : "That link did not go.");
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
        <button ref={offer} className={styles.linkOfferButton} onClick={() => setOpen(true)}>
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

/* A person line stores the id, so a person who was renamed reads by the
   name they have now. A line older than the type field is tried as an id
   too: a member id is never somebody's words. */
function valueSaid(
  d: { type?: string; value?: string; personId?: string | null },
  nameOf: (id: unknown) => string | null,
): string {
  if (d.type === undefined || d.type === "person") {
    const named = nameOf(d.personId ?? d.value);
    if (named) return named;
  }
  return d.value ?? "empty";
}

/** A piece of a line. What a value became reads brighter than what it was. */
export type Said = { text: string; tone?: "was" | "now" };

/* A line that says what came and what went, for a value that is a list. */
function listSaid(who: string, property: string, added: string[], removed: string[]): Said[] {
  const plus = added.join(", ");
  const minus = removed.join(", ");
  if (added.length && removed.length) {
    return [
      { text: `${who} added ` },
      { text: plus, tone: "now" },
      { text: ` to ${property} and took ` },
      { text: minus, tone: "was" },
      { text: " away" },
    ];
  }
  if (added.length) {
    return [{ text: `${who} added ` }, { text: plus, tone: "now" }, { text: ` to ${property}` }];
  }
  return [
    { text: `${who} took ` },
    { text: minus, tone: "was" },
    { text: ` away from ${property}` },
  ];
}

/* A deleted comment is named by whose it was, never by its words. */
function whoseComment(
  d: { authorId?: string | null; byProject?: boolean },
  entry: { actor: { id?: string } | null },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): string {
  if (d.byProject) return `${projectName}'s comment`;
  if (d.authorId && d.authorId === entry.actor?.id) return "their own comment";
  const named = nameOf(d.authorId);
  return named ? `${named}'s comment` : "a comment";
}

export function describeActivity(
  entry: {
    kind: string;
    data: Record<string, unknown>;
    actor: { id?: string; name: string } | null;
  },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): string {
  return activityWords(entry, projectName, nameOf)
    .map((s) => s.text)
    .join("");
}

/** The words of a line, in pieces, so the panel can draw the new value
    brighter than the old one. A line with no `from` was written before it
    kept one, or by a write that changed nothing, and reads as it always did. */
export function activityWords(
  entry: {
    kind: string;
    data: Record<string, unknown>;
    actor: { id?: string; name: string } | null;
  },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): Said[] {
  const said = describeLine(entry, projectName, nameOf);
  return typeof said === "string" ? [{ text: said }] : said;
}

function describeLine(
  entry: {
    kind: string;
    data: Record<string, unknown>;
    actor: { id?: string; name: string } | null;
  },
  projectName: string,
  nameOf: (id: unknown) => string | null,
): string | Said[] {
  // A roll, which older releases did on a sprint's end, had no person behind it.
  const who = entry.actor?.name ?? (entry.data.rolled ? projectName : "Someone");
  const d = entry.data as {
    property?: string;
    type?: string;
    value?: string;
    personId?: string | null;
    fromPersonId?: string | null;
    added?: string[];
    removed?: string[];
    title?: string;
    text?: string;
    from?: string;
    action?: string;
    by?: string;
    forName?: string;
    to?: string;
    blockerKey?: string;
    parentKey?: string;
    source?: string;
    name?: string;
    dropped?: string[];
    hidBy?: string | null;
    authorId?: string | null;
    byProject?: boolean;
    restoredFrom?: string;
    restoredActorId?: string | null;
  };
  switch (entry.kind) {
    case "created":
      return `${who} created the task`;
    case "title":
      if (typeof d.from === "string") {
        return [
          { text: `${who} renamed it from “` },
          { text: d.from, tone: "was" },
          { text: "” to “" },
          { text: d.title ?? "", tone: "now" },
          { text: "”" },
        ];
      }
      return `${who} renamed it to “${d.title ?? ""}”`;
    case "description":
      if (d.restoredFrom) {
        const own = !!d.restoredActorId && d.restoredActorId === entry.actor?.id;
        const named = own ? null : nameOf(d.restoredActorId);
        const lead = `${who} put the description back as it was before `;
        if (own) return `${lead}their own edit`;
        if (!named) return `${lead}an earlier edit`;
        return [{ text: lead }, { text: `${named}’s`, tone: "now" }, { text: " edit" }];
      }
      return `${who} edited the description`;
    case "value":
      /* A line about values a change hid names what went, and the change
         that hid them has its own line beside it. */
      if (d.dropped?.length) return droppedSaid(d.hidBy ?? null, d.dropped);
      if (typeof d.from === "string") {
        const property = d.property ?? "a property";
        if (
          Array.isArray(d.added) &&
          Array.isArray(d.removed) &&
          (d.added.length || d.removed.length)
        ) {
          return listSaid(who, property, d.added, d.removed);
        }
        const was = valueSaid({ type: d.type, value: d.from, personId: d.fromPersonId }, nameOf);
        return [
          { text: `${who} set ${property} from ` },
          { text: was, tone: "was" },
          { text: " to " },
          { text: valueSaid(d, nameOf), tone: "now" },
        ];
      }
      return `${who} set ${d.property ?? "a property"} to ${valueSaid(d, nameOf)}`;
    case "checklist":
      if (d.action === "removed") return `${who} removed the checklist item “${d.text ?? ""}”`;
      if (d.action === "renamed") return `${who} reworded “${d.from ?? ""}” to “${d.text ?? ""}”`;
      return `${who} ${d.action ?? "changed"} “${d.text ?? ""}”`;
    case "comment":
      if (d.action === "edited") return `${who} edited a comment`;
      if (d.action === "deleted")
        return `${who} deleted ${whoseComment(d, entry, projectName, nameOf)}`;
      return `${who} left a comment`;
    case "attachment":
      // The hourly sweep has nobody behind it, and says why the file went.
      if (d.action === "removed" && entry.data.swept) {
        const days = typeof entry.data.days === "number" ? entry.data.days : null;
        return days === null
          ? `The file “${d.name ?? ""}” was removed after the archive`
          : `The file “${d.name ?? ""}” was removed ${days} ${days === 1 ? "day" : "days"} after the archive`;
      }
      return d.action === "removed"
        ? `${who} removed the file “${d.name ?? ""}”`
        : `${who} attached “${d.name ?? ""}”`;
    case "archive":
      return d.action === "restored" ? `${who} put the task back` : `${who} archived the task`;
    case "import":
      /* One import writes a line on the project with the counts and one on
         every task it made. Only a task's lines reach this panel. */
      return `${who} brought this in from ${sourceName(d.source) ?? "another board"}`;
    case "link":
      if (d.action === "parented") return `${who} made it part of ${d.parentKey || "another task"}`;
      if (d.action === "unparented") {
        return `${who} took it out of ${d.parentKey || "another task"}`;
      }
      return d.action === "unlinked"
        ? `${who} stopped it waiting on ${d.blockerKey || "another task"}`
        : `${who} made it wait on ${d.blockerKey || "another task"}`;
    case "run": {
      // A hand-over is the one run line that names somebody else.
      if (d.action === "handed_over") return `${who} handed the task to ${d.to || "somebody else"}`;
      // `lost` is the one word two things write, so the line asks for the
      // author first and falls back to the word alone for a line written
      // before the author was on it.
      const word = RUN_WORDS[`${d.action}:${d.by}`] ?? RUN_WORDS[d.action ?? ""];
      return `${who} ${word ?? "changed the run"}`;
    }
    // A line on the project, not on a task. No screen draws one yet.
    case "reset":
      return `${who} made a reset link for ${d.forName ?? "somebody"}`;
    default:
      return `${who} made a change`;
  }
}

const RUN_WORDS: Record<string, string> = {
  started: "started a run",
  waiting: "asked a question",
  done: "finished the run",
  failed: "stopped with a failure",
  stopped: "stopped the run",
  taken_over: "took the task over",
  /* `lost` says two things: the board closed a run nobody answered for, or an
     agent said goodbye as its session ended. `lostBy` decides which when the
     line is written, and the two read nothing alike. */
  lost: "stopped answering, so the board closed the run",
  "lost:lease": "stopped answering, so the board closed the run",
  "lost:agent": "shut down, and the run ended with it",
};

/**
 * The run block of the design: what the agent does now, the plan behind it and
 * the log under that. The buttons ask; only Take over decides.
 */
function AgentRunBlock({
  run,
  onControl,
}: {
  run: AgentRunDetailDTO;
  onControl: (control: RunControl | "take_over") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const now = useNow(isOpen(run.status));
  const since = elapsed(run.startedAt, now);
  const life = lifeOf(run, now);
  const paused = run.status === "paused";
  // Both waiting runs stopped on purpose, so neither has anything to pause or
  // stop. Only the note below tells the two apart, because only the words do.
  const waiting = isWaiting(run.status);
  const handedOver = run.status === "handed_over";

  async function press(control: RunControl | "take_over") {
    if (busy) return;
    setBusy(true);
    try {
      await onControl(control);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.run} data-testid="panel-run" data-waiting={waiting || undefined}>
      <div className={styles.runHead}>
        <Avatar
          name={run.agent.name}
          color={run.agent.color}
          emoji={run.agent.emoji}
          size={18}
          kind="agent"
          live={run.status === "running" && life === "reporting"}
        />
        <span className={styles.runAgent}>{run.agent.name}</span>
        <span className={styles.runState}>
          {firstUp(life === "reporting" ? STATUS_WORD[run.status] : LIFE_WORD[life])}
        </span>
        <span className={styles.runSince}>started {since} ago</span>
      </div>

      <div className={styles.runNow}>
        <span
          className={`${styles.runNowDot} ${paused || waiting ? styles.runNowDotPaused : ""}`}
          style={{ background: run.agent.color }}
        />
        <span className={styles.runNowText}>{runLine(run)}</span>
        {run.stepsTotal > 0 && (
          <span className={styles.runCount}>
            {Math.min(run.stepsDone + 1, run.stepsTotal)} / {run.stepsTotal}
          </span>
        )}
      </div>

      {run.stepsTotal > 0 && (
        <>
          <span className={styles.runBar}>
            <span
              className={styles.runBarFill}
              style={{ width: `${progressOf(run) * 100}%`, background: run.agent.color }}
            />
          </span>
          <RunPlan steps={run.steps} color={run.agent.color} since={since} />
        </>
      )}

      <RunLog runId={run.id} log={run.log} more={run.logMore} />

      {handedOver ? (
        <div className={styles.runNote} data-testid="panel-run-handed-over">
          {run.agent.name} handed the task to {run.step.trim() || "the next agent"} and stopped. The
          next agent that claims the task finishes this run and starts its own. Nothing runs until
          then, so there is nothing to pause or stop.
        </div>
      ) : waiting ? (
        <div className={styles.runNote} data-testid="panel-run-waiting">
          {run.agent.name} asked a question and stopped. Answer it in a comment, and it picks the
          task up again. Nothing runs until then, so there is nothing to pause or stop.
        </div>
      ) : (
        <div className={styles.runNote}>
          Your edits still save while the agent works. Take over ends the run and gives you the
          card.
        </div>
      )}

      <div className={styles.runButtons}>
        {waiting ? null : paused ? (
          <Button variant="ghost" disabled={busy} onClick={() => void press("resume")}>
            Resume
          </Button>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => void press("pause")}>
            Pause
          </Button>
        )}
        {!waiting && (
          <Button variant="ghost" disabled={busy} onClick={() => void press("stop")}>
            Stop
          </Button>
        )}
        <span className={styles.spacer} />
        <Button disabled={busy} onClick={() => void press("take_over")}>
          Take over
        </Button>
      </div>
      {run.control && (
        <div className={styles.runNote} data-testid="panel-run-pending">
          Asked the agent to {run.control}. It answers on its next report.
        </div>
      )}
      {life !== "reporting" && (
        <div className={styles.runNote} data-testid="panel-run-quiet">
          {life === "silent"
            ? `Nothing from ${run.agent.name} for ${elapsed(run.updatedAt, now)}.`
            : `${run.agent.name} is alive but has reported nothing for ${elapsed(run.updatedAt, now)}.`}{" "}
          The board closes this run in {duration(leaseLeft(run, now))}, and the task goes back to
          whoever wants it.
        </div>
      )}
    </div>
  );
}

/**
 * The plan of a run. A live run says how long it has been on the step it is
 * on; a run that is over says nothing there, because nothing is moving.
 */
function RunPlan({
  steps,
  color,
  since,
}: {
  steps: AgentRunStepDTO[];
  color: string;
  since?: string;
}) {
  return (
    <div className={styles.runPlan} data-testid="panel-run-plan">
      {steps.map((step) => (
        <div key={step.id} className={styles.runStep}>
          <span
            className={`${styles.runStepBox} ${
              step.state === "done"
                ? styles.runStepDone
                : step.state === "active"
                  ? `${styles.runStepActive} ${since ? "" : styles.runStepStill}`
                  : ""
            }`}
            /* The tick takes the ink that reads on the agent's own colour. */
            style={step.state === "done" ? { background: color, color: ink(color) } : undefined}
          >
            {step.state === "done" && <Tick size={8} />}
          </span>
          <span
            className={`${styles.runStepText} ${step.state === "done" ? styles.runStepStruck : ""}`}
          >
            {step.text}
          </span>
          {step.state === "active" && since && <span className={styles.runSince}>{since}</span>}
        </div>
      ))}
    </div>
  );
}

type HeldLog = { runId: string; lines: AgentRunLogDTO[]; more: boolean };

/**
 * The log of a run, as it was written: the tail the run came with, and every
 * page of older lines somebody asked for.
 *
 * Once a page is asked for, the panel holds the whole stretch itself. A
 * reload replaces the run and its tail moves on as the agent writes, so the
 * lines that fall out of the new tail are kept here, and a tail that jumped
 * past them is joined by reading across the gap. The held lines belong to
 * one run: a panel opened on another task drops them.
 */
function RunLog({ runId, log, more }: { runId: string; log: AgentRunLogDTO[]; more: boolean }) {
  const [held, setHeld] = useState<HeldLog | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mine = held?.runId === runId ? held : null;
  const joined = mine ? joinLog(mine.lines, log) : null;
  const lines = joined ? joined.lines : log;
  const earlier = mine ? mine.more : more;
  const gapBefore = joined?.gapBefore ?? null;

  /* Fold each new tail into what is held, so a line that leaves the tail
     stays. A tail that jumped past the held lines is joined by reading the
     pages across the gap first. */
  useEffect(() => {
    if (!mine || (!gapBefore && lines.length === mine.lines.length)) return;
    let gone = false;
    const known = new Set(mine.lines.map((line) => line.id));
    void (async () => {
      const across: AgentRunLogDTO[] = [];
      let cursor = gapBefore;
      while (cursor) {
        const page = await api
          .get<{ lines: AgentRunLogDTO[]; more: boolean }>(`/api/runs/${runId}?before=${cursor}`)
          .catch(() => null);
        if (!page || gone) return;
        const meets = page.lines.findIndex((line) => known.has(line.id));
        const newer = meets === -1 ? page.lines : page.lines.slice(0, meets);
        across.unshift(...[...newer].reverse());
        cursor = meets === -1 && page.more ? (page.lines.at(-1)?.id ?? null) : null;
      }
      if (gone) return;
      setHeld((current) => {
        if (current?.runId !== runId) return current;
        const filled = joinLog(current.lines, across).lines;
        return { ...current, lines: joinLog(filled, log).lines };
      });
    })();
    return () => {
      gone = true;
    };
  }, [runId, log, gapBefore, lines.length, mine]);

  async function showEarlier() {
    if (busy) return;
    const first = lines[0];
    if (!first) return;
    setBusy(true);
    setFailed(false);
    try {
      const page = await api.get<{ lines: AgentRunLogDTO[]; more: boolean }>(
        `/api/runs/${runId}?before=${first.id}`,
      );
      setHeld((current) => {
        const base = current?.runId === runId ? joinLog(current.lines, log).lines : log;
        // The cursor was the first line then; a page for an older cursor is
        // already in, and a page for another run is not ours.
        if (base[0]?.id !== first.id) return current;
        return { runId, lines: [...[...page.lines].reverse(), ...base], more: page.more };
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (lines.length === 0) return null;
  return (
    <div className={styles.runLog} data-testid="panel-run-log">
      {earlier && (
        <button
          className={styles.runMore}
          disabled={busy}
          data-testid="run-log-earlier"
          onClick={() => void showEarlier()}
        >
          {failed ? "Those lines did not load. Try again" : "Show earlier lines"}
        </button>
      )}
      {lines.map((line) => (
        <div key={line.id} className={styles.runLogRow} data-testid="run-log-line">
          <span className={styles.runLogTime}>{relativeTime(line.createdAt)}</span>
          <span className={styles.runLogText}>{line.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Who the Activity tab shows. Not saved: it narrows the lines the tab holds. */
type Whose = "all" | "human" | "agent";

const WHOSE: { id: Whose; label: string }[] = [
  { id: "all", label: "Everyone" },
  { id: "human", label: "People" },
  { id: "agent", label: "Agents" },
];

/** The version a description line names, if it was written after they were kept. */
function versionOf(line: ActivityDTO): string | null {
  const id = line.kind === "description" ? line.data.versionId : undefined;
  return typeof id === "string" && id ? id : null;
}

/** The words of a line, with the actor's name split out to read brighter. */
function withActor(said: Said[], actor: { name: string } | null): (Said | { who: string })[] {
  const first = said[0];
  if (!actor || !first || first.tone || !first.text.startsWith(actor.name)) return said;
  return [{ who: actor.name }, { text: first.text.slice(actor.name.length) }, ...said.slice(1)];
}

/**
 * The task's activity, newest first: a face on every line, a choice of whose
 * lines to read, and the older lines on a press.
 */
const ActivityFeed = memo(function ActivityFeed({
  taskId,
  lines,
  more,
  projectName,
  members,
  former,
  meId,
  current,
  versions,
  putBack,
}: {
  taskId: string;
  lines: ActivityDTO[];
  more: boolean;
  projectName: string;
  members: MemberDTO[];
  former: FormerDTO[];
  meId: string;
  current: string;
  versions: Versions;
  putBack: (version: DescriptionVersionDTO, current: string) => Promise<PutBackAnswer>;
}) {
  const [whose, setWhose] = useState<Whose>("all");
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const groupLabel = useId();
  /* Every line shown once somebody asked for older ones, newest first. A
     reload hands back only the newest sixty, and a write meanwhile pushes the
     sixtieth out of them, so the rest are kept here, as PastRuns keeps runs. */
  const [kept, setKept] = useState<{
    taskId: string;
    rows: ActivityDTO[];
    more: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const fresh = new Set(lines.map((line) => line.id));
  const mine = kept?.taskId === taskId ? kept : null;
  const held = mine ? [...lines, ...mine.rows.filter((line) => !fresh.has(line.id))] : lines;
  const older = mine ? mine.more : more;
  /* A burst of one actor's edits shares a version, and each save still has
     its line. They are one edit, so they are drawn once, where the newest is. */
  const drawn = new Set<string>();
  const shown = (whose === "all" ? held : held.filter((line) => line.actor?.kind === whose)).filter(
    (line) => {
      const versionId = versionOf(line);
      if (!versionId) return true;
      if (drawn.has(versionId)) return false;
      drawn.add(versionId);
      return true;
    },
  );

  async function showOlder() {
    if (loading) return;
    const last = held.at(-1);
    if (!last) return;
    setLoading(true);
    setFailed(false);
    try {
      const page = await api.get<{ activity: ActivityDTO[]; more: boolean }>(
        `/api/tasks/${taskId}/activity?before=${last.id}`,
      );
      setKept((current) => {
        const base = current?.taskId === taskId ? current.rows : [];
        const rows = [...lines, ...base.filter((line) => !fresh.has(line.id))];
        // A page asked for after another task opened, or twice, is dropped.
        if (rows.at(-1)?.id !== last.id) return current;
        return { taskId, rows: [...rows, ...page.activity], more: page.more };
      });
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  if (held.length === 0) {
    return (
      <div className={styles.feed}>
        <p className={styles.activityEmpty}>No activity yet.</p>
      </div>
    );
  }

  const nameOf = (id: unknown) => {
    const person = personOf(id, members, former);
    return person ? personName(person) : null;
  };

  return (
    <div className={styles.feed} data-testid="activity-feed">
      <span id={groupLabel} hidden>
        Whose activity
      </span>
      <div
        className={`${controlStyles.seg} ${styles.activityWhose}`}
        role="group"
        aria-labelledby={groupLabel}
      >
        {WHOSE.map((option) => {
          const on = whose === option.id;
          return (
            <button
              key={option.id}
              type="button"
              className={`${controlStyles.segItem} ${
                on ? `${controlStyles.segItemOn} ${controlStyles.picked}` : ""
              }`}
              style={{ "--c": "var(--accent)" } as React.CSSProperties}
              aria-pressed={on}
              onClick={() => setWhose(option.id)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {shown.length === 0 && (
        <p className={styles.activityEmpty}>
          {whose === "agent"
            ? "No agent wrote any of these lines."
            : "No person wrote any of these lines."}
        </p>
      )}
      {shown.map((entry) => {
        const versionId = versionOf(entry);
        const open = !!versionId && opened.has(versionId);
        return (
          <Fragment key={entry.id}>
            <div className={styles.activityRow} data-testid="activity-line">
              <span className={styles.activityTime}>{relativeTime(entry.createdAt)}</span>
              <span className={styles.activityFace}>
                {entry.actor && (
                  <Avatar
                    name={entry.actor.name}
                    color={entry.actor.color}
                    emoji={entry.actor.emoji}
                    kind={entry.actor.kind}
                    gone={!members.some((m) => m.id === entry.actor!.id)}
                    size={18}
                  />
                )}
              </span>
              <span className={styles.activityText}>
                {withActor(activityWords(entry, projectName, nameOf), entry.actor).map((s, i) =>
                  "who" in s ? (
                    <span key={i} className={styles.activityWho}>
                      {s.who}
                    </span>
                  ) : s.tone ? (
                    <span
                      key={i}
                      className={s.tone === "now" ? styles.activityNow : styles.activityWas}
                    >
                      {s.text}
                    </span>
                  ) : (
                    s.text
                  ),
                )}
                {entry.via && <span className={styles.via}> via {entry.via}</span>}
                {versionId && (
                  <ChangesToggle
                    open={open}
                    onToggle={() =>
                      setOpened((was) => {
                        const next = new Set(was);
                        if (next.has(versionId)) next.delete(versionId);
                        else next.add(versionId);
                        return next;
                      })
                    }
                  />
                )}
              </span>
            </div>
            {versionId && open && (
              <DescriptionChanges
                versionId={versionId}
                versions={versions}
                current={current}
                mayEdit
                meId={meId}
                putBack={putBack}
              />
            )}
          </Fragment>
        );
      })}
      {older && (
        <button
          type="button"
          className={styles.runMore}
          disabled={loading}
          data-testid="activity-older"
          onClick={() => void showOlder()}
        >
          {failed ? "Those lines did not load. Try again" : "Show older"}
        </button>
      )}
    </div>
  );
});

/**
 * The runs that are over, newest first.
 *
 * A row is a record and reads like one: who, when, how long, how it ended and
 * what it set out to do. A failed run gets no colour of its own — the strip on
 * a card uses colour to say something is alive now, and a record in red would
 * shout about yesterday. Pressing a row opens the plan and the log as they
 * were left, one row at a time, because two open rows are a list nobody can
 * read.
 */
function PastRuns({
  taskId,
  runs,
  total,
}: {
  taskId: string;
  runs: AgentRunRowDTO[];
  total: number;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  /* Every row shown once somebody asked for more, newest first. A reload
     hands back only the newest twenty, and a run that closes meanwhile
     pushes the twentieth out of them, so the rest are kept here. */
  const [kept, setKept] = useState<{ taskId: string; rows: AgentRunRowDTO[] } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const fresh = new Set(runs.map((run) => run.id));
  const shown =
    kept?.taskId === taskId ? [...runs, ...kept.rows.filter((run) => !fresh.has(run.id))] : runs;

  async function showMore() {
    if (loadingMore) return;
    const last = shown.at(-1);
    if (!last) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await api.get<{ runs: AgentRunRowDTO[]; more: boolean }>(
        `/api/tasks/${taskId}/runs?before=${last.id}`,
      );
      setKept((current) => {
        const base = current?.taskId === taskId ? current.rows : [];
        const rows = [...runs, ...base.filter((run) => !fresh.has(run.id))];
        // A page asked for after another task opened, or twice, is dropped.
        if (rows.at(-1)?.id !== last.id) return current;
        return { taskId, rows: [...rows, ...page.runs] };
      });
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }
  /* What the opened rows answered. A run that is over never changes, so it is
     read once and kept for as long as the panel is on this task. */
  const [seen, setSeen] = useState<Record<string, AgentRunDetailDTO>>({});
  const [failed, setFailed] = useState<string | null>(null);

  async function press(runId: string) {
    if (openId === runId) {
      setOpenId(null);
      return;
    }
    setOpenId(runId);
    setFailed(null);
    if (seen[runId]) return;
    try {
      const res = await api.get<{ run: AgentRunDetailDTO }>(`/api/runs/${runId}`);
      setSeen((current) => ({ ...current, [runId]: res.run }));
    } catch {
      setFailed(runId);
    }
  }

  return (
    <div className={styles.past} data-testid="panel-past-runs">
      <Label data-testid="past-runs-total">Earlier runs · {Math.max(total, shown.length)}</Label>
      {shown.map((run) => {
        const words = pastRunWords(run);
        const open = openId === run.id;
        const detail = seen[run.id];
        return (
          <div key={run.id} className={styles.pastItem}>
            <button
              className={styles.pastRow}
              data-testid="past-run"
              aria-expanded={open}
              onClick={() => void press(run.id)}
            >
              <Avatar
                name={run.agent.name}
                color={run.agent.color}
                emoji={run.agent.emoji}
                size={16}
                kind="agent"
              />
              <span className={styles.pastAgent}>{run.agent.name}</span>
              <span className={styles.pastDot}>·</span>
              <span className={styles.pastWhen}>{words.when}</span>
              <span className={styles.pastDot}>·</span>
              <span className={styles.pastWhen}>{words.length}</span>
              <span className={styles.pastDot}>·</span>
              <span className={styles.pastEnded}>{firstUp(words.ended)}</span>
              {/* The goal takes the rest of the line, and a line of its own
                  on a screen too narrow to hold both. */}
              <span className={styles.pastGoal}>{run.goal}</span>
            </button>
            {open && (
              <div className={styles.pastOpen} data-testid="past-run-open">
                {detail ? (
                  <>
                    {detail.steps.length > 0 && (
                      <RunPlan steps={detail.steps} color={run.agent.color} />
                    )}
                    <RunLog runId={detail.id} log={detail.log} more={detail.logMore} />
                    {detail.steps.length === 0 && detail.log.length === 0 && (
                      <span className={styles.runNote}>This run left no plan and no log.</span>
                    )}
                  </>
                ) : (
                  <span className={styles.runNote}>
                    {failed === run.id ? "That run did not load." : "Loading…"}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
      {shown.length < total && (
        <button
          className={styles.runMore}
          disabled={loadingMore}
          data-testid="past-runs-more"
          onClick={() => void showMore()}
        >
          {moreFailed ? "Those runs did not load. Try again" : "Show 20 more"}
        </button>
      )}
    </div>
  );
}

/**
 * What a text save comes back with. `changed` means somebody else wrote the
 * field after this tab started typing, so nothing was written.
 */
type Saved = "saved" | "changed" | "failed";

/**
 * How long ago an archived task was archived. Its own component, so the clock
 * it reads draws these words and not the panel. "just now" becomes "1 minute
 * ago" without a reload.
 */
function ArchivedAgo({ archivedAt }: { archivedAt: string }) {
  const now = useNow(true, MINUTE_TICK);
  /* The words come from a clock, and the server reads its clock a moment
     before the browser reads its own. React is told so, rather than being
     left to find the two texts disagree on a boundary. */
  return <span suppressHydrationWarning>Archived {longAgo(archivedAt, now)}</span>;
}

/**
 * When the task was made, by whom, and when somebody last did something to
 * it. Its own component, so the clock it reads re-renders this line and not
 * the panel. The hovers give the whole moment in the project's zone, because
 * "2 hours ago" is a reading of the reader's clock and a day is the project's.
 */
function TaskStamp({
  createdAt,
  updatedAt,
  creator,
  timeZone,
}: {
  createdAt: string;
  updatedAt: string;
  creator: string | null;
  timeZone: string;
}) {
  const now = useNow(true, MINUTE_TICK);
  return (
    <div className={styles.stamp} data-testid="task-stamp">
      <span title={fullTime(createdAt, timeZone)} data-testid="task-made">
        Made {shortDay(createdAt, timeZone, now)}
        {creator && ` by ${creator}`}
      </span>
      <span className={styles.archivedSep}>·</span>
      {/* Read from a clock, as the archived row is. */}
      <span
        title={fullTime(updatedAt, timeZone)}
        data-testid="task-changed"
        suppressHydrationWarning
      >
        changed {longAgo(updatedAt, now)}
      </span>
    </div>
  );
}

/**
 * A text save that was refused, asked in place. The field turns into the
 * question the way a row does in `ConfirmRow`: the board has no dialogs, and
 * the answer belongs where the words are. It shows the saved text above the
 * words that were not saved, so the choice is made with both in view.
 *
 * The saved text is read live. If a third change lands while this is open,
 * the text above moves with it, and **Keep mine** sends against that one.
 */
function ChangedWhileTyping({
  theirs,
  mine,
  by,
  onKeep,
  onTake,
}: {
  theirs: string;
  mine: string;
  by: string | null;
  onKeep: () => void;
  onTake: () => void;
}) {
  /* Escape answers nothing here: either answer throws somebody's words away,
     and the panel would close on the key and take the unsaved words with it.
     So the key stops at the question, as it does in a `ConfirmRow`. */
  function holdEscape(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div
      className={styles.changed}
      role="group"
      aria-label="This changed while you typed"
      data-testid="changed-while-typing"
      onKeyDown={holdEscape}
    >
      <span className={styles.changedSay}>
        This changed while you typed{by ? `. ${by} saved it first` : ""}.
      </span>
      <span className={styles.changedLabel}>Saved</span>
      <div className={styles.changedText} data-testid="changed-theirs">
        {theirs || "Nothing"}
      </div>
      <span className={styles.changedLabel}>Yours</span>
      <div className={styles.changedText} data-testid="changed-mine">
        {mine || "Nothing"}
      </div>
      <div className={styles.changedActions}>
        <Button autoFocus onClick={onKeep}>
          Keep mine
        </Button>
        <Button variant="ghost" onClick={onTake}>
          Take theirs
        </Button>
      </div>
    </div>
  );
}

/**
 * Says which field this tab is typing in while `field` is set, and that it
 * left when it is not. The cleanup is what covers a box that closes without a
 * blur, as the description does on Escape.
 */
function useSayField(field: string | null, inField: (field: string | null) => void) {
  useEffect(() => {
    if (!field) return;
    inField(field);
    return () => inField(null);
  }, [field, inField]);
}

/**
 * Who else is typing in this field. Words only, in the same place under every
 * kind of field, and nothing is disabled: the save guard answers the rare
 * case where both save.
 */
function EditingSign({ said, item = false }: { said: string | null; item?: boolean }) {
  if (!said) return null;
  return (
    <div
      className={`${styles.editing} ${item ? styles.editingItem : ""}`}
      data-testid="editing-sign"
      role="status"
    >
      {said}
    </div>
  );
}

function TitleField({
  taskId,
  value,
  changedBy,
  sign,
  inField,
  onCommit,
  onLeave,
  focusOnOpen,
}: {
  taskId: string;
  value: string;
  changedBy: string | null;
  sign: string | null;
  inField: (field: string | null) => void;
  onCommit: (text: string, base: string) => Promise<Saved>;
  onLeave: () => void;
  /** False when the panel was opened to answer, and the comment box takes it. */
  focusOnOpen: boolean;
}) {
  const [focused, setFocused] = useState(false);
  /* The focus the opening put here, before anybody touched the box. Opening a
     task is reading it, so it tells nobody "is editing the title", and one
     Escape still closes the panel as it did before the title took the focus. */
  const [arrived, setArrived] = useState(false);
  /* A task that opens puts the focus on its title, so a keyboard lands on the
     task it asked for and a screen reader reads its name. A phone is left
     alone: there the focus would push a keyboard up over the panel. The box
     is a lazy editor, so it takes the focus as it mounts. */
  const [autoFocus] = useState(
    () =>
      focusOnOpen &&
      typeof window !== "undefined" &&
      !window.matchMedia?.("(pointer: coarse)").matches,
  );
  const opening = useRef(autoFocus);
  /* The editor lands a moment after the panel opens. If the focus moved on
     in that moment, to a box somebody pressed, the title leaves it there. */
  const [focusBefore] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  const takeFocus = () => {
    const now = document.activeElement;
    const kept = autoFocus && (now === focusBefore || now === document.body || now === null);
    opening.current = kept;
    return kept;
  };
  useSayField(focused && !arrived ? "title" : null, inField);
  const [draft, setDraft] = useState(value);
  /* Whether this tab typed in the box since its last save. A click is not an
     edit: the draft it leaves behind goes stale the moment an agent or
     another person renames the task, and writing it back would undo them. */
  const [typed, setTyped] = useState(false);
  /* The title the typing started from. The save sends it, and the server
     writes only if the title still says it. */
  const base = useRef(value);
  /* The words on their way, shown until the answer lands, so the old title
     does not come back for the length of one round trip. */
  const [sending, setSending] = useState<string | null>(null);
  /* Words the server refused because the title changed under them. */
  const [mine, setMine] = useState<string | null>(null);
  const ref = useRef<TextBox>(null);
  /* The title draws its chips as the page does, from the same people. */
  const { people } = useCardLook();
  const preview = useMemo(() => previewContextFor([], null, () => {}, people), [people]);

  function startTyping() {
    if (!typed) base.current = sending ?? value;
    setTyped(true);
    setArrived(false);
  }

  /* Escape blurs the field, and the blur is what saves. The draft is state, so
     it still holds the thrown-away words while that blur runs; a ref changes
     at once, so the blur reads this instead. Focusing the field again clears
     it. */
  const thrown = useRef(false);

  /* The field shows what the task says, and the draft only while somebody is
     writing in it. A title another person changed is therefore on screen at
     once, even under a cursor that typed nothing, and never has to be copied
     into the draft afterwards. */
  const text = typed ? draft : (sending ?? value);

  /* The words that still need a save: trimmed, and different both from what
     the typing started from and from what the title says now. */
  function unsaved() {
    const edit = editedText(draft, value);
    return edit && edit !== base.current ? edit : null;
  }

  async function save(edit: string, from: string) {
    setSending(edit);
    const answer = await onCommit(edit, from);
    setSending(null);
    if (answer === "changed") setMine(edit);
  }

  /* The blur that saves this field never comes when the tab is closed on it,
     so the same words go out on the way off the page. Escape throws them
     away, and a box nobody typed in has nothing to send. It carries the base
     too. A refusal then cannot be shown, because the tab is gone, and that is
     accepted: whoever saved first keeps their words. */
  useSaveOnLeave(() => {
    if (!typed || thrown.current) return null;
    const edit = unsaved();
    return edit
      ? {
          method: "PATCH",
          url: `/api/tasks/${taskId}`,
          body: { title: edit, baseTitle: base.current },
        }
      : null;
  });

  if (mine !== null)
    return (
      <>
        <ChangedWhileTyping
          theirs={value}
          mine={mine}
          by={changedBy}
          onKeep={() => {
            setMine(null);
            void save(mine, value);
          }}
          onTake={() => setMine(null)}
        />
        <EditingSign said={sign} />
      </>
    );

  return (
    <>
      {/* One line of plain words in storage, drawn as a live line, so a
          name reads as a chip while somebody writes too. A name picked from
          the list is typing, so the blur, or the closed tab, saves it. */}
      <div onPointerDown={() => setArrived(false)}>
        <MarkdownBox
          taskId={taskId}
          value={text}
          send={(write) => write()}
          live
          line
          preview={preview}
          boxRef={ref}
          className={styles.title}
          data-testid="task-title"
          aria-label="Title"
          autoFocus={takeFocus}
          waiting={<MentionText text={text} people={people} />}
          onChange={(next) => {
            setDraft(next);
            startTyping();
          }}
          onFocus={() => {
            setArrived(opening.current);
            opening.current = false;
            thrown.current = false;
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            setArrived(false);
            setTyped(false);
            if (!typed || thrown.current) return;
            const edit = unsaved();
            if (edit) void save(edit, base.current);
          }}
          onKeyDown={(e) => {
            const box = e.target as HTMLElement;
            if (e.key === "Enter") {
              e.preventDefault();
              box.blur();
            }
            if (e.key === "Escape" && arrived && !typed) {
              e.preventDefault();
              onLeave();
              return;
            }
            if (e.key === "Escape") {
              thrown.current = true;
              box.blur();
            }
          }}
        />
      </div>
      <EditingSign said={sign} />
    </>
  );
}

const Description = memo(function Description({
  taskId,
  value,
  changedBy,
  sign,
  inField,
  links,
  counted,
  files,
  reload,
  onCommit,
}: {
  taskId: string;
  value: string;
  changedBy: string | null;
  sign: string | null;
  inField: (field: string | null) => void;
  links: TaskKeyLinks;
  counted: Counted;
  files: FileFacts[];
  reload: () => Promise<void>;
  onCommit: (text: string, base: string) => Promise<Saved>;
}) {
  const mod = useModKey();
  /* The box is always on screen, so it is the focus that says somebody is
     in it, whether or not a key was pressed: the sign is there so that two
     people do not start at once. */
  const [focused, setFocused] = useState(false);
  useSayField(focused ? "description" : null, inField);
  const [draft, setDraft] = useState(value);
  /* Whether this tab typed since the box last saved. Going into it is not an
     edit, and the draft it leaves behind goes stale the moment somebody else
     writes the description. */
  const [typed, setTyped] = useState(false);
  /* The description the typing started from, as in the title. */
  const base = useRef(value);
  /* The words on their way, drawn until the answer lands. */
  const [sending, setSending] = useState<string | null>(null);
  /* Words the server refused because the description changed under them. */
  const [mine, setMine] = useState<string | null>(null);
  const ref = useRef<TextBox>(null);
  /* Read mode is the person's, for every task, until the tab closes. */
  const locked = useSyncExternalStore(onReadMode, readModeOn, readModeOnServer);
  /* A press on the locked words says why nothing types. */
  const [asked, setAsked] = useState(false);
  /* Edit puts the caret in the box the editor draws next. */
  const wake = useRef(false);
  /* Another task in the panel starts the box over: a key clicked in the
     words opens it here, and nothing typed for this task may follow. */
  const [of, setOf] = useState(taskId);
  const task = useRef(taskId);
  task.current = taskId;
  if (of !== taskId) {
    setOf(taskId);
    setFocused(false);
    setTyped(false);
    setDraft(value);
    setSending(null);
    setMine(null);
    setAsked(false);
    base.current = value;
  }
  const shown = sending ?? value;

  /* The editor is a chunk of its own. Asking for it as the panel opens means
     the rendered words stand in for it for as short a time as can be. */
  useEffect(() => {
    void loadLiveEditor();
  }, []);

  const filesAndKeys = usePreview(files, links);
  /* Only the description sizes an image: a comment keeps its images as they came. */
  const preview = useMemo(() => ({ ...filesAndKeys, sizes: true }), [filesAndKeys]);
  const { people } = useCardLook();

  function startTyping() {
    if (!typed) base.current = shown;
    setTyped(true);
  }

  /* A name picked from the list is typing, as it is in the title, and so is
     the line an upload writes. */
  function typing(text: string) {
    setDraft(text);
    startTyping();
  }

  /* Files still on their way, and a blur that came while they were. The
     words hold an upload line until the file is ready, so the save waits for
     it rather than writing the line into the description. */
  const [uploading, setUploading] = useState(0);
  const held = useRef(false);

  /* The editor shows what the task says until somebody types, so a
     description another person wrote is on screen at once. */
  const text = typed ? draft : shown;

  /* An empty description is an answer here, so this asks whether the words
     changed rather than whether there are any. */
  const owes = typed && draft !== value && draft !== base.current;

  async function save(words: string, from: string) {
    const asked = taskId;
    setSending(words);
    const answer = await onCommit(words, from);
    // An answer about the task before this one has nothing to draw here.
    if (task.current !== asked) return;
    setSending(null);
    if (answer === "changed") setMine(words);
  }

  /* The same missing blur as the title, with the same base, and the same
     refusal nobody is left to see. An upload dies with the tab, so its line
     is not part of what is saved. */
  const leaving = withoutUploadLines(draft);
  useSaveOnLeave(() =>
    typed && leaving !== value && leaving !== base.current
      ? {
          method: "PATCH",
          url: `/api/tasks/${taskId}`,
          body: { description: leaving, baseDescription: base.current },
        }
      : null,
  );

  /* Escape throws the draft away, and the blur it ends with saves nothing. */
  const thrown = useRef(false);

  function close(words = draft) {
    setTyped(false);
    if (words !== value && words !== base.current) void save(words, base.current);
  }

  /* The last file is in. The box hands over its words as they are now,
     because this render's draft still holds the upload line. */
  function uploaded(count: number, words?: string) {
    setUploading(count);
    if (count > 0 || !held.current) return;
    held.current = false;
    // Somebody who came back into the box is still writing.
    if (words !== undefined && !ref.current?.owns?.(document.activeElement)) close(words);
  }

  /* A file on its way lives in the editor, so the box stays open for it. */
  const reading = locked && uploading === 0;

  function lock() {
    // The words typed are saved first, as a blur saves them.
    if (owes) close();
    setAsked(false);
    setReadMode(true);
  }
  function unlock() {
    setAsked(false);
    wake.current = true;
    setReadMode(false);
  }

  return (
    <div className={`${styles.block} ${styles.descBlock}`}>
      <div className={styles.blockHead}>
        <Label>Description</Label>
        {/* By the word it locks, so it reads as part of the heading. */}
        <IconButton
          label="Read mode"
          title={locked ? "Edit description" : "Read mode"}
          aria-pressed={locked}
          disabled={uploading > 0}
          className={`${styles.readLock} ${locked ? styles.iconButtonOn : ""}`}
          data-testid="read-mode"
          onClick={() => (locked ? unlock() : lock())}
        >
          <LockIcon shut={locked} />
        </IconButton>
        {reading && (
          <span className={styles.readWord} data-testid="read-mode-word">
            Read mode
          </span>
        )}
        <span className={styles.spacer} />
        {/* Locked, there is nothing to save and nothing written in Markdown. */}
        {!reading && (
          <span className={styles.hint}>
            {/* Shown with the focus, so the browser has the word by then.
                The words come first, so the MD that stays holds the edge. */}
            <span className={styles.hintWords}>{`${mod ?? "Ctrl"} + Enter saves`}</span>
            <span className={styles.kbd} title="Written in Markdown">
              MD
            </span>
          </span>
        )}
      </div>
      {mine !== null ? (
        <ChangedWhileTyping
          theirs={value}
          mine={mine}
          by={changedBy}
          onKeep={() => {
            setMine(null);
            void save(mine, value);
          }}
          onTake={() => setMine(null)}
        />
      ) : reading ? (
        <>
          {asked && (
            <div
              className={styles.readStrip}
              role="status"
              data-testid="read-mode-said"
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                // The strip is answered: the panel stays open.
                e.preventDefault();
                e.stopPropagation();
                setAsked(false);
              }}
            >
              <span className={styles.readStripWords}>
                Read mode is on, so this can&apos;t be edited.
              </span>
              <Button variant="ghost" className={styles.readEdit} onClick={unlock}>
                <PencilIcon />
                Edit
              </Button>
            </div>
          )}
          <div
            className={`${styles.descEditor} ${styles.descLive} ${styles.descRead}`}
            data-testid="description-read"
            onClick={(e) => {
              // A link, a file or a picture answers the press itself.
              if ((e.target as Element).closest?.("a, img, video, button, summary, input")) return;
              // Somebody selecting words to copy is reading.
              if (window.getSelection()?.toString()) return;
              setAsked(true);
            }}
          >
            {shown.trim() && <Markdown text={shown} links={links} files={files} people={people} />}
          </div>
        </>
      ) : (
        <MarkdownBox
          key={taskId}
          autoFocus={() => wake.current}
          boxRef={ref}
          live
          preview={preview}
          taskId={taskId}
          send={counted}
          className={`${styles.descEditor} ${styles.descLive}`}
          value={text}
          placeholder="Add a description…"
          waiting={
            text.trim() ? (
              <Markdown text={text} links={links} files={files} people={people} />
            ) : (
              <span className={styles.descEmpty}>Add a description…</span>
            )
          }
          onChange={typing}
          onUploading={uploaded}
          onUploaded={() => void reload()}
          onFocus={() => {
            held.current = false;
            wake.current = false;
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            if (thrown.current) {
              thrown.current = false;
              return;
            }
            if (uploading > 0) {
              /* The box keeps the line, but what was typed is saved now: a
                 panel closed before the file lands raises no second blur.
                 The file's line follows when it is ready. */
              held.current = true;
              if (typed && leaving !== value && leaving !== base.current) {
                const from = base.current;
                base.current = leaving;
                void save(leaving, from);
              }
            } else if (owes) close();
            else close(value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              (e.target as HTMLElement).blur();
            }
            if (e.key === "Escape") {
              /* The saved words go back in, and the blur that leaves the box
                 is told to save nothing: a blur that saved would be the
                 title's bug. */
              e.preventDefault();
              thrown.current = true;
              setDraft(value);
              setTyped(false);
              (e.target as HTMLElement).blur();
            }
          }}
        />
      )}
      <EditingSign said={sign} />
    </div>
  );
});

/** Two links of a chain: the offer is a link, not one more checklist box. */
function LinkIcon({ bare = false }: { bare?: boolean }) {
  return (
    <svg
      aria-hidden
      className={bare ? undefined : styles.linkIcon}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
    >
      <path
        d="M6 8a2.5 2.5 0 003.5 0l2-2A2.5 2.5 0 008 2.5l-.8.8M8 6a2.5 2.5 0 00-3.5 0l-2 2A2.5 2.5 0 006 11.5l.8-.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The tick in a done box. Drawn, because a glyph sits off centre at 14px. */
function Tick({ size = 10 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 10 10" fill="none">
      <path
        d="M2 5.2l2 2L8 3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Checklist({
  taskId,
  items,
  loading,
  reload,
  counted,
  onError,
  signOf,
  inField,
}: {
  taskId: string;
  items: ChecklistItemDTO[];
  loading: boolean;
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  signOf: (itemId: string) => string | null;
  inField: (field: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  useSayField(editingId ? checklistField(editingId) : null, inField);
  const editBox = useRef<HTMLInputElement>(null);
  /* Only what this tab typed may be written back, as everywhere else. */
  const [typed, setTyped] = useState(false);
  /* The words the open box started from. The box holds its own words and
     does not follow a change that lands while it is open, so the base is what
     it opened with rather than what the item says when the typing starts. */
  const base = useRef("");
  /* Words the server refused because the item changed under them. There is
     no feed line for an item's words, so the question names nobody. */
  const [changed, setChanged] = useState<{ id: string; mine: string } | null>(null);

  /* One item is edited at a time, so opening or closing a box starts the
     question again. */
  function editItem(item: ChecklistItemDTO | null) {
    setEditingId(item?.id ?? null);
    setTyped(false);
    if (item) {
      base.current = item.text;
      setChanged(null);
    }
  }
  /* A box ticks before the server answers. The change is kept beside the list
     it was made on, so the next read of the task replaces both at once: a list
     that came back is never drawn under a tick it already carries. */
  const [edited, setEdited] = useState<{
    of: ChecklistItemDTO[];
    list: ChecklistItemDTO[];
  } | null>(null);
  const local = edited?.of === items ? edited.list : items;

  const change = useCallback(
    (next: (list: ChecklistItemDTO[]) => ChecklistItemDTO[]) => {
      setEdited((current) => ({
        of: items,
        list: next(current?.of === items ? current.list : items),
      }));
    },
    [items],
  );

  const done = local.filter((i) => i.done).length;

  /* One item is edited at a time, and its box holds its own words, so the
     leave reads that box. An emptied box deletes the item on blur; leaving
     the page must not, because a delete is not a save. */
  useSaveOnLeave(() => {
    const item = local.find((i) => i.id === editingId);
    if (!item || !typed) return null;
    const edit = editedText(editBox.current?.value ?? "", item.text);
    /* The base goes too. A refusal here cannot be shown, because the tab is
       gone, and that is accepted: whoever saved first keeps their words. */
    return edit && edit !== base.current
      ? {
          method: "PATCH",
          url: `/api/checklist/${item.id}`,
          body: { text: edit, baseText: base.current },
        }
      : null;
  });

  async function saveText(id: string, text: string, from: string) {
    try {
      await counted(() => api.patch(`/api/checklist/${id}`, { text, baseText: from }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setChanged({ id, mine: text });
      else onError(err instanceof Error ? err.message : "The checklist did not save.");
    }
    await reload();
  }

  async function run(work: () => Promise<unknown>) {
    try {
      await counted(work);
      await reload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "The checklist did not save.");
      await reload();
    }
  }

  return (
    <div className={`${styles.block} ${styles.checklist}`}>
      <div className={styles.blockHead}>
        <Label>Checklist</Label>
        <span className={styles.spacer} />
        {local.length > 0 && (
          <span
            className={`${styles.count} ${
              done === local.length ? styles.countAll : done > 0 ? styles.countSome : ""
            }`}
          >
            {done} / {local.length}
          </span>
        )}
      </div>

      {local.length > 0 && (
        <Meter
          className={styles.progress}
          done={done}
          total={local.length}
          color={done === local.length ? "var(--shipped)" : undefined}
        />
      )}

      {loading && local.length === 0 && <span className={styles.quiet}>Loading…</span>}

      {local.map((item) => (
        <Fragment key={item.id}>
          <div className={styles.check}>
            <button
              className={`${styles.box} ${item.done ? styles.boxOn : ""}`}
              aria-label={item.done ? "Mark as open" : "Mark as done"}
              onClick={() => {
                change((list) => list.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)));
                void run(() => api.patch(`/api/checklist/${item.id}`, { done: !item.done }));
              }}
            >
              {item.done && <Tick />}
            </button>
            {changed?.id === item.id ? (
              <ChangedWhileTyping
                theirs={item.text}
                mine={changed.mine}
                by={null}
                onKeep={() => {
                  setChanged(null);
                  void saveText(item.id, changed.mine, item.text);
                }}
                onTake={() => setChanged(null)}
              />
            ) : editingId === item.id ? (
              <input
                ref={editBox}
                className={styles.checkInput}
                aria-label="Checklist item"
                autoFocus
                defaultValue={item.text}
                onChange={() => setTyped(true)}
                onBlur={(e) => {
                  const text = e.target.value.trim();
                  const from = base.current;
                  editItem(null);
                  if (!text) void run(() => api.del(`/api/checklist/${item.id}`));
                  else if (text !== item.text && text !== from) void saveText(item.id, text, from);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") editItem(null);
                }}
              />
            ) : (
              <span
                className={`${styles.checkText} ${item.done ? styles.checkDone : ""}`}
                onClick={() => editItem(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  // Space would scroll the panel as well as open the box.
                  e.preventDefault();
                  editItem(item);
                }}
              >
                {item.text}
              </span>
            )}
            <IconButton
              danger
              className={styles.checkRemove}
              label={`Remove ${item.text}`}
              title="Remove"
              onClick={() => {
                change((list) => list.filter((i) => i.id !== item.id));
                void run(() => api.del(`/api/checklist/${item.id}`));
              }}
            >
              ✕
            </IconButton>
          </div>
          <EditingSign said={signOf(item.id)} item />
        </Fragment>
      ))}

      {adding ? (
        <div className={styles.check}>
          <span className={styles.boxDash} />
          <input
            className={styles.checkInput}
            aria-label="New checklist item"
            autoFocus
            value={draft}
            placeholder="What has to be true?"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              const text = draft.trim();
              setDraft("");
              setAdding(false);
              if (text) void run(() => api.post(`/api/tasks/${taskId}/checklist`, { text }));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const text = draft.trim();
                if (text) {
                  setDraft("");
                  void run(() => api.post(`/api/tasks/${taskId}/checklist`, { text }));
                }
                e.preventDefault();
              }
              if (e.key === "Escape") {
                setDraft("");
                setAdding(false);
              }
            }}
          />
        </div>
      ) : (
        <button className={styles.addItem} onClick={() => setAdding(true)}>
          <span className={styles.boxDash} />
          Add item
        </button>
      )}
    </div>
  );
}

/* The page draws files and keys from these, so a live box does too. Both
   lists change with a board read, not with a key pressed in the box. */
function usePreview(files: FileFacts[], links: TaskKeyLinks) {
  const { projectId, projectKey, keys, open } = links;
  const { people } = useCardLook();
  return useMemo(
    () =>
      previewContextFor(
        files,
        { projectId, projectKey, keys: keys ? keys.split(" ") : [] },
        (key) => {
          open(key);
        },
        people,
      ),
    [files, projectId, projectKey, keys, open, people],
  );
}

const Comments = memo(function Comments({
  taskId,
  detail,
  files,
  me,
  links,
  reload,
  counted,
  onError,
  focus,
  onFocused,
  marked,
  onCopyLink,
  project,
}: {
  taskId: string;
  detail: TaskDetailDTO;
  files: FileFacts[];
  me: { id: string; name: string; color: string; emoji: string | null };
  links: TaskKeyLinks;
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  /** The panel was opened to answer an agent, and the box is owed the focus. */
  focus: boolean;
  onFocused: () => void;
  /** The comment a link opened the task at, and which reading asked. */
  marked: { id: string; n: number } | null;
  onCopyLink: (commentId: string) => Promise<void>;
  project: PanelProject;
}) {
  const mod = useModKey();
  /* A note can be long, and a create is not a save, so the words wait in the
     browser until you send them rather than being sent when the tab goes. */
  const [draft, setDraft] = useDraft(commentDraftKey(project.id, taskId));
  const [busy, setBusy] = useState(false);
  const box = useRef<TextBox>(null);
  const preview = usePreview(files, links);
  /* Files still on their way. The draft holds a line for each until it is
     ready, and a note sent with that line would point at nothing. */
  const [uploading, setUploading] = useState(0);
  /* A line nothing is uploading for any more — the tab went to Activity, or
     the panel closed, while a file was on its way — is not shown again. */
  const note = uploading > 0 ? draft : withoutUploadLines(draft);
  /* Unlike the title, this takes the focus on a phone too: somebody who
     picked a question asked to write the answer. */
  /* The editor is a lazy chunk, so the box may not be drawn yet. Then it
     takes the focus itself, as it is drawn. */
  const [focusOnDraw, setFocusOnDraw] = useState(false);
  useEffect(() => {
    if (!focus) return;
    if (box.current) box.current.focus();
    else setFocusOnDraw(true);
    onFocused();
  }, [focus, onFocused]);
  const agentAtWork = detail.run !== null;
  const waitingFor = detail.run?.status === "waiting" ? detail.run.agent.name : null;

  async function send() {
    const text = note.trim();
    if (!text || busy || uploading > 0) return;
    setBusy(true);
    try {
      await counted(() => api.post(`/api/tasks/${taskId}/comments`, { body: text }));
      setDraft("");
      await reload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "The comment did not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.feed}>
      {detail.comments.map((comment) => (
        <CommentItem
          key={comment.id}
          taskId={taskId}
          comment={comment}
          mine={comment.author?.id === me.id}
          links={links}
          files={files}
          reload={reload}
          counted={counted}
          onError={onError}
          marked={marked?.id === comment.id ? marked.n : 0}
          onCopyLink={onCopyLink}
          project={project}
        />
      ))}

      <div className={styles.composer}>
        <Avatar name={me.name} color={me.color} emoji={me.emoji} size={24} />
        <div className={styles.composerBox}>
          {/* A name picked from the list and an upload line are typing, so
              they go into the draft and survive a closed tab like the rest. */}
          <MarkdownBox
            boxRef={box}
            live
            preview={preview}
            taskId={taskId}
            send={counted}
            onUploading={setUploading}
            onUploaded={() => void reload()}
            className={`${styles.descEditor} ${styles.composerInput}`}
            data-testid="comment-box"
            aria-label="Comment"
            autoFocus={focusOnDraw}
            value={note}
            placeholder={
              waitingFor
                ? `Answer ${waitingFor}…`
                : agentAtWork
                  ? "Leave a note for the agent…"
                  : "Leave a note…"
            }
            onChange={setDraft}
            onKeyDown={(e) => {
              /* The list has the keys while it is open, so Enter picks a
                 name. ⌘ or Ctrl + Enter still sends, which is how a note ends. */
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className={styles.composerFoot}>
            <span className={styles.footHint}>
              Markdown
              {/* The server does not know the machine, so the key waits for
                  the browser rather than naming the wrong one. */}
              {mod && ` · ${mod} + Enter to send`}
            </span>
            <span className={styles.spacer} />
            {/* It says why it waits, rather than waiting in silence. */}
            <Button
              onClick={() => void send()}
              disabled={!note.trim() || busy || uploading > 0}
              title={uploading > 0 ? "A file is still uploading" : undefined}
            >
              {uploading > 0 ? "Uploading…" : "Comment"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});

/**
 * One comment. A comment is a comment: the description is edited in its own
 * box, so nothing here writes it.
 *
 * Its author can edit it in place. Update and Mod + Enter save, Cancel and
 * Escape put the old words back, and a blur saves nothing: a comment is a
 * sentence somebody signed, and a misclick must not rewrite it. Only the
 * author, because an admin may take a comment down but never put words in it.
 */
const CommentItem = memo(function CommentItem({
  taskId,
  comment,
  mine,
  links,
  files,
  reload,
  counted,
  onError,
  marked,
  onCopyLink,
  project,
}: {
  taskId: string;
  comment: TaskDetailDTO["comments"][number];
  mine: boolean;
  links: TaskKeyLinks;
  files: FileFacts[];
  reload: () => Promise<void>;
  counted: Counted;
  onError: (message: string) => void;
  /** Above zero while a link points here; a new number points again. */
  marked: number;
  onCopyLink: (commentId: string) => Promise<void>;
  project: PanelProject;
}) {
  /* A link brought somebody here: the comment comes into view and wears the
     accent for a moment, which the end of its fade takes off. */
  const self = useRef<HTMLDivElement>(null);
  const [faded, setFaded] = useState(0);
  const lit = marked !== 0 && faded !== marked;
  useEffect(() => {
    if (marked !== 0) self.current?.scrollIntoView({ block: "center" });
  }, [marked]);
  // A comment the project wrote names the project; a null author otherwise left.
  const author = comment.byProject ? project.name : (comment.author?.name ?? "Removed user");
  const mod = useModKey();
  const [editing, setEditing] = useState(false);
  const preview = usePreview(files, links);
  const { people } = useCardLook();
  const [draft, setDraft] = useState(comment.body);
  /* The words the box opened with. The box holds its own words and does not
     follow a change that lands while it is open, as a checklist item does. */
  const base = useRef(comment.body);
  /* The words on their way, drawn until the answer lands. */
  const [sending, setSending] = useState<string | null>(null);
  /* Words the server refused because the comment changed under them. */
  const [refused, setRefused] = useState<string | null>(null);
  const shown = sending ?? comment.body;
  const edit = draft.trim();
  /* An empty comment is refused by the server; it is deleted instead. */
  const changed = edit !== "" && edit !== base.current && edit !== comment.body;
  /* Files still on their way: Update waits for them, as the composer does. */
  const [uploading, setUploading] = useState(0);
  /* An owner or an admin may take anybody's comment down, as the route says. */
  const admin = canManage(project.role);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    // A second press while the first is out deletes nothing twice.
    if (deleting) return;
    setDeleting(true);
    try {
      await counted(() => api.del(`/api/comments/${comment.id}`));
      await reload();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not delete.");
      setAsking(false);
    } finally {
      setDeleting(false);
    }
  }

  function open() {
    base.current = comment.body;
    setDraft(comment.body);
    setRefused(null);
    setEditing(true);
  }

  function cancel() {
    setDraft(comment.body);
    setEditing(false);
  }

  /* Closing on the same words loses nothing; closing on an empty box would
     throw away what was typed, so the box stays open, as the composer does. */
  function update() {
    if (edit === "" || uploading > 0) return;
    setEditing(false);
    if (changed) void save(edit, base.current);
  }

  async function save(words: string, from: string) {
    setSending(words);
    try {
      await counted(() =>
        api.patch(`/api/comments/${comment.id}`, { body: words, baseBody: from }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setRefused(words);
      else onError(err instanceof Error ? err.message : "The comment did not save.");
    }
    await reload();
    setSending(null);
  }

  return (
    <div
      ref={self}
      className={`${styles.comment} ${lit ? styles.commentMarked : ""}`}
      data-testid="comment"
      data-comment-id={comment.id}
      data-marked={lit ? "" : undefined}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) setFaded(marked);
      }}
    >
      <Avatar
        name={comment.byProject ? author : (comment.author?.name ?? "?")}
        color={comment.author?.color ?? "#3f4650"}
        emoji={comment.author?.emoji}
        kind={comment.author?.kind}
        size={24}
      />
      <div className={styles.commentBody}>
        <div className={styles.commentHead}>
          <span className={styles.commentName}>{author}</span>
          {comment.via && <span className={styles.via}>via {comment.via}</span>}
          <span className={styles.commentTime}>{relativeTime(comment.createdAt)}</span>
          {comment.editedAt && (
            /* A mark that can be reached by the keyboard, so the time it
               hides shows on focus as well as under the pointer. */
            <span className={styles.commentEdited} tabIndex={0} data-testid="comment-edited">
              edited
              <time
                className={styles.commentEditedAt}
                dateTime={comment.editedAt}
                role="tooltip"
                suppressHydrationWarning
              >
                {new Date(comment.editedAt).toLocaleString()}
              </time>
            </span>
          )}
          <span className={styles.spacer} />
          {!asking && (
            <IconButton
              className={styles.commentUse}
              label="Copy link to this comment"
              onClick={() => void onCopyLink(comment.id)}
            >
              <LinkIcon bare />
            </IconButton>
          )}
          {mine && !editing && refused === null && !asking && (
            <IconButton
              className={styles.commentUse}
              label="Edit"
              title="Edit this comment"
              onClick={open}
            >
              <PencilIcon />
            </IconButton>
          )}
          {(mine || admin) && !asking && (
            <IconButton
              danger
              className={styles.commentDelete}
              label={mine ? "Delete comment" : `Delete ${author}'s comment`}
              title="Delete"
              onClick={() => setAsking(true)}
            >
              ✕
            </IconButton>
          )}
        </div>
        {asking ? (
          <ConfirmRow
            question={`Delete ${mine ? "this comment" : `${author}'s comment`}? Its words are gone for good.`}
            pending={deleting}
            onConfirm={() => void remove()}
            onCancel={() => setAsking(false)}
          />
        ) : refused !== null ? (
          <ChangedWhileTyping
            theirs={comment.body}
            mine={refused}
            by={null}
            onKeep={() => {
              setRefused(null);
              void save(refused, comment.body);
            }}
            onTake={() => setRefused(null)}
          />
        ) : editing ? (
          <>
            <MarkdownBox
              live
              preview={preview}
              taskId={taskId}
              send={counted}
              onUploading={setUploading}
              onUploaded={() => void reload()}
              className={`${styles.descEditor} ${styles.commentEditor}`}
              data-testid="comment-editor"
              aria-label="Edit comment"
              autoFocus
              value={draft}
              onChange={setDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  update();
                }
                if (e.key === "Escape") cancel();
              }}
            />
            <div className={styles.editFoot}>
              <span
                className={styles.footHint}
              >{`${mod ?? "Ctrl"} + Enter saves · Esc cancels`}</span>
              <span className={styles.spacer} />
              <Button variant="text" onClick={cancel}>
                Cancel
              </Button>
              <Button
                onClick={update}
                disabled={!changed || uploading > 0}
                title={uploading > 0 ? "A file is still uploading" : undefined}
              >
                {uploading > 0 ? "Uploading…" : "Update"}
              </Button>
            </div>
          </>
        ) : (
          <div className={styles.commentText}>
            <Markdown
              text={shown}
              testId="comment-markdown"
              links={links}
              files={files}
              people={people}
            />
          </div>
        )}
      </div>
    </div>
  );
});

/* A state word reads in a sentence elsewhere; standing alone as a label it
   opens with a capital. */
function firstUp(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
