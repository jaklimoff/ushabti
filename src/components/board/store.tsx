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
import type { CardItem, TaskKeys } from "@/lib/card-view";
import { sameSeats, type Seat, seatsOn, whoSits, withoutLease } from "@/lib/presence";
import type { BoardData, MemberDTO } from "@/lib/types";
import { personOf } from "@/lib/people";
import type { SessionUser } from "@/components/ui/UserMenu";
import { Toasts, useToasts, type Toast } from "@/components/ui/Toasts";
import type { Store } from "./store-types";
import { useBoardDerived } from "./useBoardDerived";
import { useBoardStream } from "./useBoardStream";
import { useBoardSync } from "./useBoardSync";
import { useCardViewActions } from "./useCardViewActions";
import { useLensActions } from "./useLensActions";
import { useOpenView } from "./useOpenView";
import { usePickedActions, usePickedHere, usePicks } from "./usePicks";
import { usePropertyActions } from "./usePropertyActions";
import { useTaskActions } from "./useTaskActions";
import { useValueActions } from "./useValueActions";
import { useViewActions } from "./useViewActions";

export type { Send } from "./store-types";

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
  const { toasts, notify } = useToasts();
  const projectId = data.project.id;

  const { pickedRaw, setPickedRaw, togglePick, pickTo, clearPicks, unpick } = usePicks();
  const { viewId, setViewId } = useOpenView({
    projectId,
    views: data.views,
    reads,
    initialView,
    clearPicks,
  });
  const { writes, wrote, refreshRef } = useBoardSync({
    initial,
    projectId,
    reads,
    shipped,
    setData,
    notify,
  });
  const { live, presence } = useBoardStream(projectId, refreshRef);

  const {
    view,
    groupProperty,
    viewFilters,
    lens,
    filters,
    viewSort,
    lensSort,
    lensWidths,
    setWidthDraft,
    boardWidth,
    sort,
    items,
    keys,
    nameOf,
    cardItemsOf,
    visibleTasks,
    drawnTasks,
    runOf,
    stoppedOf,
  } = useBoardDerived(data, viewId, user.id);
  const { pickedHere, isPicked } = usePickedHere(pickedRaw, drawnTasks);

  const { saysDone, ...taskActions } = useTaskActions(data, writes);
  const valueActions = useValueActions(writes, saysDone);
  const pickedActions = usePickedActions(writes, {
    pickedHere,
    setPickedRaw,
    clearPicks,
    saysDone,
  });
  const viewActions = useViewActions(data, writes, { view, viewId, setViewId });
  const lensActions = useLensActions(data, writes, view, setWidthDraft);
  const cardViewActions = useCardViewActions(writes);
  const propertyActions = usePropertyActions(data, writes);

  const now: BoardActions = {
    ...taskActions,
    ...valueActions,
    ...pickedActions,
    ...viewActions,
    ...lensActions,
    ...cardViewActions,
    ...propertyActions,
    togglePick,
    pickTo,
    clearPicks,
    unpick,
    setViewId,
    notify,
    refresh: writes.refresh,
    wrote,
    send: writes.tracked,
  };
  /* The newest closures are put in place before any effect runs, a child's
     layout effect included, so an action called from one never acts on the
     board as it was a render ago. */
  const latest = useRef(now);
  useInsertionEffect(() => {
    latest.current = now;
  });
  const [actions] = useState(() => forwarding(latest, writes.tracked));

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
