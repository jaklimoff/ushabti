import type { AgentAct, AgentActs } from "./roles";
import type { RowRanks } from "./row-order";
import type { FileRetention } from "./file-retention";
export const PROPERTY_TYPES = [
  "select",
  "multi_select",
  "iteration",
  "person",
  "text",
  "number",
  "date",
  "checkbox",
  "link",
  "relation",
] as const;

export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_TYPE_LABEL: Record<PropertyType, string> = {
  select: "Select",
  multi_select: "Multi-select",
  person: "Person",
  text: "Text",
  number: "Number",
  date: "Date",
  checkbox: "Checkbox",
  link: "Link",
  relation: "Tasks",
  iteration: "Sprint",
};

export const PROPERTY_TYPE_HINT: Record<PropertyType, string> = {
  select: "One option from a list you define. Can group the board.",
  multi_select: "Any number of options from a list you define.",
  person: "One member of the project. Can group the board.",
  text: "Free text.",
  number: "A number.",
  date: "A calendar date.",
  checkbox: "On or off.",
  link: "Web addresses, such as a pull request.",
  relation: "Other tasks of this project, such as a duplicate.",
  iteration: "Sprints: one option each, always with dates. Can group the board.",
};

/** Only these types can become the columns of a board. */
export const GROUPABLE_TYPES: PropertyType[] = ["select", "iteration", "person", "checkbox"];

/**
 * True for a select, and for an iteration, which is a select whose options
 * always carry dates. Ask this, never `type === "select"`, so an iteration
 * works everywhere a select does with no second code path.
 */
export function isSelect(type: string): boolean {
  return type === "select" || type === "iteration";
}

/** True for every type whose values are options from a list somebody defined. */
export function hasOptions(type: string): boolean {
  return isSelect(type) || type === "multi_select";
}

export type PropertyConfig = {
  /**
   * Where a property sits on a card is the card view's business now. This is
   * what older projects wrote before that page existed, and it still seeds the
   * card view a project falls back to. Nothing writes it any more.
   */
  showOnCard?: boolean;
  /**
   * A select's options carry a start, a target and a note. Off unless somebody
   * turns it on, so Status and Priority do not wear date boxes. Read it with
   * `carriesDates()`. It gates the boxes in Settings and the filter's
   * "current", and nothing else: a column header and Ship key off the option's
   * own target, so a property switched off after it was dated still ships.
   */
  dated?: boolean;
  /**
   * An iteration's cadence: a sprint's length in days, which Ship uses for the
   * next sprint. Read it with `readCadence()`, which fills in 14.
   */
  cadence?: { length?: number };
  /**
   * A checkbox's icon, from `OPTION_ICONS`: what a ticked box draws on a card
   * in Icon mode. Read it with `readOptionIcon()`, so a name that left the list
   * reads as none.
   */
  icon?: string | null;
  /**
   * A checkbox's colour, as #rrggbb: the ink its icon wears. Null or absent
   * is the ink of words people read. Read it with `readHex()`.
   */
  color?: string | null;
  /**
   * When this property shows on a task: "Severity, shown when Type is Bug".
   * Absent is always. Read it with `readWhen()`; the board and the export
   * carry only what that read.
   */
  when?: When;
  /**
   * What a new task of each type starts with, by the id of an option of the
   * project's Type: "a Bug starts with Severity Minor". Read it with
   * `readDefaults()`; the board and the export carry only what that read.
   */
  defaults?: Record<string, TaskValue>;
  /**
   * A Tasks property's name as the other task reads it: "Duplicated by" for
   * "Duplicate of". Absent reads under the property's own name, which is what
   * a link that reads the same both ways, such as "Relates to", needs. Read
   * it with `reverseNameOf()`.
   */
  reverseName?: string;
};

/** One select of the same project, and the options of it a task must carry. */
export type When = { propertyId: string; optionIds: string[] };

export type PropertyOptionDTO = {
  id: string;
  name: string;
  color: string;
  /** A name from `OPTION_ICONS`, or null. A stored name that left the list reads as null. */
  icon: string | null;
  position: string;
  /** Days as `YYYY-MM-DD`. Only a select option carries them; elsewhere null. */
  startAt: string | null;
  targetAt: string | null;
  shippedAt: string | null;
  /** Markdown. */
  note: string | null;
};

export type PropertyDTO = {
  id: string;
  name: string;
  type: PropertyType;
  position: string;
  config: PropertyConfig;
  options: PropertyOptionDTO[];
};

export type MemberDTO = {
  id: string;
  name: string;
  /** Null for an agent. Only a person has an email address. */
  email: string | null;
  color: string;
  /** Worn instead of the initials. Null is the initials. */
  emoji: string | null;
  role: string;
  kind: "human" | "agent";
  /**
   * The last moment one of this agent's tokens held the stream open. Null for
   * a person, and for an agent that is not listening. Read it with
   * `isListening()`, never as a flag: it is a lease.
   */
  listeningAt: string | null;
};

/**
 * A user a person value in this project names who is no longer a member.
 * It is kept apart from `members` so nothing that offers a person — a
 * mention, ask mail, presence, People, the picker — offers somebody who left.
 */
export type FormerDTO = Pick<MemberDTO, "id" | "name" | "color" | "emoji" | "kind">;

export type TaskValue = string | string[] | number | boolean | null;

export type TaskDTO = {
  id: string;
  number: number;
  key: string;
  title: string;
  description: string;
  position: string;
  createdAt: string;
  updatedAt: string;
  /**
   * When somebody archived it, or null while it is live. An archived task is
   * on no board and in no list; a search still finds it and its link still
   * opens it.
   */
  archivedAt: string | null;
  values: Record<string, TaskValue>;
  checklistTotal: number;
  checklistDone: number;
  commentCount: number;
  /**
   * The keys of the tasks this one waits on that are not over yet.
   *
   * It is not a value and not a row of the card view: a link is a row of its
   * own, as a run is. The card wears one chain glyph while this is not empty
   * and lists nothing; the two lists belong to the panel.
   */
  blockedBy: string[];
  /**
   * How many of its parts are done, or null when it has none. Done is the
   * project's Done when, read on the server: an archived part is done and a
   * deleted one is not counted. The card draws it and decides nothing.
   */
  parts: { done: number; total: number } | null;
  /**
   * The task this one is a part of, or null. It is a link, read on the
   * server from the parent rows the count of parts already reads. The card
   * names it from the board's own tasks, so a parent that was deleted, and
   * is on no board, draws nothing.
   */
  parentId: string | null;
  /**
   * Who made it, as an id a person value would hold, or null when nobody
   * did or the account is gone. The search palette's pane names them from
   * the board's people, so it asks the server nothing. A task drawn from
   * something other than the board read may leave it out.
   */
  createdBy?: string | null;
};

/**
 * An archived task, as the board carries it.
 *
 * It is deliberately not a `TaskDTO`: no values, no checklist and no comment
 * counts. Nothing draws an archived task, so loading those on every board read
 * would be work nobody sees, and a type of its own means no screen can pass one
 * where a card is wanted. What is here is what a search reads at once — the
 * key and the title — plus the rank it keeps and the moment it went. The
 * description stays on the server: a project with hundreds of archived tasks
 * sent every one of them on every board read, only for a search to look
 * through. `GET /api/projects/{id}/search` looks through them there instead.
 * Everything else comes from `GET /api/tasks/{id}`, which the panel asks for
 * anyway.
 *
 * `shippedIn` is not a value of the task. It is the name of the shipped
 * release the changelog lists the task under, worked out on the read the same
 * way, so the Archived page can say why a task left. Null is a hand archive.
 */
export type ArchivedTaskDTO = {
  id: string;
  number: number;
  key: string;
  title: string;
  position: string;
  archivedAt: string;
  shippedIn: string | null;
};

/**
 * A deleted task, as the drawer lists it.
 *
 * It is not on the board answer and never reaches a board: a deleted task is
 * gone from every view, every list, every search and every count, which is
 * what delete means. The one page that shows it asks for it itself.
 *
 * `goesAt` is the moment the sweep takes it. It is on the row rather than
 * counted in the browser, so the page and the server can never disagree about
 * how long is left.
 */
export type DeletedTaskDTO = {
  id: string;
  number: number;
  key: string;
  title: string;
  position: string;
  deletedAt: string;
  goesAt: string;
};

/* ------------------------------------------------------------------ */
/* The card view                                                       */
/* ------------------------------------------------------------------ */

/**
 * The three parts of a task that behave like properties on a card without
 * being any: its key, its title and its description. The checklist and the
 * comment count join them, because a card draws those too and somebody has to
 * be able to take them off. So do the two days the server stamps on every
 * task, when it was made and when somebody last changed it, and the task it
 * is a part of, which is a link the server reads. Nothing here is a
 * field on a task — the words are fixed, the values come from the task row the
 * board already has.
 */
export const CARD_BUILTINS = [
  "_key",
  "_title",
  "_desc",
  "_parent",
  "_checklist",
  "_parts",
  "_comments",
  "_created",
  "_updated",
] as const;

export type CardBuiltin = (typeof CARD_BUILTINS)[number];

export const CARD_BUILTIN_NAME: Record<CardBuiltin, string> = {
  _key: "Task ID",
  _title: "Title",
  _desc: "Description",
  _parent: "Parent",
  _checklist: "Checklist",
  _parts: "Children",
  _comments: "Comments",
  _created: "Created",
  _updated: "Updated",
};

/**
 * Where a row sits on the card. A card is a header row, a title, a body and a
 * footer, and the two ends of the header and the footer are separate places,
 * so a row can sit left or right. `edge` is the stripe down the left side,
 * `title` belongs to the title alone, and `off` means the card never draws it.
 */
export const CARD_PLACES = [
  "edge",
  "headerL",
  "headerR",
  "body",
  "footerL",
  "footerR",
  "title",
  "off",
] as const;

export type CardPlace = (typeof CARD_PLACES)[number];

export const CARD_PLACE_LABEL: Record<CardPlace, string> = {
  edge: "Edge stripe",
  headerL: "Header left",
  headerR: "Header right",
  body: "Body",
  footerL: "Footer left",
  footerR: "Footer right",
  title: "Title row",
  off: "Not shown",
};

/**
 * How a row reads. Which of these a row may use comes from its kind, not from
 * its type: two property types that read the same way share a kind.
 */
export const CARD_MODES = [
  /* select, multi_select */
  "colour",
  "both",
  "fill",
  /* person */
  "avatar",
  /* anything with words */
  "text",
  "boxed",
  /* a checkbox */
  "icon",
  /* the description */
  "one",
  "two",
  /* the checklist */
  "bar",
  /* the title */
  "fixed",
] as const;

export type CardMode = (typeof CARD_MODES)[number];

/**
 * The kinds a row can be. A property type maps onto one of these, and the kind
 * decides which modes the row offers and how the card draws it. Adding a
 * property type means mapping it to a kind, and nothing else.
 */
export const CARD_KINDS = [
  "id",
  "title",
  "desc",
  "checklist",
  "parts",
  "parent",
  "comments",
  "stamp",
  "select",
  "person",
  "date",
  "flag",
  "text",
  "link",
  "tasks",
] as const;

export type CardKind = (typeof CARD_KINDS)[number];

/** One row of the card view: where it sits and how it reads. */
export type CardRow = { place: CardPlace; mode: CardMode };

/**
 * What every card in the project carries: where each row sits and how it
 * reads. It holds no order. Two rows in one place follow the order of the
 * properties in Settings, with the key, the title and the description before
 * them and the checklist and the comments after, so one drag orders the panel,
 * the card and the list. A row nobody named falls back to the place its kind
 * belongs in, so a new property lands on the card the way it always did.
 */
export type CardView = { rows: Record<string, CardRow> };

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

/**
 * The word that says how a rule reads its property. Nothing here names a
 * field: a rule holds a property id, and the property says which of these it
 * can answer. `src/lib/filters.ts` holds the rules themselves.
 */
export const FILTER_OPS = [
  /* select, multi_select, person, checkbox: the value is one of a chosen set */
  "is",
  "is_not",
  /* text */
  "contains",
  "not_contains",
  /* number */
  "eq",
  "gt",
  "lt",
  /* date */
  "on",
  "before",
  "after",
  /* date, against a window of days rather than one day */
  "within",
  /* anything that can hold nothing */
  "empty",
  "not_empty",
] as const;

export type FilterOp = (typeof FILTER_OPS)[number];

/** The member of a value set that stands for "this task holds nothing here". */
export const NO_VALUE_KEY = "__none__";

/**
 * One rule. `values` carries option ids, member ids, "true" / "false" or
 * NO_VALUE_KEY for the set operators; `text` carries the one word a text,
 * number or date rule compares against. A rule never carries both.
 */
export type FilterRule = {
  propertyId: string;
  op: FilterOp;
  values?: string[];
  /**
   * The text, the number as text, a date as 2026-08-25, or — under `within` —
   * the name of a window of days, such as `this_week`. The words are a closed
   * list in `src/lib/day.ts`, and a rule is stored and handed out with the
   * word in it: what the window covers is worked out from the day the board
   * was read on, so the rule stays true tomorrow.
   */
  text?: string;
};

/** Every rule of a view. They all have to pass: a filter narrows, never widens. */
export type ViewFilters = {
  rules: FilterRule[];
};

/* ------------------------------------------------------------------ */
/* Sorting                                                             */
/* ------------------------------------------------------------------ */

export const SORT_DIRECTIONS = ["asc", "desc"] as const;

export type SortDirection = (typeof SORT_DIRECTIONS)[number];

/**
 * The order a view is drawn in, when somebody has asked for one: the rows of a
 * list, and the cards inside every column of a board. `columnId` is a property,
 * or one of the parts a task has of its own — the same ids the card view is
 * made of, because a list's columns are the card view.
 *
 * It writes nothing. The rank a task carries is the one order every view
 * shares and it stays where it is, so a view with a sort is showing an order
 * it cannot save — which is exactly why a sorted view cannot be dragged into
 * another order. `src/lib/sort.ts` holds the comparing.
 */
export type ViewSort = {
  columnId: string;
  direction: SortDirection;
};

/**
 * The widths one person dragged the columns of a list to, by the same column
 * ids a sort names, each as its share of the list: 0.25 is a quarter of it. A
 * width is a person's, as a sort is: what fits one screen does not fit the
 * next, so it lives in their lens and never on the view.
 */
export type ColumnWidths = Record<string, number>;

/**
 * The shape a view draws the same tasks in. A board puts them in columns; a
 * list puts them in one dense line-per-task, which is what a long backlog
 * wants. Nothing else about a view changes with the kind: the filters, the
 * card view and the one card order are shared by both.
 */
export const VIEW_KINDS = ["board", "list", "roadmap", "timeline"] as const;

export type ViewKind = (typeof VIEW_KINDS)[number];

/**
 * The kinds that read `groupById`. A board makes its columns from it and a
 * roadmap its rows; a list and a timeline keep one unread.
 */
export const GROUPED_KINDS: readonly ViewKind[] = ["board", "roadmap"];

/**
 * Whether a view draws cards, and so has a card or columns to arrange. A
 * roadmap and a timeline draw bars; a timeline still reads the project's card
 * for the colour of a bar and the face after it.
 */
export function drawsCards(kind: ViewKind): boolean {
  return kind === "board" || kind === "list";
}

export const VIEW_KIND_LABEL: Record<ViewKind, string> = {
  board: "Board",
  list: "List",
  roadmap: "Roadmap",
  timeline: "Timeline",
};

/** The archived tasks under one dated option. */
export type ArchivedUnder = {
  /** When the oldest of them was made, as an ISO moment. */
  firstAt: string;
  count: number;
};

export type ViewDTO = {
  id: string;
  name: string;
  /** board | list | roadmap | timeline. What shape this view draws the tasks in. */
  kind: ViewKind;
  /** The property the columns come from. A list may have none. */
  groupById: string | null;
  position: string;
  isDefault: boolean;
  /** Which tasks this view shows, for everybody. Every rule has to pass. */
  filters: ViewFilters;
  /**
   * The rules the person asking added to this view, which only they see. They
   * narrow what `filters` already says and can never widen it.
   *
   * It carries the reader's own rules and nobody else's, so an agent — which
   * has no lens — always reads an empty set here.
   */
  lens: ViewFilters;
  /**
   * The order a list draws them in, or null for the rank every view shares.
   * A board keeps one it was given but never reads it, exactly as it keeps a
   * grouping property it is not using.
   */
  sort: ViewSort | null;
  /**
   * The order the person asking picked on this view, which only they see. It
   * wins over `sort` while it exists. It is kept in the lens beside the rules,
   * so an agent — which has no lens — always reads null here.
   */
  lensSort: ViewSort | null;
  /**
   * How wide the person asking dragged the columns of this list, by column
   * id, as shares of the list. Only the columns somebody dragged are here; the rest keep
   * the width their content gives them. Kept in the lens beside the order, so
   * an agent reads an empty object here.
   */
  lensWidths: ColumnWidths;
  /**
   * How wide the person asking draws the columns of this board, in pixels,
   * read afresh by `readLensBoardWidth`. Kept in the lens beside the order, so
   * an agent reads the default here. A list ignores it.
   */
  lensBoardWidth: number;
  /**
   * The options of the grouping property whose columns start folded, in the
   * option order. Only where a browser that never folded on this view starts:
   * a fold of the person's own wins.
   */
  startFolded: string[];
  /**
   * Whether a list draws each parent's parts folded under it, read afresh.
   * A board ignores it.
   */
  nested: boolean;
  /**
   * This view's own card view, read afresh, or null when it draws the
   * project's. A list's columns are its card view, so a list keeps one here
   * too.
   */
  cardView: CardView | null;
  /**
   * The two date properties a timeline draws its bars between, read afresh:
   * a pointer to a property that is gone or is not a date reads as null.
   * Every view carries it; only a timeline reads it.
   */
  dates: { startBy: string | null; endBy: string | null };
};

export type ChecklistItemDTO = {
  id: string;
  text: string;
  done: boolean;
  position: string;
};

export type CommentDTO = {
  id: string;
  body: string;
  createdAt: string;
  /** When an edit last changed the words; null for a comment never changed. */
  editedAt: string | null;
  /** Written by the project itself, as a roll does. Its author is null and nobody was removed. */
  byProject: boolean;
  /** The name of the personal token the author wrote it with, if any. */
  via: string | null;
  author: {
    id: string;
    name: string;
    color: string;
    emoji: string | null;
    kind: "human" | "agent";
  } | null;
};

export type ActivityDTO = {
  id: string;
  kind: string;
  data: Record<string, unknown>;
  createdAt: string;
  /** The name of the personal token the actor acted with, if any. */
  via: string | null;
  actor: {
    id: string;
    name: string;
    color: string;
    emoji: string | null;
    kind: "human" | "agent";
  } | null;
};

/** One end of a link — a blocker or a part — as the panel draws the row. */
export type TaskLinkDTO = {
  id: string;
  key: string;
  title: string;
  /** True when it is archived, or holds the option the project calls done. */
  over: boolean;
};

/** A task whose Tasks value names this one, as the panel draws it. */
export type PointerDTO = { id: string; key: string; title: string; archived: boolean };

export type TaskDetailDTO = TaskDTO & {
  /** Who made it, or null when their account is gone or nobody did. */
  creator: FormerDTO | null;
  /**
   * Both ends of the chain: what this task waits on, and what waits on it.
   * They carry the tasks that are over as well, struck through in the panel,
   * because a link nobody can see is a link nobody can remove.
   */
  links: { blockedBy: TaskLinkDTO[]; blocks: TaskLinkDTO[] };
  /** The task this one is part of, one level deep. */
  parent: TaskLinkDTO | null;
  /** The parts of this task, in board order. A part that is over is struck through. */
  children: TaskLinkDTO[];
  /**
   * The other side of each Tasks property: the tasks whose value names this
   * one, live and archived, by key. Worked out on every read and never
   * stored. A property nothing points through is not here.
   */
  pointedBy: { propertyId: string; tasks: PointerDTO[] }[];
  checklist: ChecklistItemDTO[];
  comments: CommentDTO[];
  /** The newest sixty lines, newest first. Older ones are `GET /api/tasks/{id}/activity?before=`. */
  activity: ActivityDTO[];
  /** Whether lines older than the ones in `activity` exist. */
  activityMore: boolean;
  /** The open run of this task, with its plan and its log. */
  run: AgentRunDetailDTO | null;
  /**
   * The runs that are over, newest first, at most twenty. A row of the
   * history, not a whole run: no plan, no log and no counts. One of those in
   * full is `GET /api/runs/{id}`.
   */
  pastRuns: AgentRunRowDTO[];
  /** How many runs are over, of which `pastRuns` is the newest twenty. */
  pastRunsTotal: number;
  /** The task's ready files, newest first. Empty while files are off. */
  attachments: AttachmentDTO[];
  /** Whether the reader follows the task. Always false for an agent. */
  following: boolean;
};

/** A file on a task. It is read only through `url`, which checks the project. */
export type AttachmentDTO = {
  id: string;
  taskId: string;
  uploaderId: string | null;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  createdAt: string;
  /**
   * When the board took the bytes away, or null while the file is there. The
   * row stays, so the markdown that names it reads as a quiet line, and
   * `url` answers 410.
   */
  removedAt: string | null;
  url: string;
};

/* ------------------------------------------------------------------ */
/* Agent runs                                                          */
/* ------------------------------------------------------------------ */

/**
 * Where a run is. Two of these words are open runs that stopped on purpose:
 * `waiting` asked a person a question, `handed_over` gave the task to somebody
 * else. They are told apart because the rules differ — an answer wakes the
 * agent that asked, while the next agent's claim closes a hand-over and takes
 * the task.
 */
export const RUN_STATUSES = [
  "running",
  "paused",
  "waiting",
  "handed_over",
  "done",
  "failed",
  "stopped",
  "taken_over",
  "lost",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

/** A run is over once it reaches one of these. */
export const CLOSED_STATUSES: RunStatus[] = ["done", "failed", "stopped", "taken_over", "lost"];

export const RUN_CONTROLS = ["pause", "resume", "stop"] as const;

export type RunControl = (typeof RUN_CONTROLS)[number];

export type RunStepState = "todo" | "active" | "done";

export type AgentRunStepDTO = {
  id: string;
  text: string;
  state: RunStepState;
  index: number;
};

export type AgentRunLogDTO = {
  id: string;
  text: string;
  createdAt: string;
};

/**
 * A run, in the columns the run itself holds.
 *
 * This is what a history row is. The counts and the last log line are not
 * here, because they come from two other tables and a row of the history
 * draws none of them: who, when, how long, how it ended, what it was for. An
 * agent reading `pastRuns` wants the goal and the outcome. One of those runs
 * whole, counts and plan and log, is still `GET /api/runs/{runId}`.
 */
export type AgentRunRowDTO = {
  id: string;
  taskId: string;
  status: RunStatus;
  goal: string;
  /** What the agent is doing right now, in one line. */
  step: string;
  control: RunControl | null;
  startedAt: string;
  /** The last report. It moves only when the agent says the work moved. */
  updatedAt: string;
  /** The last sign of life. A beat writes this and nothing else. */
  beatAt: string;
  /** When the next report is due, if the last one said. Null is the ordinary lease. */
  reportDueAt: string | null;
  endedAt: string | null;
  agent: { id: string; name: string; color: string; emoji: string | null };
};

/** A run with what the card of a live run draws: the progress and the last word. */
export type AgentRunDTO = AgentRunRowDTO & {
  stepsTotal: number;
  stepsDone: number;
  /** The newest line of the log. The panel shows the rest. */
  lastLog: string | null;
};

/** A run the lease closed, as the card's one quiet line draws it. */
export type StoppedRunDTO = Pick<AgentRunRowDTO, "id" | "taskId" | "agent"> & { endedAt: string };

export type AgentRunDetailDTO = AgentRunDTO & {
  steps: AgentRunStepDTO[];
  /** The newest forty lines, oldest first. */
  log: AgentRunLogDTO[];
  /** Lines older than `log` remain: `GET /api/runs/{id}?before=` reads them. */
  logMore: boolean;
};

/** A comment a person wrote on the task since the run's last report. */
export type SaidDTO = {
  id: string;
  author: { id: string; name: string };
  /** Cut at 2,000 characters, ending in "…", when `cut` is true. */
  body: string;
  cut: boolean;
  createdAt: string;
};

/**
 * The answer to a report. `said` is what people wrote since the last report,
 * oldest first and at most ten; `saidMore` counts the older ones left out. A
 * beat answers with `run` and `control` only.
 */
export type RunReportDTO = {
  run: AgentRunDetailDTO;
  control: RunControl | null;
  said: SaidDTO[];
  saidMore: number;
};

export type AgentTokenDTO = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  listeningAt: string | null;
};

export type AgentDTO = {
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  createdAt: string;
  tokens: AgentTokenDTO[];
  /** What an admin switched on or off for it on this board; see `agentMay`. */
  acts: AgentActs;
};

/**
 * What `/api/agent/me` answers: who the token is, and the one board it opens,
 * with the acts an admin switched off for it there.
 */
export type AgentMeDTO = {
  agent: { id: string; name: string; color: string; emoji: string | null };
  project: {
    id: string;
    name: string;
    key: string;
    role: string;
    /** The open runs on this board that wait on a person. */
    waiting: number;
    off: { act: AgentAct; words: string }[];
  };
};

/**
 * One line of the project's activity, for an agent that catches up. The
 * stream only rings; this is what it rang about. It carries the actor's kind
 * so that an agent can leave alone what another agent did.
 */
export type ActivityFeedEntryDTO = {
  id: string;
  kind: string;
  taskId: string | null;
  taskKey: string | null;
  data: Record<string, unknown>;
  createdAt: string;
  /** The name of the personal token the actor acted with, if any. */
  via: string | null;
  actor: { id: string; name: string; kind: "human" | "agent" } | null;
};

/** A personal token as its person's account page lists it. Never the secret. */
export type PersonalTokenDTO = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  /** Null for a token that never expires. */
  expiresAt: string | null;
  lastUsedAt: string | null;
};

export type ProjectDTO = {
  id: string;
  name: string;
  key: string;
  /** The colour the project is drawn by, one of `PROJECT_COLORS`. */
  color: string;
  ownerId: string;
  role: string;
  /**
   * The property and the options this project calls done, or null for
   * archived. It is what makes a blocker stop blocking, and it is read afresh:
   * an option that is gone drops out, and a row naming a property that is
   * gone, or no option left, arrives here as null.
   */
  doneWhen: { propertyId: string; optionIds: string[] } | null;
  /**
   * The number property a column's progress bar sums, or null to count
   * tasks. Read afresh: a property that is gone, or is not a number, arrives
   * here as null.
   */
  progressBy: string | null;
  /**
   * The select this project names as its Type, or null for none. A type is an
   * option of it. Read afresh: a property that is gone, or is not a single
   * select, arrives here as null.
   */
  typeBy: string | null;
  /**
   * The select this project ships releases by, or null when Use releases is
   * off. Read afresh: a property that is gone, or is not a select, arrives
   * here as null.
   */
  releaseBy: string | null;
  /**
   * The iteration this project runs sprints by, or null when Use sprints is
   * off. Read afresh, as `releaseBy` is.
   */
  sprintBy: string | null;
  /**
   * The zone this project's day is worked out in, as an IANA name. UTC until
   * the owner says otherwise, and read afresh: a name this runtime does not
   * know arrives here as UTC.
   */
  timeZone: string;
  /**
   * How many tasks were ever made here, archived and deleted ones included.
   * It only grows, so a board in use never reads as a new one again.
   */
  tasksMade: number;
  /** Whether `/changelog/{key in lower case}` answers without a session. */
  publicChangelog: boolean;
  /**
   * How long an archived task keeps its files, per kind. Read afresh by
   * `readFileRetention`, so every kind is answered.
   */
  fileRetention: FileRetention;
  /**
   * How an agent works on this board, in Markdown. Null on a board an agent
   * reads: it gets the rules once, on the answer to its claim, and not again
   * on every read a run makes.
   */
  agentRules: string | null;
  /**
   * Whether the reader may change the board's structure, as the option PATCH
   * answers it. False only for an agent whose admin switched Change structure
   * off; a person always may. A roadmap bar drags its end only when true.
   */
  mayStructure: boolean;
};

/** An email the owner added before it had an account. */
export type InviteDTO = {
  email: string;
  createdAt: string;
  /** False once its link is old, or for an invite made before links: New link mends it in one press. */
  live: boolean;
  /** The role the person joins with. */
  role: "member" | "admin";
  /** Who sent it. Their invites end when they may no longer invite. */
  invitedBy: string;
};

/**
 * A task as a filter names it and its picker finds it: no description and no
 * values, so a whole project of them stays light.
 */
export type NamedTaskDTO = Pick<
  TaskDTO,
  "id" | "number" | "key" | "title" | "position" | "updatedAt" | "archivedAt"
>;

export type BoardData = {
  project: ProjectDTO;
  /**
   * The day it is in the project's zone, as YYYY-MM-DD.
   *
   * A relative date rule — "due this week" — is read against this and against
   * nothing else. The server makes it and sends it, as `/activity` sends
   * `now`, so the browser hydrates with the day the server drew and no clock
   * of its own ever reaches a filter. A board left open over midnight keeps
   * yesterday until something makes it read again.
   */
  today: string;
  members: MemberDTO[];
  /** People a task still names who left the project. Never offered as a choice. */
  former: FormerDTO[];
  /** Emails invited and not yet signed up. They join the moment they do. */
  invites: InviteDTO[];
  properties: PropertyDTO[];
  views: ViewDTO[];
  /** What a card carries, read afresh: a row naming a dead property is gone. */
  cardView: CardView;
  /** Where each part a task has of its own sits among the properties, for the ones somebody moved. */
  rowRanks: RowRanks;
  /** The live tasks. Every board, every list and every filter reads only these. */
  tasks: TaskDTO[];
  /**
   * The archived ones, which no view draws. They are here because a search
   * looks at every task in the project and answers on the keystroke, and
   * because a link to an archived task has to open its panel. Keeping them in
   * a list of their own, in a lighter shape, means no screen can draw one by
   * forgetting to ask.
   *
   * The board page's first answer carries only the ones its first paint
   * names, through `firstPageBoard()`, and no stamp, so the stream's first
   * read brings the rest: a long archive no longer weighs on the first HTML.
   * A page opened on a task carries them all, since that task may be one.
   */
  archived: ArchivedTaskDTO[];
  /**
   * The stamp of `archived` as the server sent it: a hash of everything the
   * list carries. A board read that sends it back is answered without the
   * list while it still holds. Settings carries none.
   */
  archivedStamp?: string;
  /**
   * What the archived tasks under each option with a target date add up to,
   * by option id. An archived task carries no values here, and a release that
   * shipped archived its work, so a roadmap would lose the day it began.
   */
  archivedUnder: Record<string, ArchivedUnder>;
  /** Only the runs that are still open. One per task at most. */
  runs: AgentRunDTO[];
  /**
   * The tasks whose newest run the lease closed and nobody has touched since,
   * one per task at most. Worked out afresh on every read; nothing clears it.
   */
  stopped: StoppedRunDTO[];
  /**
   * Every task of the project, live and archived, when `tasks` holds only a
   * few of them. Settings reads that: it carries the tasks the card view
   * preview draws, and nothing it does needs the rest.
   */
  taskCount?: number;
  /**
   * The tasks the views' own rules point at, live and archived, so Settings
   * can name them without the board. One that is not here is deleted. Only
   * Settings carries it.
   */
  ruleTasks?: NamedTaskDTO[];
};

/**
 * A board read as it crosses the wire. It leaves `archived` out when the
 * caller sent the stamp of the list as it is now; the caller then reads it as
 * the list it kept under that stamp.
 */
export type BoardAnswer = Omit<BoardData, "archived"> & { archived?: ArchivedTaskDTO[] };

/* ------------------------------------------------------------------ */
/* Webhooks                                                            */
/* ------------------------------------------------------------------ */

/**
 * The feed words a webhook can ring for. They are the kinds the activity
 * table already writes, and nothing else: a webhook rings what the feed
 * records, and the feed is the record.
 *
 * A change that writes no feed line — a view, a property, the card view —
 * rings nothing, on purpose.
 */
export const WEBHOOK_KINDS = [
  "created",
  "title",
  "description",
  "value",
  "checklist",
  "comment",
  "run",
  "archive",
  "link",
  "deleted",
  "reset",
  "import",
  "attachment",
  "rules",
] as const;

export type WebhookKind = (typeof WEBHOOK_KINDS)[number];

/** What each word means on the settings page, in the person's language. */
export const WEBHOOK_KIND_LABEL: Record<WebhookKind, string> = {
  created: "Task created",
  title: "Title",
  description: "Description",
  value: "A property value",
  checklist: "Checklist",
  comment: "Comment",
  run: "Agent run",
  archive: "Archived",
  link: "Blocked by and parent",
  deleted: "Deleted",
  reset: "Reset link",
  import: "A board brought in",
  attachment: "A file",
  rules: "Agent rules",
};

/**
 * The body of one delivery. It is the doorbell the stream rings, written
 * down: that something changed and where, never what.
 *
 * There is no title here, no value, and no before and after. The receiver
 * reads `GET /api/projects/{projectId}/activity?after=…` with its own token,
 * exactly as an agent on the stream does, and skips a `delivery` it has seen.
 */
export type WebhookPayload = {
  /** This delivery, so a receiver can skip one twice. */
  delivery: string;
  projectId: string;
  projectKey: string;
  kind: string;
  /** Null on a line about the project rather than about a task. */
  taskId: string | null;
  taskKey: string | null;
  /** When the feed line was written. */
  at: string;
};

/** How the last try went, as the settings page says it. */
export type WebhookDeliveryState = "delivered" | "waiting" | "failed";

export type WebhookDeliveryDTO = {
  id: string;
  state: WebhookDeliveryState;
  /** The HTTP code of the last try, or null if nothing answered. */
  code: number | null;
  /** Why the last try failed, in one line. Null while it has not. */
  error: string | null;
  tries: number;
  /** When it was queued. The page counts from here. */
  at: string;
};

export type WebhookDTO = {
  id: string;
  url: string;
  /** Enough of the secret to tell two apart. The whole of it is shown once. */
  prefix: string;
  /** The kinds it rings for. Empty means every kind. */
  kinds: WebhookKind[];
  active: boolean;
  createdAt: string;
  /** The newest delivery, which is the line the page shows. */
  lastDelivery: WebhookDeliveryDTO | null;
};

/* ------------------------------------------------------------------ */
/* Bringing a board in                                                 */
/* ------------------------------------------------------------------ */

/** One list, or one label, and the option it will land on. */
export type ImportRowDTO = {
  /** The id it has in the file, which is how the owner's answer names it. */
  sourceId: string;
  name: string;
  /** How many cards of this import wear it. */
  cards: number;
  /** The option it goes to, or null when the import adds one. */
  optionId: string | null;
  optionName: string;
  making: boolean;
};

/**
 * What an import would do, as the preview draws it.
 *
 * It carries counts and never the cards themselves: the browser already holds
 * the file, and a preview that shipped two thousand tasks back would be the
 * whole import twice.
 */
export type ImportPreviewDTO = {
  /** The word of the source this came from, a key of `SOURCE_NAMES`. */
  source: string;
  /** What the board was called on the other side. */
  board: string;
  /** The property the lists become options of. */
  group: { propertyId: string | null; name: string; making: boolean };
  /** The other properties this import writes into, and whether it makes them. */
  properties: { name: string; making: boolean }[];
  lists: ImportRowDTO[];
  labels: ImportRowDTO[];
  /** Each select the import writes into: the property, found or made, and a
   * row for every option of the source, in its order. */
  selects: {
    sourceId: string;
    propertyId: string | null;
    name: string;
    making: boolean;
    options: ImportRowDTO[];
  }[];
  tasks: { coming: number; already: number };
  /** How many of the tasks coming go under a parent, and under how many. */
  parents: { parts: number; parents: number };
  /** Of the tasks coming, how many have no column and come with the group
   * property empty. */
  columnless: number;
  archived: { inFile: number; coming: boolean };
  people: { matched: string[]; named: string[] };
  /** What will not come, in sentences. */
  dropped: string[];
  /** The sentence said first, before the counts, such as a file cut short;
   * or null. */
  warning: string | null;
};

/** What one import made. The page says this and then sends you to the board. */
export type ImportMadeDTO = {
  importId: string;
  tasks: number;
  options: number;
  already: number;
};
