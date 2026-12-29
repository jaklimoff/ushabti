import type { Dispatch, SetStateAction } from "react";
import type { Notify } from "@/components/ui/Toasts";
import type { SessionUser } from "@/components/ui/UserMenu";
import type { Change } from "@/lib/bulk";
import type { CardItem, TaskKeys, TaskName } from "@/lib/card-view";
import type { OptionDates } from "@/lib/option-dates";
import type { OptionIcon } from "@/lib/option-icons";
import type { PropertyPatch } from "@/lib/property-patch";
import type { ShipDone, ShipRest } from "@/lib/ship";
import type {
  AgentRunDTO,
  BoardData,
  CardView,
  ColumnWidths,
  FilterRule,
  PropertyDTO,
  PropertyType,
  RunControl,
  StoppedRunDTO,
  TaskDTO,
  TaskValue,
  ViewDTO,
  ViewFilters,
  ViewKind,
  ViewSort,
} from "@/lib/types";
import type { WriteLine } from "@/lib/writes";
import type { Presence } from "./store-presence";

/** A write the store's line sends as the tab goes. */
export type Leaving = { keepalive?: boolean };

/** A write sent through the one rule of `trackWrites`. */
export type Send = {
  post: <T = unknown>(url: string, payload?: unknown, options?: Leaving) => Promise<T>;
  put: <T = unknown>(url: string, payload?: unknown, options?: Leaving) => Promise<T>;
  patch: <T = unknown>(url: string, payload?: unknown) => Promise<T>;
  del: <T = unknown>(url: string) => Promise<T>;
};

export type Store = {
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
  /**
   * Sets one property on every picked task, in one call. With a change,
   * `value` is the one option a multi-select gains or loses.
   */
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

/**
 * What an action needs to change the board: the board's own setter, and the
 * ways a write goes out. `useBoardSync` makes it, and every hook of actions
 * takes it, so no action has a reason to reach for `api`.
 */
export type BoardWrites = {
  projectId: string;
  setData: Dispatch<SetStateAction<BoardData>>;
  tracked: Send;
  line: WriteLine;
  guarded: (work: () => Promise<void>) => Promise<boolean>;
  refresh: () => Promise<void>;
  notify: Notify;
};
