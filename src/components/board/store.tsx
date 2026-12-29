"use client";

import type { MentionPeople } from "@/lib/mention-chips";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, CLIENT_ID } from "@/lib/client";
import {
  cardItems,
  defaultCardView,
  mainBoardGroupById,
  readCardView,
  taskKeys,
  keepKeys,
  type TaskKeys,
  type TaskName,
} from "@/lib/card-view";
import type { CardItem } from "@/lib/card-view";
import { deletedSaid } from "@/lib/deleted";
import { sweepDrafts } from "@/lib/draft";
import {
  applyFilters,
  clashOf,
  clashSaid,
  EMPTY_FILTERS,
  groupsAnew,
  mergeFilters,
  PARENT_KEY,
  startsOnCurrent,
  waitingTasks,
} from "@/lib/filters";
import {
  expirePresence,
  LISTEN_TOUCH_MS,
  mergePresence,
  type PresenceSaid,
  type Room,
  sameSeats,
  type Seat,
  seatsOn,
  whoSits,
  withoutLease,
} from "@/lib/presence";
import { batchesSaid, changed, inBatches, type Change } from "@/lib/bulk";
import { rankBetween } from "@/lib/rank";
import { backoff, keepOpen } from "@/lib/reopen";
import { loginFor } from "@/lib/next-path";
import { oneRead } from "@/lib/one-read";
import { trackWrites, writeLine } from "@/lib/writes";
import { listTree } from "@/lib/list-tree";
import { openPartsOf, subscribeFolded } from "@/lib/fold";
import { shareEqual } from "@/lib/share";
import { boardReader, REMOTE_CHANGE, type RemoteChange } from "@/lib/board-live";
import type {
  AgentRunDTO,
  StoppedRunDTO,
  ArchivedTaskDTO,
  BoardAnswer,
  BoardData,
  CardView,
  ColumnWidths,
  FilterRule,
  MemberDTO,
  PropertyDTO,
  PropertyType,
  RunControl,
  TaskDTO,
  TaskValue,
  ViewDTO,
  ViewFilters,
  ViewKind,
  ViewSort,
} from "@/lib/types";
import { readWhens, withoutHidden } from "@/lib/when";
import { patchedProperty, type PropertyPatch } from "@/lib/property-patch";
import type { OptionDates } from "@/lib/option-dates";
import type { OptionIcon } from "@/lib/option-icons";
import type { ShipDone, ShipRest } from "@/lib/ship";
import { personOf } from "@/lib/people";
import { landedAfter } from "@/lib/landed";
import { BOARD_WIDTH_DEFAULT, boardWidthOf } from "@/lib/board-width";
import { planMove, rowOrder, type MovePlan, type Ranked, type RowRanks } from "@/lib/row-order";
import type { SessionUser } from "@/components/ui/UserMenu";
import { Toasts, useToasts, type Notify, type Toast } from "@/components/ui/Toasts";
import { useLendStream } from "@/components/ui/SidebarProvider";
import { errorText } from "@/lib/error-text";

/** One object for every view with no widths, so a memo keyed on it holds. */
const NO_WIDTHS: ColumnWidths = {};
const NO_OPEN_PARTS: string[] = [];
const noneOpenParts = () => NO_OPEN_PARTS;

/* The key of the lens's line. A task's line is keyed by its id. */
const LENS = "lens";

/** A write the store's line sends as the tab goes. */
type Leaving = { keepalive?: boolean };

/** A write sent through the one rule of `trackWrites`. */
export type Send = {
  post: <T = unknown>(url: string, payload?: unknown, options?: Leaving) => Promise<T>;
  put: <T = unknown>(url: string, payload?: unknown, options?: Leaving) => Promise<T>;
  patch: <T = unknown>(url: string, payload?: unknown) => Promise<T>;
  del: <T = unknown>(url: string) => Promise<T>;
};

type Store = {
  data: BoardData;
  user: SessionUser;
  view: ViewDTO | null;
  groupProperty: PropertyDTO | null;
  /**
   * Every rule that hides a card on this screen: the view's, then mine.
   *
   * Everything that hides, counts, seeds or drops a column reads this one
   * answer. The two sets are told apart in the strip, where it matters which
   * of them a ✕ takes away, and nowhere else.
   */
  filters: ViewFilters;
  /** The rules of the view itself. Everybody on the board sees these. */
  viewFilters: ViewFilters;
  /** The rules I added to this view. Only I see them. */
  lens: ViewFilters;
  /**
   * The tasks that view shows. Everything that counts tasks reads this, so the
   * columns, the count in the strip and the empty state can never disagree.
   */
  visibleTasks: TaskDTO[];
  /** Writes the rules of the view. They save at once, like the grouping does. */
  setFilters: (rules: FilterRule[]) => Promise<void>;
  /** Writes my own rules on this view. They save at once, exactly as those do. */
  setLens: (rules: FilterRule[]) => Promise<void>;
  /** Takes my rules and my order off this view in one write. */
  clearLens: () => Promise<void>;
  /**
   * Puts my rules on the view, for everybody, and empties my lens. One write,
   * so the board never holds the same question twice.
   */
  promoteLens: () => Promise<void>;
  /**
   * The order this screen draws in — rows, or cards in a column — or null.
   * Mine while I have picked one, and the view's otherwise. Everything that
   * orders or holds still reads this one answer, so a board holds still only
   * for the person whose order it is.
   */
  sort: ViewSort | null;
  /** The order of the view itself. Everybody on the board sees it. */
  viewSort: ViewSort | null;
  /** The order I picked on this view. Only I see it. */
  lensSort: ViewSort | null;
  /** Writes my own order on this view, in my lens. Nobody else is told. */
  setSort: (sort: ViewSort | null) => Promise<void>;
  /** How wide I dragged the columns of this list. Only I see them. */
  lensWidths: ColumnWidths;
  /** Writes the widths of my columns on this view, in my lens. */
  setWidths: (widths: ColumnWidths) => Promise<void>;
  /**
   * How wide this board's columns are drawn for me: the slider's while it is
   * held, and my lens's otherwise. Only I see it.
   */
  boardWidth: number;
  /** Draws the columns at a width while the slider moves, and writes nothing. */
  drawBoardWidth: (width: number) => void;
  /** Writes how wide I draw this board's columns, in my lens. */
  setBoardWidth: (width: number) => Promise<void>;
  /** Writes the order of the view, for everybody. */
  setViewSort: (sort: ViewSort | null) => Promise<void>;
  /** Every row of the card this view draws, in order, with its property. */
  cardItems: CardItem[];
  /**
   * The rows one view draws, or the project's for null. Settings asks this,
   * because the view it edits need not be the one the board has open.
   */
  cardItemsOf: (viewId: string | null) => CardItem[];
  /** The key of every live and archived task, by id, for a Tasks value to draw. */
  keys: TaskKeys;
  /**
   * The key and the title of a live or archived task, or null for one the
   * board does not carry. A part's card names its parent with it.
   */
  nameOf: (taskId: string) => TaskName | null;
  /**
   * Arranges the card. It saves as you click; there is no Save button. With a
   * view it writes that view's own copy; without, the project's.
   */
  setCardView: (view: CardView, viewId?: string | null) => Promise<void>;
  /**
   * Back to the default. For the project that is the card nobody arranged;
   * for a view it throws the copy away, and the view draws the project's.
   */
  resetCardView: (viewId?: string | null) => Promise<void>;
  /** The open run of a task, or null. One task holds one run at a time. */
  runOf: (taskId: string) => AgentRunDTO | null;
  /** The run of a task the lease closed and nobody has answered, or null. */
  stoppedOf: (taskId: string) => StoppedRunDTO | null;
  /** Pause, resume or stop is a request. Take over ends the run at once.
      True once the server took the word; a failure has its own toast. */
  controlRun: (runId: string, control: RunControl | "take_over") => Promise<boolean>;
  live: boolean;
  setViewId: (id: string) => void;
  notify: Notify;
  refresh: () => Promise<void>;
  /**
   * Marks a write this tab sends by itself, past the store, as out. Call what
   * it gives back once the write is answered. A board read that crosses it is
   * then dropped and asked again, as it is for the store's own writes.
   */
  wrote: () => () => void;
  /**
   * The routes, for a write that is not one of the store's own — settings,
   * people, webhooks. It is watched by the same rule as the store's writes, so
   * a board read that crosses it is dropped and asked again.
   */
  send: Send;
  /** Who else has which task open. Read it through `usePresence`. */
  presence: Presence;

  createTask: (input: {
    title: string;
    values?: Record<string, TaskValue>;
    afterId?: string | null;
    atTop?: boolean;
  }) => Promise<TaskDTO | null>;
  deleteTask: (taskId: string) => Promise<void>;
  /** Takes a task off every board and list. Everything on it stays. */
  archiveTask: (taskId: string) => Promise<void>;
  /**
   * Puts an archived task back where its rank says it belongs. It answers
   * whether it went through, because the archive page says so in words and a
   * row that failed must not read as one that went.
   */
  restoreTask: (taskId: string) => Promise<boolean>;
  /**
   * Puts a deleted task back, with its key, its rank and everything on it. It
   * answers whether it went through, for the same reason a put back from the
   * archive does: the drawer says so in words, and a row that failed must not
   * read as one that went.
   */
  undeleteTask: (taskId: string) => Promise<boolean>;
  /** Archives every live task in one column. A person's act, so it asks first. */
  archiveColumn: (propertyId: string | null, value: TaskValue) => Promise<number>;
  /**
   * Ships the column of one dated option: archives what is over, puts the
   * rest where `rest` says and writes the day. It answers the server's
   * numbers, or null when the ship was refused.
   */
  shipOption: (optionId: string, rest: ShipRest, strays?: boolean) => Promise<ShipDone | null>;
  moveTask: (input: {
    taskId: string;
    beforeId: string | null;
    afterId: string | null;
    values?: Record<string, TaskValue>;
  }) => Promise<void>;
  /** Answers whether the write went through, so a caller that drew it early can put it right. */
  setValue: (taskId: string, propertyId: string, value: TaskValue) => Promise<boolean>;
  /**
   * Says that one task waits on another, or takes that back. `waitsId` is the
   * task that does the waiting.
   *
   * It lives here rather than in the panel because a write has to be counted:
   * a read of the board that went out before the click would otherwise land
   * on top of it and quietly take the chain glyph off again. It throws instead
   * of notifying, because a refused link — a circle — is answered in the row
   * the person is looking at, and not in a toast that goes in five seconds.
   */
  linkBlocker: (waitsId: string, blockerId: string, on: boolean) => Promise<void>;

  /**
   * Makes `childId` part of `parentId`, or takes it out of the parent it has.
   * It throws for the same reason as `linkBlocker`: a refused level is
   * answered in the row. It answers the key of the parent the child left,
   * or null.
   */
  linkParent: (childId: string, parentId: string | null) => Promise<string | null>;

  /**
   * The tasks picked for one change to all of them.
   *
   * It is `picked` and not `selected`, because "selected" already means the
   * one task the panel is open on. Only what this view draws is in here: a
   * card a filter hides leaves the count quietly, and leaves the write with
   * it, so the bar can never say three where the board shows two. A filter
   * hides a card; it does not unpick it.
   */
  picked: string[];
  /**
   * Whether one card is picked. Every card on the board asks this on every
   * render, so it is a set and not a walk of the list: two hundred picks would
   * otherwise cost forty thousand comparisons a draw.
   */
  isPicked: (taskId: string) => boolean;
  /** Picks one card, or puts it back. The next range is measured from it. */
  togglePick: (taskId: string) => void;
  /**
   * Picks every card between the last one picked and this one. The run is
   * given as the column's own cards, top to bottom, because a range is a
   * range of the screen and only the column knows its order. With the last
   * pick somewhere else, there is no run: this one card is picked instead.
   * With nothing picked by hand yet, the run starts at the open task, the way
   * a click and then a Shift-click works in every file list.
   */
  pickTo: (taskId: string, columnTaskIds: string[], openTaskId: string | null) => void;
  /** Nothing is picked. Escape, the ✕ and a change of view all end here. */
  clearPicks: () => void;
  /** These tasks are no longer picked, as when their parent folds them away. */
  unpick: (taskIds: string[]) => void;
  /** Sets one property on every picked task, in one call. */
  /** With a change, `value` is the one option a multi-select gains or loses. */
  setPickedValue: (propertyId: string, value: TaskValue, change?: Change) => Promise<void>;
  /**
   * Archives every picked task, in one call, and ends the pick once it has
   * gone through. It answers how many went, because the bar says so in words
   * and a call that archived nothing must not read as one that did.
   */
  archivePicked: () => Promise<number>;
  /** Feeds the checklist and comment counts of an open task back to its card. */
  syncTaskCounts: (
    taskId: string,
    counts: { checklistTotal: number; checklistDone: number; commentCount: number },
  ) => void;

  /** A board needs a property for its columns. A list does not. */
  createView: (
    name: string,
    kind: ViewKind,
    groupById: string | null,
    /** A timeline's two dates. Nothing else reads them. */
    dates?: ViewDTO["dates"],
  ) => Promise<void>;
  updateView: (
    viewId: string,
    patch: {
      name?: string;
      kind?: ViewKind;
      groupById?: string | null;
      filters?: ViewFilters;
      sort?: ViewSort | null;
      startFolded?: string[];
      nested?: boolean;
      dates?: ViewDTO["dates"];
    },
  ) => Promise<void>;
  deleteView: (viewId: string) => Promise<void>;
  /**
   * Names the main view: the one a board opens on, and the one that cannot be
   * deleted. Naming one takes the word off the other, here as on the server.
   */
  setMainView: (viewId: string) => Promise<void>;
  /**
   * Puts one view where another one sits. A drag names the view it landed on,
   * not a rank: the strip and the settings page then say the same thing in the
   * same words, and `landedAfter` is the one place that works the neighbour
   * out.
   */
  moveView: (viewId: string, overId: string) => Promise<void>;

  /** Makes an option. A release made on the roadmap sends its target with it. */
  addOption: (
    propertyId: string,
    name: string,
    dates?: { targetAt: string },
  ) => Promise<string | null>;
  patchOption: (
    optionId: string,
    patch: {
      name?: string;
      color?: string;
      /** Null takes the icon away. */
      icon?: OptionIcon | null;
      afterId?: string | null;
    } & Partial<OptionDates>,
  ) => Promise<void>;
  /**
   * Puts one option where another one of the same property sits. Settings
   * names the chip it landed on, and the move is the one a column drag makes.
   */
  moveOption: (optionId: string, overId: string) => Promise<void>;
  deleteOption: (optionId: string) => Promise<void>;
  /** True once the property is made; false when it was refused. */
  addProperty: (name: string, type: PropertyType, options?: string[]) => Promise<boolean>;
  patchProperty: (propertyId: string, patch: PropertyPatch) => Promise<void>;
  /**
   * Puts one row of the order — a property, or a part a task has of its own —
   * where another one sits. A drag names the row it landed on, not a rank,
   * and the neighbour is worked out by the same `landedAfter` a view's drag
   * uses, over the whole order.
   */
  moveRow: (id: string, overId: string) => Promise<void>;
  deleteProperty: (propertyId: string) => Promise<void>;
};

/** A Save for everyone that was pressed, and what it moves to the view. */
type Promote = { id: string; rules: FilterRule[]; sort: ViewSort | null; moved: boolean };

/* A rule is the same rule when it reads the same: the lens is put whole, so a
   rule made before the press arrives as a copy as often as the object. */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A lens with the rules and the order that promotes which went through moved. */
function withoutMoved(
  promotes: Promote[],
  rules: FilterRule[],
  sort: ViewSort | null,
): { rules: FilterRule[]; sort: ViewSort | null } {
  let left = { rules, sort };
  for (const p of promotes) {
    if (!p.moved) continue;
    left = {
      rules: left.rules.filter((rule) => !p.rules.some((m) => sameJson(m, rule))),
      sort: p.sort && sameJson(p.sort, left.sort) ? null : left.sort,
    };
  }
  return left;
}

/** The parts of a task patch that an archived task still carries. */
function archivedPart(patch: Partial<TaskDTO>): Partial<ArchivedTaskDTO> {
  const next: Partial<ArchivedTaskDTO> = {};
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.position !== undefined) next.position = patch.position;
  return next;
}

/*
 * What the store hands out comes in three parts, so that a change to one is
 * no reason for a reader of another to draw again. Every card reads the
 * actions, so they are one object for the life of the board: each forwards
 * to the newest closure the provider made. What a function answers from the
 * board, such as `isPicked` or `runOf`, is data and not an action, because a
 * card must draw again when its answer changes. Toasts are the third part,
 * and only the strip that draws them reads it.
 */
const ACTION_KEYS = [
  "setFilters",
  "setLens",
  "clearLens",
  "promoteLens",
  "setSort",
  "setWidths",
  "drawBoardWidth",
  "setBoardWidth",
  "setViewSort",
  "setCardView",
  "resetCardView",
  "controlRun",
  "setViewId",
  "notify",
  "refresh",
  "wrote",
  "createTask",
  "deleteTask",
  "archiveTask",
  "restoreTask",
  "undeleteTask",
  "archiveColumn",
  "shipOption",
  "moveTask",
  "setValue",
  "linkBlocker",
  "linkParent",
  "togglePick",
  "pickTo",
  "clearPicks",
  "unpick",
  "setPickedValue",
  "archivePicked",
  "syncTaskCounts",
  "createView",
  "updateView",
  "deleteView",
  "setMainView",
  "moveView",
  "addOption",
  "patchOption",
  "moveOption",
  "deleteOption",
  "addProperty",
  "patchProperty",
  "moveRow",
  "deleteProperty",
] as const satisfies readonly (keyof Store)[];

type ActionKey = (typeof ACTION_KEYS)[number];
/** What the board can be asked to do. The same object for the life of the board. */
export type BoardActions = Pick<Store, ActionKey | "send">;
/** What the board holds now. A new object whenever any of it changes. */
export type BoardState = Omit<Store, ActionKey | "send">;

const ActionsContext = createContext<BoardActions | null>(null);
const StateContext = createContext<BoardState | null>(null);
const ToastsContext = createContext<Toast[]>([]);

/**
 * What every card and every row of the board shares: the rows of the card
 * view and what a chip needs to read a value. It changes only when one of
 * those does, so a card that reads it and nothing else of the store draws
 * again only for its own task. What belongs to one task — its run, whether it
 * is picked — comes down as props, so a pick draws the one card it picks.
 */
export type CardLook = {
  items: CardItem[];
  /** With `listeningAt` always null: the lease is read from the board's own members. */
  members: BoardData["members"];
  former: BoardData["former"];
  timeZone: string;
  today: string;
  keys: TaskKeys;
  /** Anything at all is picked, so every check stands. */
  picking: boolean;
  /** Whom a `@Name` in a title can be, and who is looking. */
  people: MentionPeople;
};
const CardLookContext = createContext<CardLook | null>(null);

/** One object whose functions call the newest of `latest`, so it never changes. */
function forwarding(latest: { current: BoardActions }, send: Store["send"]): BoardActions {
  const out: Record<string, unknown> = { send };
  for (const key of ACTION_KEYS) {
    out[key] = (...args: unknown[]) =>
      (latest.current[key] as (...a: unknown[]) => unknown)(...args);
  }
  return out as BoardActions;
}

/*
 * Which task every other tab on this project has open.
 *
 * It lives outside React state on purpose. A tab says where it is every 25
 * seconds, and holding the room in the store would draw the whole board again
 * each time; only the faces in a panel header need to hear it. Nothing here
 * reads the board, because a panel opening somewhere is not a change to it.
 */
type Presence = {
  watch: (tell: () => void) => () => void;
  room: () => Room;
  /** Says what this tab has open. A later `field` is how a box says it is being typed in. */
  say: (taskId: string | null, field: string | null) => void;
  /** Takes one message off the stream. */
  heard: (said: PresenceSaid) => void;
  /** Says it again, so the tabs that are already here answer a new stream. */
  announce: () => void;
  /** The tab gave its stream back: it says nothing until the next `announce`. */
  away: () => void;
  /** The lease: says it again while a task is open, and drops who went quiet. */
  tick: () => void;
  touch: () => void;
};

function makePresence(projectId: string): Presence {
  let room: Room = {};
  let mine: { taskId: string | null; field: string | null } = { taskId: null, field: null };
  const watchers = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let line: Promise<unknown> = Promise.resolve();
  /* A tab with no stream is not looking. The stream's goodbye took its face
     away, and a touch would put it back. */
  let quiet = false;

  const tell = () => {
    for (const fn of watchers) fn();
  };

  /*
   * One send at a time, and each sends what is true when its turn comes. A
   * panel that moves from one task to the next closes one and opens the other
   * in the same breath; two requests in flight could land the wrong way round
   * and leave the face on nothing.
   */
  const send = (after: number) => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (quiet) return;
    timer = setTimeout(() => {
      timer = null;
      if (quiet) return;
      line = line.then(() =>
        api.post(`/api/projects/${projectId}/presence`, mine).catch(() => undefined),
      );
    }, after);
  };

  return {
    watch(fn) {
      watchers.add(fn);
      return () => {
        watchers.delete(fn);
      };
    },
    room: () => room,
    say(taskId, field) {
      if (mine.taskId === taskId && mine.field === field) return;
      mine = { taskId, field };
      send(0);
    },
    heard(said) {
      if (said.clientId === CLIENT_ID) {
        /* A stream this tab has already replaced can say goodbye late, after
           a blip, and the other tabs would drop a face that is still here. */
        if (said.taskId === null && mine.taskId) send(300);
        return;
      }
      const merged = mergePresence(room, said);
      room = merged.room;
      tell();
      /* A stranger is a tab that just came, so it knows nobody. Answering
         once teaches it the room in a second rather than in 25. A tab with
         nothing open has nothing to teach. The short wait folds the answers
         to several strangers into one. */
      if (merged.stranger && mine.taskId) send(300);
    },
    announce() {
      quiet = false;
      send(0);
    },
    away() {
      quiet = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    tick() {
      const kept = expirePresence(room);
      if (kept !== room) {
        room = kept;
        tell();
      }
    },
    touch() {
      if (mine.taskId) send(0);
    },
  };
}

/**
 * The people other than me who have this task open, a way to say which field
 * I am in, and who else is in a field. Mounting it says the task is open;
 * unmounting says it closed.
 */
export function usePresence(taskId: string) {
  const { presence, data, user } = useBoard();
  /* Every tab in the project says where it is every 25 seconds, and the room
     is new each time. The panel reads only the seats on its own task, and
     the same seats while nobody on it moved, so a tab on another task, or
     one saying again where it already is, draws nothing here. */
  const last = useRef<{ taskId: string; meId: string; seats: Seat[] } | null>(null);
  const seatsNow = useCallback(() => {
    const seats = seatsOn(presence.room(), taskId, user.id);
    const was = last.current;
    if (was && was.taskId === taskId && was.meId === user.id && sameSeats(was.seats, seats)) {
      return was.seats;
    }
    last.current = { taskId, meId: user.id, seats };
    return seats;
  }, [presence, taskId, user.id]);
  const seats = useSyncExternalStore(presence.watch, seatsNow, noSeatsNow);
  /* A field that closes as the panel closes says so after the panel said
     goodbye, and would open the task again on every other screen. */
  const open = useRef<string | null>(null);

  useEffect(() => {
    open.current = taskId;
    presence.say(taskId, null);
    return () => {
      open.current = null;
      presence.say(null, null);
    };
  }, [presence, taskId]);

  const faces = useMemo(
    () =>
      whoSits(seats)
        .map((id) => personOf(id, data.members, data.former))
        .filter((m) => m !== null),
    [data.members, data.former, seats],
  );
  const inField = useCallback(
    (field: string | null) => {
      if (open.current === taskId) presence.say(taskId, field);
    },
    [presence, taskId],
  );
  /** Who else is typing in one field of this task, as their names. */
  const editing = useCallback(
    (field: string) =>
      whoSits(seats, field)
        .map((id) => personOf(id, data.members, data.former)?.name)
        .filter((name) => name !== undefined),
    [data.members, data.former, seats],
  );
  return { faces, inField, editing };
}

const noSeats: Seat[] = [];
const noSeatsNow = () => noSeats;

/** The actions only. A component that reads this draws again for nothing the board does. */
export function useBoardActions(): BoardActions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error("useBoardActions must run inside BoardProvider.");
  return actions;
}

/** What the board holds now, without the actions. */
export function useBoardState(): BoardState {
  const state = useContext(StateContext);
  if (!state) throw new Error("useBoardState must run inside BoardProvider.");
  return state;
}

/** What a card needs of the board, and nothing that changes with another task. */
export function useCardLook(): CardLook {
  const look = useContext(CardLookContext);
  if (!look) throw new Error("useCardLook must run inside BoardProvider.");
  return look;
}

/** The board and its actions. It does not hear a toast. */
export function useBoard(): Store {
  const actions = useBoardActions();
  const state = useBoardState();
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}

/** The toasts of the board, drawn. The one reader of them. */
export function BoardToasts() {
  return <Toasts toasts={useContext(ToastsContext)} />;
}

const VIEW_KEY = "ushabti:view:";

/*
 * Which view each project was last left on. That is one person’s answer about
 * their own screen, so it is kept in their browser and not on the board
 * everybody shares — which makes it a store outside React, and React reads it
 * as one. The page is drawn on the server first, where no browser answers, so
 * the server’s answer is "nothing yet" and the browser’s arrives the moment it
 * takes over. Reading it in an effect instead meant writing state from one.
 *
 * The copy in memory is what answers in private mode, where the browser keeps
 * nothing: picking a view still holds for as long as the tab is open.
 */
const lastView = new Map<string, string | null>();
const lastViewWatchers = new Set<() => void>();

function readLastView(projectId: string): string | null {
  if (!lastView.has(projectId)) {
    try {
      lastView.set(projectId, window.localStorage.getItem(VIEW_KEY + projectId));
    } catch {
      lastView.set(projectId, null); /* private mode */
    }
  }
  return lastView.get(projectId) ?? null;
}

function writeLastView(projectId: string, id: string) {
  lastView.set(projectId, id);
  try {
    window.localStorage.setItem(VIEW_KEY + projectId, id);
  } catch {
    /* private mode */
  }
  for (const tell of lastViewWatchers) tell();
}

function watchLastView(tell: () => void) {
  lastViewWatchers.add(tell);
  return () => {
    lastViewWatchers.delete(tell);
  };
}

/** On the server nobody has picked one, so the board opens on the main view. */
const noLastView = () => null;

/** The open view, in the address bar, so the link to it is ready to paste. */
function writeViewAddress(id: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", id);
  window.history.replaceState(null, "", url.toString());
}

export function BoardProvider({
  initial,
  user,
  reads = "board",
  shipped = false,
  initialView = null,
  children,
}: {
  initial: BoardData;
  user: SessionUser;
  /** What a read asks for. Settings reads its own loader, never the board. */
  reads?: "board" | "settings";
  /** Whether a read asks each archived task for the release it shipped in.
      Only the Archived page draws it, so a board read is spared the work. */
  shipped?: boolean;
  /** The view the link named, if any. Only a board page has one. */
  initialView?: string | null;
  children: React.ReactNode;
}) {
  const [data, setData] = useState<BoardData>(initial);
  const [live, setLive] = useState(false);
  const { toasts, notify } = useToasts();
  const router = useRouter();
  const projectId = data.project.id;

  /* --- the last view of this project, and the main one behind it ------- */
  const lastViewId = useSyncExternalStore(
    watchLastView,
    useCallback(() => readLastView(projectId), [projectId]),
    noLastView,
  );
  /* A link names the view somebody else was looking at. It wins over the
     view this browser remembers until a view is picked here, and it writes
     nothing to the browser: what is remembered is this person's own answer. */
  const [linked, setLinked] = useState(initialView);
  const named = (id: string | null) => (id && data.views.some((v) => v.id === id) ? id : null);
  const viewId =
    named(linked) ??
    named(lastViewId) ??
    data.views.find((v) => v.isDefault)?.id ??
    data.views[0]?.id ??
    "";

  /* What is picked belongs to the board on screen, so moving to another view
     ends it. The ids are kept as they were picked, and what the view draws is
     worked out below. */
  const [pickedRaw, setPickedRaw] = useState<string[]>([]);
  /* The card the next range is measured from: the last one picked by hand. */
  const anchor = useRef<string | null>(null);

  const setViewId = useCallback(
    (id: string) => {
      setPickedRaw([]);
      anchor.current = null;
      setLinked(null);
      writeLastView(projectId, id);
      /* A link read on landing would win again on a reload, so the address
         now names the view that was picked. */
      if (reads === "board") writeViewAddress(id);
    },
    [projectId, reads],
  );

  /*
   * Every write this tab makes, watched from the moment it goes out until it
   * is answered. A read that crosses one answers with the board as it may have
   * been before it, and putting that on screen quietly undoes the click that
   * just happened. The stream asks for a board the moment it connects, so the
   * window is widest right after a page loads — which is exactly when somebody
   * clicks. `trackWrites` holds the rule; a read it drops is asked again once
   * no write is out.
   *
   * So every write of the store goes through `tracked`, never through `api`.
   * A write that forgets is a write a read can undo.
   */
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const [writes] = useState(() => trackWrites(() => void refreshRef.current()));
  /* One read out at a time; an ask made meanwhile waits for it, then reads
     once with the newest `refresh`. `oneRead` holds the rule. */
  const [single] = useState(() => oneRead(() => refreshRef.current()));
  const wrote = useCallback(() => writes.begin(), [writes]);
  const tracked = useMemo<Send>(() => {
    const out = <T,>(request: Promise<T>): Promise<T> => request.finally(writes.sending());
    return {
      post: <T,>(url: string, payload?: unknown, options?: Leaving) =>
        out(api.post<T>(url, payload, options)),
      put: <T,>(url: string, payload?: unknown, options?: Leaving) =>
        out(api.put<T>(url, payload, options)),
      patch: <T,>(url: string, payload?: unknown) => out(api.patch<T>(url, payload)),
      del: <T,>(url: string) => out(api.del<T>(url)),
    };
  }, [writes]);

  /*
   * The values and moves of one task go out one at a time, in the order they
   * were made, and the lens has a line of its own. `writeLine` holds the rule.
   * A tab that closes sends what still waits there with `keepalive`, since
   * the screen already shows it.
   */
  const [line] = useState(() => writeLine(writes.begin));
  useEffect(() => {
    const leave = () => line.leave();
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [line]);
  /* The newest move of each task. An earlier move's answer must not put the
     card back while a later one waits. */
  const moves = useRef(new Map<string, number>());

  /*
   * A read that failed is owed, as one dropped for a write is: a refused
   * change rolled back by a read that failed stayed on screen until the next
   * ring. It is asked again after a wait that grows, and only the newest read
   * is owed, so an older one that fails asks for nothing. The new read goes
   * through `refresh`, so it is held to the same rule as any other.
   */
  const retry = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number }>({
    timer: null,
    attempt: 0,
  });
  /* A read answered after the board went away speaks to nobody: it retries
     nothing and sends nobody anywhere from the page they moved on to. */
  const mounted = useRef(true);
  useEffect(() => {
    const owed = retry.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (owed.timer) clearTimeout(owed.timer);
      owed.timer = null;
    };
  }, []);

  /*
   * The archived list as the server last sent it, with its stamp, kept apart
   * from the list the board draws. The store changes its own list before a
   * write is answered, so a read that leaves the list out is read as this
   * one, and a refused archive, delete or rename is put back as it always was.
   */
  const served = useRef<{ stamp: string | null; list: ArchivedTaskDTO[] }>({
    stamp: initial.archivedStamp ?? null,
    list: initial.archived,
  });

  /* Set once the board has sent the person to sign in. */
  const signingIn = useRef(false);

  const readNow = useCallback(async () => {
    if (signingIn.current || !mounted.current) return;
    const reading = writes.reading();
    if (retry.current.timer) clearTimeout(retry.current.timer);
    retry.current.timer = null;
    /* The list the stamp names, as it was when the read went out: an answer
       without the list is about that stamp and no other. */
    const held = served.current;
    const search = new URLSearchParams();
    if (shipped) search.set("shipped", "1");
    if (reads === "board" && held.stamp) search.set("archivedStamp", held.stamp);
    const query = search.size ? `?${search}` : "";
    try {
      const answer = await api.get<BoardAnswer>(`/api/projects/${projectId}/${reads}${query}`);
      if (!mounted.current || !writes.keep(reading)) return;
      retry.current.attempt = 0;
      const fresh: BoardData = { ...answer, archived: answer.archived ?? held.list };
      served.current = { stamp: answer.archivedStamp ?? null, list: fresh.archived };
      setData((current) => shareEqual(current, fresh));
      /* The board's answer names every task this project still has, so it is
         the one place that can say which unsent notes have nothing left to
         sit on. Settings' answer names a few. */
      if (reads === "board") {
        sweepDrafts(projectId, [
          ...fresh.tasks.map((t) => t.id),
          ...fresh.archived.map((t) => t.id),
        ]);
      }
    } catch (err) {
      if (!mounted.current) return;
      // The project is gone, or this person was removed from it.
      if (err instanceof ApiError && err.status === 404) return router.push("/projects");
      /* The session ran out. Asking again cannot help, and the board would sit
         stale with every write failing, so it goes to sign in, once, and the
         sign-in brings the person back here. */
      if (err instanceof ApiError && err.status === 401) {
        if (signingIn.current) return;
        signingIn.current = true;
        if (retry.current.timer) clearTimeout(retry.current.timer);
        retry.current.timer = null;
        const here = `${window.location.pathname}${window.location.search}`;
        return router.replace(loginFor(here));
      }
      if (!writes.newest(reading) || retry.current.timer) return;
      retry.current.timer = setTimeout(
        () => void refreshRef.current(),
        backoff(retry.current.attempt),
      );
      retry.current.attempt += 1;
    }
  }, [projectId, reads, shipped, router, writes]);
  const refresh = useCallback(() => single.ask(readNow), [single, readNow]);

  /*
   * The stream must outlive every re-render, so the effect below holds the
   * project id and nothing else. It used to depend on `refresh`, which depends
   * on the router, which gets a new identity whenever the route's shape
   * changes: the EventSource then closed and reopened, and any broadcast that
   * arrived in the gap was gone for good, because SSE does not replay.
   */
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  const presence = useMemo(() => makePresence(projectId), [projectId]);
  useEffect(() => {
    /* The sweep runs more often than the touch, so a tab that died goes
       within a few seconds of its lease, not up to a whole touch later. */
    const sweep = setInterval(presence.tick, 5_000);
    const touch = setInterval(presence.touch, LISTEN_TOUCH_MS);
    return () => {
      clearInterval(sweep);
      clearInterval(touch);
    };
  }, [presence]);

  /* --- live updates from the other people on the board ---------------- */
  const lend = useLendStream();
  useEffect(() => {
    const reader = boardReader({
      read: () => void refreshRef.current(),
      rung: (taskIds) =>
        window.dispatchEvent(new CustomEvent<RemoteChange>(REMOTE_CHANGE, { detail: { taskIds } })),
      hidden: () => document.visibilityState === "hidden",
    });
    const shown = () => reader.shown();
    document.addEventListener("visibilitychange", shown);

    /*
     * Server-sent events have no replay, so everything that happened between
     * the server rendering this board and the stream opening is invisible.
     * That gap is small but real, and it grows whenever hydration is slower —
     * a loading boundary, a cold cache, a slow phone. Ask once on connect, and
     * the same line re-syncs after every reconnect: a network blip, a laptop
     * waking up, a stream `keepOpen` opened again after a deploy. Only `ready`
     * asks: it comes after the server subscribed, and `open` comes on every
     * connect too, so asking on both read the whole board twice and threw one
     * copy away.
     */
    const attach = (source: EventSource) => {
      source.addEventListener("ready", () => {
        setLive(true);
        reader.ready();
        presence.announce();
      });
      source.addEventListener("change", (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as {
          clientId?: string;
          taskId?: string;
        };
        if (payload.clientId === CLIENT_ID) return;
        reader.ring(payload.taskId);
      });
      /* Presence carries its data and changes nothing on the board, so it
         never reads the board again. */
      source.addEventListener("presence", (event) => {
        presence.heard(JSON.parse((event as MessageEvent).data) as PresenceSaid);
      });
      /* `elsewhere` rings for another project and is for the pages that
         follow all of them; the board has no listener for it on purpose. */
      source.onerror = () => setLive(false);
      source.onopen = () => setLive(true);
      /* The sidebar hears this stream rather than opening a second one. */
      const release = lend?.(source);
      return () => {
        release?.();
        source.close();
      };
    };

    /* An EventSource cannot set a header, so the tab names itself in the
       address. The stream says goodbye for it when it closes. */
    const stop = keepOpen(
      () => new EventSource(`/api/projects/${projectId}/stream?client=${CLIENT_ID}`),
      attach,
      {
        away: () => {
          reader.gone();
          presence.away();
        },
      },
    );

    return () => {
      document.removeEventListener("visibilitychange", shown);
      reader.stop();
      stop();
    };
  }, [presence, projectId, lend]);

  /* --- derived -------------------------------------------------------- */
  const view = useMemo(
    () => data.views.find((v) => v.id === viewId) ?? data.views[0] ?? null,
    [data.views, viewId],
  );

  const groupProperty = useMemo(
    () => (view?.groupById ? (data.properties.find((p) => p.id === view.groupById) ?? null) : null),
    [data.properties, view],
  );

  const viewFilters = view?.filters ?? EMPTY_FILTERS;
  const lens = view?.lens ?? EMPTY_FILTERS;
  /* One answer for the screen. A filter narrows and never widens, so mine only
     goes on the end of the view's. */
  const filters = useMemo(() => mergeFilters(viewFilters, lens), [viewFilters, lens]);
  const viewSort = view?.sort ?? null;
  const lensSort = view?.lensSort ?? null;
  const lensWidths = view?.lensWidths ?? NO_WIDTHS;
  /* The slider's width, for the view it was moved on, until it is let go. */
  const [widthDraft, setWidthDraft] = useState<{ viewId: string; width: number } | null>(null);
  const boardWidth =
    widthDraft && widthDraft.viewId === view?.id
      ? widthDraft.width
      : (view?.lensBoardWidth ?? BOARD_WIDTH_DEFAULT);
  /* Mine wins while it exists, exactly as the lens is the last word on what
     this screen shows. */
  const sort = lensSort ?? viewSort;

  /*
   * The card view is read afresh here, exactly as the server reads it: a row
   * that names a property somebody has just deleted must stop holding a place
   * on the card at once, and not when the next board arrives.
   */
  const defaultGroupById = mainBoardGroupById(data.views);

  const projectCardView = useMemo(
    () => readCardView(data.cardView, data.properties, defaultGroupById),
    [data.cardView, data.properties, defaultGroupById],
  );

  /* A view with a copy of its own draws it; one without draws the project's,
     read for what the view is, and so moves when the project's moves. */
  const viewKind = view?.kind;
  const viewGroupById = view?.groupById ?? null;
  const cardView = useMemo(
    () =>
      readCardView(
        view?.cardView,
        data.properties,
        defaultGroupById,
        projectCardView,
        viewKind ? { kind: viewKind, groupById: viewGroupById } : undefined,
      ),
    [view?.cardView, data.properties, defaultGroupById, projectCardView, viewKind, viewGroupById],
  );

  const items = useMemo(
    () => cardItems(cardView, data.properties, data.rowRanks),
    [cardView, data.properties, data.rowRanks],
  );
  /* Every chip of every card reads this, so it stays the same Map until a
     key itself changes or a Tasks value names a task it lacks or no longer
     has: a value written on one task, or a task made, is no reason to draw
     the other cards again. */
  const keysRef = useRef<TaskKeys | null>(null);
  const keys = useMemo(() => {
    const next = taskKeys(data.tasks, data.archived);
    const last = keysRef.current;
    if (last && keepKeys(last, next, data.tasks, data.properties)) return last;
    keysRef.current = next;
    return next;
  }, [data.tasks, data.archived, data.properties]);

  const names = useMemo(() => {
    const map = new Map<string, TaskName>();
    for (const t of data.archived) map.set(t.id, { id: t.id, key: t.key, title: t.title });
    for (const t of data.tasks) map.set(t.id, { id: t.id, key: t.key, title: t.title });
    return map;
  }, [data.tasks, data.archived]);
  const nameOf = useCallback<Store["nameOf"]>((taskId) => names.get(taskId) ?? null, [names]);

  const cardItemsOf = useCallback<Store["cardItemsOf"]>(
    (viewId) => {
      const target = viewId ? data.views.find((v) => v.id === viewId) : undefined;
      return cardItems(
        readCardView(target?.cardView, data.properties, defaultGroupById, projectCardView, target),
        data.properties,
        data.rowRanks,
      );
    },
    [data.views, data.properties, data.rowRanks, defaultGroupById, projectCardView],
  );

  /* The day comes off the board answer and never off this browser's clock,
     so a relative date rule draws the same cards here as it did on the
     server. A board left open over midnight keeps yesterday until the next
     read, which is the price of the two renders agreeing. "Me" is read as
     the person at this screen, so one shared view is each viewer's own.
     "Agent waiting" reads the open runs of the same answer, so an answered
     question takes the card out on the read the answer rings for. */
  const waiting = useMemo(() => waitingTasks(data.runs), [data.runs]);
  const visibleTasks = useMemo(
    () =>
      applyFilters(
        data.tasks,
        filters,
        data.properties,
        data.today,
        user.id,
        waiting,
        data.project.timeZone,
      ),
    [data.project.timeZone, data.properties, data.tasks, data.today, filters, user.id, waiting],
  );

  /* A list that shows parts draws the parts of an open parent whether they
     pass or not, so what it draws is `listTree`'s answer and not the filter's.
     The order does not matter here, only which rows there are. */
  const nestedId = view?.kind === "list" && view.nested ? view.id : "";
  const openedParts = useSyncExternalStore(
    subscribeFolded,
    () => openPartsOf(nestedId),
    noneOpenParts,
  );
  const drawnTasks = useMemo(
    () =>
      nestedId
        ? listTree({
            tasks: data.tasks,
            passing: visibleTasks,
            order: (tasks) => tasks,
            open: new Set(openedParts),
          }).map((row) => row.task)
        : visibleTasks,
    [nestedId, data.tasks, visibleTasks, openedParts],
  );

  /*
   * Only what the view draws. Everything that counts the picks, writes them or
   * says how many there are reads this one answer, so the bar, the border on
   * the card and the ids the route is sent can never disagree — exactly as
   * `visibleTasks` is the one answer about the cards themselves.
   */
  const pickedHere = useMemo(() => {
    if (pickedRaw.length === 0) return pickedRaw;
    const drawn = new Set(drawnTasks.map((t) => t.id));
    return pickedRaw.filter((id) => drawn.has(id));
  }, [pickedRaw, drawnTasks]);

  const pickedSet = useMemo(() => new Set(pickedHere), [pickedHere]);
  const isPicked = useCallback<Store["isPicked"]>((taskId) => pickedSet.has(taskId), [pickedSet]);

  const togglePick = useCallback<Store["togglePick"]>((taskId) => {
    anchor.current = taskId;
    setPickedRaw((current) =>
      current.includes(taskId) ? current.filter((id) => id !== taskId) : [...current, taskId],
    );
  }, []);

  const pickTo = useCallback<Store["pickTo"]>((taskId, columnTaskIds, openTaskId) => {
    /* A plain click opens a task and sets no anchor, so the open task stands
       in. Not the board cursor: it falls back to the first card, and a
       Shift-click with nothing open would pick a run from the top. */
    const start = anchor.current ?? openTaskId;
    const from = start ? columnTaskIds.indexOf(start) : -1;
    const to = columnTaskIds.indexOf(taskId);
    /* The last pick is in another column, or gone. A run across two columns
       is two runs, so this picks the one card and starts again from it. */
    if (from < 0 || to < 0) {
      anchor.current = taskId;
      setPickedRaw((current) => (current.includes(taskId) ? current : [...current, taskId]));
      return;
    }
    /* The anchor stays where it is, so a second Shift-click measures the run
       from the same card rather than from the end of the last one. */
    const run = columnTaskIds.slice(Math.min(from, to), Math.max(from, to) + 1);
    setPickedRaw((current) => [...current, ...run.filter((id) => !current.includes(id))]);
  }, []);

  const clearPicks = useCallback<Store["clearPicks"]>(() => {
    anchor.current = null;
    setPickedRaw([]);
  }, []);

  const unpick = useCallback<Store["unpick"]>((taskIds) => {
    if (taskIds.length === 0) return;
    const gone = new Set(taskIds);
    if (anchor.current && gone.has(anchor.current)) anchor.current = null;
    setPickedRaw((current) =>
      current.some((id) => gone.has(id)) ? current.filter((id) => !gone.has(id)) : current,
    );
  }, []);

  const runsByTask = useMemo(() => {
    const map = new Map<string, AgentRunDTO>();
    for (const run of data.runs) map.set(run.taskId, run);
    return map;
  }, [data.runs]);

  const runOf = useCallback<Store["runOf"]>(
    (taskId) => runsByTask.get(taskId) ?? null,
    [runsByTask],
  );

  const stoppedByTask = useMemo(
    () => new Map(data.stopped.map((run) => [run.taskId, run])),
    [data.stopped],
  );

  const stoppedOf = useCallback<Store["stoppedOf"]>(
    (taskId) => stoppedByTask.get(taskId) ?? null,
    [stoppedByTask],
  );

  /* --- helpers -------------------------------------------------------- */
  /*
   * Both lists, because a title and a description are the two things an
   * archived task still carries — and the search row draws them. A tab skips
   * its own broadcast, so nothing else would correct a rename made here.
   */
  const patchLocalTask = useCallback((taskId: string, patch: Partial<TaskDTO>) => {
    setData((current) => ({
      ...current,
      tasks: current.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)),
      archived: current.archived.map((t) =>
        t.id === taskId ? { ...t, ...archivedPart(patch) } : t,
      ),
    }));
  }, []);

  /*
   * The refresh corrects the board, which is all most writes draw early. A
   * write that is drawn somewhere else as well — the panel of an archived task
   * has no card — needs to hear that it was refused, so the answer says so.
   */
  const guarded = useCallback(
    async (work: () => Promise<void>): Promise<boolean> => {
      try {
        await work();
        return true;
      } catch (err) {
        notify(errorText(err, "The change did not save."));
        await refresh();
        return false;
      }
    },
    [notify, refresh],
  );

  /* --- tasks ---------------------------------------------------------- */
  /*
   * Two questions about a write that can free a card which is not the card
   * being written.
   *
   * What a task waits on is worked out on the server, because over is a rule
   * about another task — archived, or holding the one option this project
   * calls done. So the browser cannot see that a task somebody just archived
   * has stopped holding another one up, and the write has to be followed by a
   * read of the board.
   *
   * These two say when that can have happened, so the read is asked for only
   * then. A board with no links, and a project that never named an option,
   * pay nothing.
   */
  /* A task that goes may also be a part, and the board does not carry which
     parent it is a part of. So while any card counts its parts, the count is
     read again rather than guessed here. */
  const holdsUpACard = useCallback(
    (taskId: string) => {
      const key = data.tasks.find((t) => t.id === taskId)?.key;
      if (key && data.tasks.some((t) => t.blockedBy.includes(key))) return true;
      const known = !!key || data.archived.some((t) => t.id === taskId);
      return known && data.tasks.some((t) => t.parts !== null);
    },
    [data.archived, data.tasks],
  );

  const saysDone = useCallback(
    (propertyId: string) => data.project.doneWhen?.propertyId === propertyId,
    [data.project.doneWhen],
  );

  const createTask = useCallback<Store["createTask"]>(
    async (input) => {
      /* A seeded parent is a link, not a value: it goes as its own field. */
      const { [PARENT_KEY]: parent, ...valuesOf } = input.values ?? {};
      try {
        /* What the route really answers: the row it wrote, and the key it
           wears. Not a whole card — calling it one is how a card reached the
           board without the fields that are counted or joined. */
        const { task } = await tracked.post<{
          task: Pick<
            TaskDTO,
            | "id"
            | "number"
            | "key"
            | "title"
            | "description"
            | "position"
            | "createdAt"
            | "updatedAt"
            | "values"
            | "parentId"
          >;
        }>(`/api/projects/${projectId}/tasks`, {
          title: input.title,
          values: valuesOf,
          ...(typeof parent === "string" ? { parentId: parent } : {}),
          afterId: input.afterId ?? null,
          atTop: input.atTop ?? false,
        });
        /* The route answers with the row it wrote, the key it wears and the
           values it stored, which hold the type's defaults the composer never
           sent. Nothing that is counted or joined: a task a moment old has no
           checklist, no comments, and nothing to wait on. */
        const complete: TaskDTO = {
          ...task,
          values: task.values ?? {},
          checklistTotal: 0,
          checklistDone: 0,
          commentCount: 0,
          blockedBy: [],
          parts: null,
          parentId: task.parentId ?? null,
          description: task.description ?? "",
          archivedAt: null,
        };
        /* The number is the project's count of tasks ever made, and this tab
           skips its own echo, so nothing else would tell the board. */
        setData((current) => ({
          ...current,
          project: {
            ...current.project,
            tasksMade: Math.max(current.project.tasksMade, complete.number),
          },
          tasks: [...current.tasks, complete],
        }));
        return complete;
      } catch (err) {
        notify(errorText(err, "The task did not save."));
        return null;
      }
    },
    [notify, projectId, tracked],
  );

  /*
   * This one waits for the board rather than drawing the answer itself: a
   * deleted task is on no list the browser holds, so there is nothing here to
   * draw it from. It comes back live or archived — whichever it was — and only the
   * server knows which.
   */
  const undeleteTask = useCallback<Store["undeleteTask"]>(
    async (taskId) =>
      guarded(async () => {
        await tracked.post(`/api/tasks/${taskId}/restore`, {});
        await refresh();
      }),
    [guarded, refresh, tracked],
  );

  /*
   * A delete is the one press on this board with a way back. The toast
   * carries the quick way, Undo, and names the slow one, the archive page, with
   * the days the server counted — the toast goes in seconds and the archive
   * page does not. It is written out here rather than through `guarded`, which throws the
   * answer away, and the answer is the only place the window is.
   *
   * Undo is tied to the id read here, not to whatever is open when it is
   * pressed, so a press after somebody moved on still brings back this task.
   */
  const deleteTask = useCallback<Store["deleteTask"]>(
    async (taskId) => {
      /* The key, read before the row goes. By the time the answer lands there
         is nothing left in either list to read it off. */
      const key =
        data.tasks.find((t) => t.id === taskId)?.key ??
        data.archived.find((t) => t.id === taskId)?.key ??
        null;
      const holdsUp = holdsUpACard(taskId);

      setData((current) => ({
        ...current,
        tasks: current.tasks.filter((t) => t.id !== taskId),
        archived: current.archived.filter((t) => t.id !== taskId),
      }));

      try {
        const said = await tracked.del<{ goesAt?: string }>(`/api/tasks/${taskId}`);
        if (key)
          notify(deletedSaid(key, said?.goesAt ?? null), "info", {
            label: "Undo",
            run: () => void undeleteTask(taskId),
          });
        /* A deleted task is on no board, so it blocks nothing any more. */
        if (holdsUp) await refresh();
      } catch (err) {
        notify(errorText(err, "The change did not save."));
        await refresh();
      }
    },
    [data.archived, data.tasks, holdsUpACard, notify, refresh, tracked, undeleteTask],
  );

  /* The card leaves the board at once and joins the archived list, so a search
     finds it and its panel stays open on the row that puts it back. */
  const archiveTask = useCallback<Store["archiveTask"]>(
    async (taskId) => {
      const at = new Date().toISOString();
      /* Read before the row leaves the list it is read from. */
      const holdsUp = holdsUpACard(taskId);
      setData((current) => {
        const task = current.tasks.find((t) => t.id === taskId);
        if (!task) return current;
        return {
          ...current,
          tasks: current.tasks.filter((t) => t.id !== taskId),
          archived: [
            ...current.archived,
            {
              id: task.id,
              number: task.number,
              key: task.key,
              title: task.title,
              position: task.position,
              archivedAt: at,
              /* By hand: a ship archives on the server, and the next read
                 says which release. */
              shippedIn: null,
            },
          ],
        };
      });
      await guarded(async () => {
        await tracked.post(`/api/tasks/${taskId}/archive`, {});
      });
      /* An archived task is over, whatever else the project calls over, so
         every card that was waiting on this one is free now. */
      if (holdsUp) await refresh();
    },
    [guarded, holdsUpACard, refresh, tracked],
  );

  /*
   * This one waits for the board rather than drawing the answer itself. An
   * archived task is carried light, without the values and the counts a card
   * needs, and it returns to the rank it never lost — which only the server
   * knows. Taking it out of the archived list first would leave it in neither
   * list for a moment, and a task in neither list is a task that was removed,
   * which closes its panel.
   */
  const restoreTask = useCallback<Store["restoreTask"]>(
    async (taskId) =>
      guarded(async () => {
        await tracked.del(`/api/tasks/${taskId}/archive`);
        await refresh();
      }),
    [guarded, refresh, tracked],
  );

  /* How many cards went is the server's answer, because the sweep names a
     value and the board is only drawing part of the project. */
  const archiveColumn = useCallback<Store["archiveColumn"]>(
    async (propertyId, value) => {
      if (!propertyId) return 0;
      try {
        const res = await tracked.post<{ archived: number }>(`/api/projects/${projectId}/archive`, {
          propertyId,
          value,
        });
        await refresh();
        return res.archived;
      } catch (err) {
        notify(errorText(err, "The column did not archive."));
        await refresh();
        return 0;
      }
    },
    [notify, projectId, refresh, tracked],
  );

  const shipOption = useCallback<Store["shipOption"]>(
    async (optionId, rest, strays = false) => {
      try {
        const res = await tracked.post<ShipDone>(`/api/options/${optionId}/ship`, {
          rest,
          ...(strays ? { strays } : {}),
        });
        await refresh();
        return res;
      } catch (err) {
        notify(errorText(err, "The column did not ship."));
        await refresh();
        return null;
      }
    },
    [notify, refresh, tracked],
  );

  const moveTask = useCallback<Store["moveTask"]>(
    async ({ taskId, beforeId, afterId, values }) => {
      setData((current) => {
        const ordered = [...current.tasks].sort((a, b) => (a.position < b.position ? -1 : 1));
        const others = ordered.filter((t) => t.id !== taskId);
        let lower: string | null = null;
        let upper: string | null = null;
        if (beforeId) {
          const i = others.findIndex((t) => t.id === beforeId);
          if (i >= 0) {
            lower = others[i - 1]?.position ?? null;
            upper = others[i].position;
          }
        } else if (afterId) {
          const i = others.findIndex((t) => t.id === afterId);
          if (i >= 0) {
            lower = others[i].position;
            upper = others[i + 1]?.position ?? null;
          }
        } else {
          lower = others.at(-1)?.position ?? null;
        }
        const position = rankBetween(lower, upper);
        return {
          ...current,
          tasks: current.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  position,
                  values: withoutHidden({ ...t.values, ...(values ?? {}) }, current.properties),
                }
              : t,
          ),
        };
      });

      const move = (moves.current.get(taskId) ?? 0) + 1;
      moves.current.set(taskId, move);
      await guarded(async () => {
        const body = { beforeId, afterId, values: values ?? {} };
        const res = await line.run(taskId, {
          send: (keepalive) =>
            tracked.post<{ position: string }>(`/api/tasks/${taskId}/move`, body, { keepalive }),
          leaves: true,
        });
        if (moves.current.get(taskId) === move) patchLocalTask(taskId, { position: res.position });
      });
      /* A card carried into another column writes that column's value, which
         may be the one the project calls done. */
      if (Object.keys(values ?? {}).some(saysDone)) await refresh();
    },
    [guarded, line, patchLocalTask, refresh, saysDone, tracked],
  );

  const setValue = useCallback<Store["setValue"]>(
    async (taskId, propertyId, value) => {
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                values: withoutHidden({ ...t.values, [propertyId]: value }, current.properties),
              }
            : t,
        ),
      }));
      const saved = await guarded(async () => {
        await line.run(taskId, {
          send: (keepalive) =>
            tracked.put(`/api/tasks/${taskId}/values/${propertyId}`, { value }, { keepalive }),
          slot: propertyId,
          leaves: true,
        });
      });
      if (saved && saysDone(propertyId)) await refresh();
      return saved;
    },
    [guarded, line, refresh, saysDone, tracked],
  );

  const linkBlocker = useCallback<Store["linkBlocker"]>(
    async (waitsId, blockerId, on) => {
      if (on) await tracked.post(`/api/tasks/${waitsId}/blockers`, { blockerId });
      else await tracked.del(`/api/tasks/${waitsId}/blockers/${blockerId}`);
      /* What a card waits on is worked out on the server, so the board is
         read again rather than patched here. */
      await refresh();
    },
    [refresh, tracked],
  );

  /* How many parts a parent has done is worked out on the server, as the
     chain is, so the board is read again rather than patched here. The panel
     reads its own lists afresh after it. */
  const linkParent = useCallback<Store["linkParent"]>(
    async (childId, parentId) => {
      if (!parentId) {
        await tracked.del(`/api/tasks/${childId}/parent`);
        await refresh();
        return null;
      }
      const res = await tracked.put<{ left?: string | null }>(`/api/tasks/${childId}/parent`, {
        parentId,
      });
      await refresh();
      return res.left ?? null;
    },
    [refresh, tracked],
  );

  /*
   * One call, not one for each card. Ten calls coerce the value ten times,
   * ring the doorbell ten times, and can stop halfway with nothing on screen
   * saying where. A pick past the route's ceiling goes as a few calls in a
   * row, and if one is refused the toast says how far it got. The cards move
   * at once and the refresh puts back what was refused, like every other
   * write here.
   *
   * The picks stand afterwards. Setting a second property on the same cards is
   * the next thing a person does, and clearing them would take it away.
   */
  const setPickedValue = useCallback<Store["setPickedValue"]>(
    async (propertyId, value, change) => {
      const ids = pickedHere;
      if (ids.length === 0) return;
      const wanted = new Set(ids);
      const next = (had: TaskValue) =>
        change && typeof value === "string" ? changed(had, change, value) : value;
      setData((current) => ({
        ...current,
        tasks: current.tasks.map((t) =>
          wanted.has(t.id)
            ? {
                ...t,
                values: withoutHidden(
                  { ...t.values, [propertyId]: next(t.values[propertyId] ?? null) },
                  current.properties,
                ),
              }
            : t,
        ),
      }));
      const run = await inBatches(ids, async (batch) => {
        await tracked.post(`/api/projects/${projectId}/tasks/values`, {
          taskIds: batch,
          propertyId,
          value,
          ...(change ? { change } : {}),
        });
        return batch.length;
      });
      if (run.said !== null) {
        notify(batchesSaid("Set", ids.length, run));
        await refresh();
        return;
      }
      if (saysDone(propertyId)) await refresh();
    },
    [notify, pickedHere, projectId, refresh, saysDone, tracked],
  );

  /*
   * One call, not one for each card, for the same reason a bulk set is one,
   * and a few in a row past the ceiling.
   *
   * The pick ends on the answer and not before it. A refusal — a task somebody
   * else deleted a moment ago, a socket that dropped — leaves picked what did
   * not go, so the toast is the whole of what went wrong and nobody has to
   * pick twenty cards again to try it. Once it goes through the pick ends,
   * unlike a set: the cards are off the board, so a bar still counting them
   * would count what nobody can see. The count is the server's, because it
   * archives only what was still live.
   */
  const archivePicked = useCallback<Store["archivePicked"]>(async () => {
    const ids = pickedHere;
    if (ids.length === 0) return 0;
    const run = await inBatches(ids, async (batch) => {
      const res = await tracked.post<{ archived: number }>(`/api/projects/${projectId}/archive`, {
        taskIds: batch,
      });
      return res.archived;
    });
    if (run.said === null) {
      clearPicks();
      await refresh();
      return run.count;
    }
    /* What went is off the board, so only what did not stays picked. The
       toast gives both counts, so the answer is none: a second toast saying
       "Archived 200 tasks." would cover the one that says what failed. */
    const left = new Set(run.left);
    setPickedRaw((current) => current.filter((id) => left.has(id)));
    notify(batchesSaid("Archived", ids.length, run));
    await refresh();
    return 0;
  }, [clearPicks, notify, pickedHere, projectId, refresh, tracked]);

  const controlRun = useCallback<Store["controlRun"]>(
    async (runId, control) => {
      let heard = false;
      try {
        await tracked.post(`/api/runs/${runId}/control`, { control });
        heard = true;
        await refresh();
      } catch (err) {
        notify(errorText(err, "The agent did not hear that."));
      }
      return heard;
    },
    [notify, refresh, tracked],
  );

  /* Only the live list: an archived task carries no counts to go stale. */
  const syncTaskCounts = useCallback<Store["syncTaskCounts"]>((taskId, counts) => {
    setData((current) => {
      const task = current.tasks.find((t) => t.id === taskId);
      if (
        !task ||
        (task.checklistTotal === counts.checklistTotal &&
          task.checklistDone === counts.checklistDone &&
          task.commentCount === counts.commentCount)
      ) {
        return current;
      }
      return {
        ...current,
        tasks: current.tasks.map((t) => (t.id === taskId ? { ...t, ...counts } : t)),
      };
    });
  }, []);

  /* --- views ---------------------------------------------------------- */
  const createView = useCallback<Store["createView"]>(
    async (name, kind, groupById, dates) => {
      try {
        const { view: created } = await tracked.post<{ view: ViewDTO }>(
          `/api/projects/${projectId}/views`,
          { name, kind, groupById, ...(dates ? { dates } : {}) },
        );
        setData((current) => ({ ...current, views: [...current.views, created] }));
        setViewId(created.id);
      } catch (err) {
        notify(errorText(err, "The view did not save."));
      }
    },
    [notify, projectId, setViewId, tracked],
  );

  const updateView = useCallback<Store["updateView"]>(
    async (id, patch) => {
      setData((current) => ({
        ...current,
        views: current.views.map((v) => {
          if (v.id !== id) return v;
          const next = { ...v, ...patch };
          /* The route adds "is current" in the same write, and the stream
             does not ring for the tab that wrote, so the chip is drawn here
             by the same rule. */
          const group = groupsAnew(v, next)
            ? current.properties.find((p) => p.id === next.groupById)
            : undefined;
          return group
            ? { ...next, filters: startsOnCurrent(next.filters, group, current.today, next.lens) }
            : next;
        }),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${id}`, patch);
      });
    },
    [guarded, tracked],
  );

  const setFilters = useCallback<Store["setFilters"]>(
    async (rules) => {
      if (!view) return;
      await updateView(view.id, { filters: { rules } });
    },
    [updateView, view],
  );

  /*
   * A lens is written like a filter and broadcast like nothing at all: it
   * changes one screen, so no other browser is told. The board still redraws
   * here at once, because the view it belongs to is carrying it.
   *
   * The route puts the whole lens, so my rules, my order, my widths and my
   * board width always go together: a write that left one out would take it
   * away.
   */
  /* The promotes pressed and not yet answered. A lens write made while one is
     out was made from a screen that still showed the rules it moves, so it
     leaves those out once the promote has gone through. */
  const promotes = useRef<Promote[]>([]);
  const putLens = useCallback(
    async (
      id: string,
      rules: FilterRule[],
      lensSort: ViewSort | null,
      lensWidths: ColumnWidths,
      lensBoardWidth: number,
    ) => {
      const behind = promotes.current.filter((p) => p.id === id);
      setData((current) => ({
        ...current,
        views: current.views.map((v) =>
          v.id === id ? { ...v, lens: { rules }, lensSort, lensWidths, lensBoardWidth } : v,
        ),
      }));
      /* One at a time, in the order they were made. A slider walked with the
         arrows puts a lens a key, and two puts in flight can land the wrong
         way round and keep a width the screen has already left. The line
         counts the write as out from the moment it is drawn: a read that
         lands while it waits, as the one a promote asks for does, would draw
         the lens without it. */
      await line.run(LENS, {
        send: () =>
          guarded(async () => {
            const left = withoutMoved(behind, rules, lensSort);
            await tracked.put(`/api/views/${id}/lens`, {
              filters: { rules: left.rules },
              sort: left.sort,
              widths: lensWidths,
              board: { width: lensBoardWidth },
            });
          }),
      });
    },
    [guarded, line, tracked],
  );

  const setLens = useCallback<Store["setLens"]>(
    async (rules) => {
      if (!view) return;
      await putLens(view.id, rules, view.lensSort, view.lensWidths, view.lensBoardWidth);
    },
    [putLens, view],
  );

  /*
   * This one write waits for the answer and then reads the board, and it is
   * the only one that does.
   *
   * Every other write draws itself at once and puts itself back if the server
   * refuses, because the worst a refusal shows is the board the person meant.
   * A promote is refused for naming a property the view already filters, so
   * drawing it first shows two chips that fight each other over an emptied
   * board — the very screen the refusal exists to prevent — for as long as the
   * round trip takes. The toast then arrives beside a board that has moved.
   */
  const promoteLens = useCallback<Store["promoteLens"]>(async () => {
    if (!view) return;
    const id = view.id;

    /* What the route will say, said here first, so a clash this screen can
       already see costs nobody a round trip. */
    const clash = clashOf(view.filters, view.lens, data.properties);
    if (clash) return notify(clashSaid(clash));

    /* It takes its place on the lens line, so it goes out after every lens
       write made before it, and the route moves the rules this screen shows
       rather than the ones that had reached the server. */
    const promote: Promote = { id, rules: view.lens.rules, sort: view.lensSort, moved: false };
    promotes.current = [...promotes.current, promote];
    const turn = line.run(LENS, {
      send: () =>
        guarded(async () => {
          await tracked.post(`/api/views/${id}/lens/promote`);
          promote.moved = true;
          /* What the route just did, said here as well, from the board as it is
           now: a lens write made after this press reads the view it draws,
           and a view that still held the moved rules in its lens would put
           them back. The board then comes back from the server, which says
           it again. Nothing flashes, because this write waited for its
           answer. */
          setData((current) => ({
            ...current,
            views: current.views.map((v) => {
              if (v.id !== id) return v;
              const left = withoutMoved([promote], v.lens.rules, v.lensSort);
              return {
                ...v,
                filters: mergeFilters(v.filters, { rules: promote.rules }),
                sort: promote.sort ?? v.sort,
                lens: { rules: left.rules },
                lensSort: left.sort,
              };
            }),
          }));
          await refresh();
        }),
    });
    try {
      await turn;
    } finally {
      promotes.current = promotes.current.filter((p) => p !== promote);
    }
  }, [data.properties, guarded, line, notify, refresh, tracked, view]);

  /* Clear takes away what narrows and orders the screen. The widths, of a
     list's columns and of a board's, stay: they hide nothing, and nobody pressing Clear on a filter meant to lose
     the columns they dragged. */
  const clearLens = useCallback<Store["clearLens"]>(async () => {
    if (!view) return;
    await putLens(view.id, [], null, view.lensWidths, view.lensBoardWidth);
  }, [putLens, view]);

  const setSort = useCallback<Store["setSort"]>(
    async (next) => {
      if (!view) return;
      await putLens(view.id, view.lens.rules, next, view.lensWidths, view.lensBoardWidth);
    },
    [putLens, view],
  );

  const setWidths = useCallback<Store["setWidths"]>(
    async (next) => {
      if (!view) return;
      await putLens(view.id, view.lens.rules, view.lensSort, next, view.lensBoardWidth);
    },
    [putLens, view],
  );

  const drawBoardWidth = useCallback<Store["drawBoardWidth"]>(
    (width) => {
      if (!view) return;
      setWidthDraft({ viewId: view.id, width: boardWidthOf(width) });
    },
    [view],
  );

  const setBoardWidth = useCallback<Store["setBoardWidth"]>(
    async (width) => {
      if (!view) return;
      setWidthDraft(null);
      const next = boardWidthOf(width);
      if (next === view.lensBoardWidth) return;
      await putLens(view.id, view.lens.rules, view.lensSort, view.lensWidths, next);
    },
    [putLens, view],
  );

  const setViewSort = useCallback<Store["setViewSort"]>(
    async (next) => {
      if (!view) return;
      await updateView(view.id, { sort: next });
    },
    [updateView, view],
  );

  /* --- the card ------------------------------------------------------- */
  /* A view's copy is written by its own route, beside the project's. The
     answer is not read back: the board read the stream rings for brings it. */
  const putViewCardView = useCallback(
    async (viewId: string, next: CardView | null) => {
      setData((current) => ({
        ...current,
        views: current.views.map((v) => (v.id === viewId ? { ...v, cardView: next } : v)),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${viewId}/card-view`, { cardView: next });
      });
    },
    [guarded, tracked],
  );

  const setCardView = useCallback<Store["setCardView"]>(
    async (next, viewId) => {
      if (viewId) return putViewCardView(viewId, next);
      setData((current) => ({ ...current, cardView: next }));
      await guarded(async () => {
        await tracked.patch(`/api/projects/${projectId}/card-view`, { cardView: next });
      });
    },
    [guarded, projectId, putViewCardView, tracked],
  );

  const resetCardView = useCallback<Store["resetCardView"]>(
    async (viewId) => {
      if (viewId) return putViewCardView(viewId, null);
      setData((current) => ({
        ...current,
        cardView: defaultCardView(current.properties, mainBoardGroupById(current.views)),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/projects/${projectId}/card-view`, { cardView: null });
      });
    },
    [guarded, projectId, putViewCardView, tracked],
  );

  const deleteView = useCallback<Store["deleteView"]>(
    async (id) => {
      /* The views are taken from the state as it is when the change lands,
         not as this render drew them, so a view added or moved a moment ago
         is not put back. */
      setData((current) => ({ ...current, views: current.views.filter((v) => v.id !== id) }));
      if (viewId === id) setViewId(data.views.find((v) => v.id !== id)?.id ?? "");
      await guarded(async () => {
        await tracked.del(`/api/views/${id}`);
      });
    },
    [data.views, guarded, setViewId, tracked, viewId],
  );

  const setMainView = useCallback<Store["setMainView"]>(
    async (id) => {
      setData((current) => ({
        ...current,
        views: current.views.map((v) => ({ ...v, isDefault: v.id === id })),
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${id}`, { isDefault: true });
      });
    },
    [guarded, tracked],
  );

  /*
   * The order of the views is the order of the strip, so the answer is worked
   * out here and drawn at once. The board is fetched again only if the write
   * fails.
   */
  const moveView = useCallback<Store["moveView"]>(
    async (id, overId) => {
      const landed = landedAfter(data.views, id, overId);
      if (!landed) return;

      /* The order is laid on the views as they are when it lands, so a view
         added or renamed since this render is kept. */
      setData((current) => ({
        ...current,
        views: landedAfter(current.views, id, overId)?.ordered ?? current.views,
      }));
      await guarded(async () => {
        await tracked.patch(`/api/views/${id}`, { afterId: landed.afterId });
      });
    },
    [data.views, guarded, tracked],
  );

  /* --- properties and options ----------------------------------------- */
  const addOption = useCallback<Store["addOption"]>(
    async (propertyId, name, dates) => {
      try {
        const { option } = await tracked.post<{ option: PropertyDTO["options"][number] }>(
          `/api/properties/${propertyId}/options`,
          { name, ...dates },
        );
        setData((current) => ({
          ...current,
          properties: current.properties.map((p) =>
            p.id === propertyId ? { ...p, options: [...p.options, option] } : p,
          ),
        }));
        return option.id;
      } catch (err) {
        notify(errorText(err, "The option did not save."));
        return null;
      }
    },
    [notify, tracked],
  );

  const patchOption = useCallback<Store["patchOption"]>(
    async (optionId, patch) => {
      const { afterId: _afterId, ...shown } = patch;
      if (Object.keys(shown).length) {
        setData((current) => ({
          ...current,
          properties: current.properties.map((p) => ({
            ...p,
            options: p.options.map((o) => (o.id === optionId ? { ...o, ...shown } : o)),
          })),
        }));
      }
      await guarded(async () => {
        await tracked.patch(`/api/options/${optionId}`, patch);
        if (patch.afterId !== undefined) await refresh();
      });
    },
    [guarded, refresh, tracked],
  );

  /* The order shows at once, in Settings and in every column grouped by the
     property, because both read the one list of options. */
  const moveOption = useCallback<Store["moveOption"]>(
    async (optionId, overId) => {
      const property = data.properties.find((p) => p.options.some((o) => o.id === optionId));
      if (!property) return;
      const landed = landedAfter(property.options, optionId, overId);
      if (!landed) return;

      setData((current) => ({
        ...current,
        properties: current.properties.map((p) =>
          p.id === property.id ? { ...p, options: landed.ordered } : p,
        ),
      }));
      await patchOption(optionId, { afterId: landed.afterId });
    },
    [data.properties, patchOption],
  );

  const deleteOption = useCallback<Store["deleteOption"]>(
    async (optionId) => {
      await guarded(async () => {
        await tracked.del(`/api/options/${optionId}`);
        await refresh();
      });
    },
    [guarded, refresh, tracked],
  );

  const addProperty = useCallback<Store["addProperty"]>(
    (name, type, options) =>
      guarded(async () => {
        await tracked.post(`/api/projects/${projectId}/properties`, { name, type, options });
        await refresh();
      }),
    [guarded, projectId, refresh, tracked],
  );

  const patchProperty = useCallback<Store["patchProperty"]>(
    async (propertyId, patch) => {
      setData((current) => {
        const properties = current.properties.map((p) =>
          p.id === propertyId ? patchedProperty(p, patch) : p,
        );
        if (patch.when === undefined) return { ...current, properties };
        /* A rule takes away the values it hides, as the server does. */
        const read = readWhens(properties);
        return {
          ...current,
          properties: read,
          tasks: current.tasks.map((t) => ({ ...t, values: withoutHidden(t.values, read) })),
        };
      });
      await guarded(async () => {
        await tracked.patch(`/api/properties/${propertyId}`, patch);
        /* The copy above reads rules the server already read, so a rule a
           circle switched off stays off here even when this write frees it.
           The server's rules and values are the answer. */
        if (patch.when !== undefined) await refresh();
      });
    },
    [guarded, refresh, tracked],
  );

  /*
   * Moving a property six rows used to be six clicks and six whole-board
   * refetches, with the page visibly reloading under the hand doing it. The
   * order is ours to guess, with the same `planMove` the route runs, and the
   * route answers what it wrote, so the ranks here are never left stale: a
   * built-in sits among the properties by rank, and an old rank would draw
   * it on the wrong side of the property that moved.
   */
  const moveRow = useCallback<Store["moveRow"]>(
    async (id, overId) => {
      const order = rowOrder(data.properties, data.rowRanks).map((row) => ({ id: row }));
      const landed = landedAfter(order, id, overId);
      if (!landed) return;
      let plan: MovePlan | null;
      try {
        plan = planMove(data.properties, data.rowRanks, id, landed.afterId);
      } catch {
        return;
      }
      if (!plan) return;
      const guess = plan;

      setData((current) => ({
        ...current,
        properties: placed(current.properties, guess.property),
        rowRanks: guess.ranks,
      }));
      await guarded(async () => {
        const res = await tracked.post<{ property: Ranked | null; rowRanks: RowRanks | null }>(
          `/api/projects/${data.project.id}/row-order`,
          { id, afterId: landed.afterId },
        );
        setData((current) => ({
          ...current,
          properties: placed(current.properties, res.property),
          rowRanks: res.rowRanks ?? current.rowRanks,
        }));
      });
    },
    [data.properties, data.rowRanks, data.project.id, guarded, tracked],
  );

  const deleteProperty = useCallback<Store["deleteProperty"]>(
    async (propertyId) => {
      await guarded(async () => {
        await tracked.del(`/api/properties/${propertyId}`);
        await refresh();
      });
    },
    [guarded, refresh, tracked],
  );

  const now: BoardActions = {
    setFilters,
    setLens,
    clearLens,
    promoteLens,
    setSort,
    setWidths,
    drawBoardWidth,
    setBoardWidth,
    setViewSort,
    setCardView,
    resetCardView,
    controlRun,
    setViewId,
    notify,
    refresh,
    wrote,
    send: tracked,
    createTask,
    deleteTask,
    archiveTask,
    restoreTask,
    undeleteTask,
    archiveColumn,
    shipOption,
    moveTask,
    setValue,
    linkBlocker,
    linkParent,
    togglePick,
    pickTo,
    clearPicks,
    unpick,
    setPickedValue,
    archivePicked,
    syncTaskCounts,
    createView,
    updateView,
    deleteView,
    setMainView,
    moveView,
    addOption,
    patchOption,
    moveOption,
    deleteOption,
    addProperty,
    patchProperty,
    moveRow,
    deleteProperty,
  };
  /* The newest closures are put in place before any effect runs, a child's
     layout effect included, so an action called from one never acts on the
     board as it was a render ago. */
  const latest = useRef(now);
  useInsertionEffect(() => {
    latest.current = now;
  });
  const [actions] = useState(() => forwarding(latest, tracked));

  const state = useMemo<BoardState>(
    () => ({
      data,
      user,
      view,
      groupProperty,
      filters,
      viewFilters,
      lens,
      visibleTasks,
      sort,
      viewSort,
      lensSort,
      lensWidths,
      boardWidth,
      cardItems: items,
      cardItemsOf,
      keys,
      nameOf,
      runOf,
      stoppedOf,
      live,
      presence,
      picked: pickedHere,
      isPicked,
    }),
    [
      data,
      user,
      view,
      groupProperty,
      filters,
      viewFilters,
      lens,
      visibleTasks,
      sort,
      viewSort,
      lensSort,
      lensWidths,
      boardWidth,
      items,
      cardItemsOf,
      keys,
      nameOf,
      runOf,
      stoppedOf,
      live,
      presence,
      pickedHere,
      isPicked,
    ],
  );

  const picking = pickedHere.length > 0;
  /* Without the lease, which moves every ping and no card draws. */
  const leaseless = useRef<MemberDTO[] | null>(null);
  const members = useMemo(() => {
    leaseless.current = withoutLease(leaseless.current, data.members);
    return leaseless.current;
  }, [data.members]);
  const people = useMemo<MentionPeople>(
    () => ({ members, former: data.former, me: user.id }),
    [members, data.former, user.id],
  );
  const look = useMemo<CardLook>(
    () => ({
      items,
      members,
      former: data.former,
      timeZone: data.project.timeZone,
      today: data.today,
      keys,
      picking,
      people,
    }),
    [items, members, data.former, data.project.timeZone, data.today, keys, picking, people],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>
        <CardLookContext.Provider value={look}>
          <ToastsContext.Provider value={toasts}>{children}</ToastsContext.Provider>
        </CardLookContext.Provider>
      </StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/** The config with a reverse name put on, or taken off, as the route does. */
/** The properties with one of them at its new rank, in their order again. */
function placed(list: PropertyDTO[], moved: Ranked | null): PropertyDTO[] {
  if (!moved) return list;
  return list
    .map((p) => (p.id === moved.id ? { ...p, position: moved.position } : p))
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
}
