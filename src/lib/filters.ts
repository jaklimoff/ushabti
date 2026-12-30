import {
  DATE_WINDOW_NAME,
  DATE_WINDOW_SAID,
  DATE_WINDOWS,
  isDateWindow,
  todayIn,
  windowDays,
  type DateWindow,
} from "./day";
import {
  type AgentRunRowDTO,
  FILTER_OPS,
  type FilterOp,
  type FilterRule,
  hasOptions,
  type FormerDTO,
  isSelect,
  type MemberDTO,
  NO_VALUE_KEY,
  type PropertyDTO,
  type PropertyOptionDTO,
  type PropertyType,
  type TaskDTO,
  type TaskValue,
  type ViewFilters,
} from "./types";
import { isId } from "./ids";
import { personName, personOf } from "./people";
import { taskOf } from "./related";
import { linksOf } from "./web-links";
import { carriesDates, optionStarts, splitShipped } from "./option-dates";
import { cutText } from "./cut-text";

/**
 * A filter is a rule about one property. Nothing here names Status, Priority or
 * a due date: a rule holds a property id, and the property says how to read it.
 * Adding a property type means adding a case to `matches`, and nothing else.
 *
 * The words a rule is made of live in `types.ts`, beside the DTO that carries
 * them. What they mean lives here.
 */

export const EMPTY_FILTERS: ViewFilters = { rules: [] };

/* ------------------------------------------------------------------ */
/* The one rule that is not about a property                           */
/* ------------------------------------------------------------------ */

/**
 * "Is this task waiting on another one?"
 *
 * It is a built-in rule the way `_key` is a built-in row of the card: a fixed
 * word, not a property, and nothing writes it. A blocked-by link is not a
 * field on a task, so there is no property to filter by and adding one would
 * put a fixed field back on the board.
 *
 * The word is read as a checkbox, so every part of a filter already knows
 * what to do with it: one operator, two values, a chip that says "Blocked" or
 * "Not blocked". `readFilters` keeps it, because a word cannot be deleted,
 * and `seedValues` skips it, because there is nothing to write.
 */
export const BLOCKED_KEY = "_blocked";

/**
 * "Is an agent waiting on a person here?"
 *
 * The second built-in word, and built exactly as the first one is. A run is
 * not a field on a task either, so it reads off the open run rather than off
 * the values, and it is a checkbox from there on.
 *
 * Only `waiting` counts, and not every word of `WAITING_STATUSES`. A run that
 * waits asked a person something and cannot go on until somebody answers; a
 * hand-over gave the task away and waits for nobody in particular. The rule
 * answers one question — where does an agent wait for me — and the answer
 * leaves it the moment the run moves on.
 */
export const AGENT_WAITING_KEY = "_agent_waiting";

/**
 * "When was it made?" and "When did somebody last change it?"
 *
 * Two more built-in words, read off the two moments the server stamps on the
 * task row. Each is a date from here down, read as the day it was in the
 * project's zone. They share their ids with the rows of the card view, because
 * they are the same two days.
 */
export const CREATED_KEY = "_created";

/**
 * "Which task is this one a part of?"
 *
 * A parent is a link on the task row, not a property, so it is a built-in
 * word as Blocked is. It reads as a Tasks property from here down: the same
 * four operators, the same picker, a chip that names the parent by its key.
 * Only the direct parent counts. It shares its id with the card's row, because
 * it is the same link.
 */
export const PARENT_KEY = "_parent";
export const UPDATED_KEY = "_updated";

/**
 * The one status that means an agent asked a person something. The "Agent
 * waiting" filter, the top bar's list of questions, and the "for you" number
 * of Home, the sidebar and `/api/agent/me` all read it. A hand-over is not in
 * it: its words name whoever has the task in free text, so nothing can say it
 * waits for you. Home and the sidebar count it apart, by `HANDED`.
 */
export const WAITS = "waiting";

/** The status of a run that handed its task to somebody else. */
export const HANDED = "handed_over";

/**
 * The tasks whose open run waits for a person, by id.
 *
 * The board carries the open runs beside the tasks rather than on them, so the
 * caller hands this in the way it hands in `today`: one answer for the whole
 * board, worked out once.
 */
export function waitingTasks(runs: Pick<AgentRunRowDTO, "taskId" | "status">[]): Set<string> {
  return new Set(runs.filter((run) => run.status === WAITS).map((run) => run.taskId));
}

/**
 * The member of a person rule's set that stands for whoever is reading.
 *
 * It is a value, as NO_VALUE_KEY is, and never the id of a person: the view is
 * shared, so "Assignee is Me" has to mean me on my screen and you on yours.
 * The stored rule keeps the word. `matches` reads it against the viewer it is
 * handed, and `seedValues` writes that viewer, so nothing rewrites the rule.
 * An agent reads it as itself. With nobody to read it as, it matches nobody.
 */
export const ME_KEY = "__me__";

/**
 * The member of a select rule's set that stands for the option that is on now.
 *
 * It is a value, as ME_KEY is, so "Sprint is current, or nothing yet" is one
 * rule. The stored rule keeps the word, and `matches` reads it against `today`
 * and the options, so nobody edits it when the next sprint begins. A sprint
 * past its end stays current until somebody ships it, so a sprint board moves
 * on at a press of Ship and never on a clock. Every screen reads the same day,
 * so it means one sprint for the team.
 */
export const CURRENT_KEY = "__current__";

/**
 * True when the option can be current on some day. That takes a target: an
 * option with only a start is never current, so it does not count as dated.
 */
function isDated(option: PropertyOptionDTO): boolean {
  return option.targetAt !== null;
}

/**
 * True when a rule about this property may say "current". Only a select whose
 * options carry dates is asked, and with none of them dated the word would
 * name nothing on any day. A rule that already holds the word is offered it
 * anyway: `readFilters` keeps the word after the dates are gone, and the
 * menu has to show it so that somebody can take it off.
 */
export function offersCurrent(property: PropertyDTO, chosen: readonly string[]): boolean {
  if (!isSelect(property.type)) return false;
  if (chosen.includes(CURRENT_KEY)) return true;
  return carriesDates(property) && property.options.some(isDated);
}

/**
 * The ids of the options that hold `today`, with both edges included, as
 * `is within` has them. An option begins where `optionStarts` says, which is
 * where its roadmap bar begins: a release with only a target starts the day
 * after the one before it ends, so planned releases take turns. The first with
 * nothing before it is open, which is what its bar says too, since its bar
 * starts on or before today. A missing target is not open: an option with only
 * a start never ends, and every sprint that forgot its target would stay
 * current for ever. A shipped option is never current, on any day. Days are
 * `YYYY-MM-DD`, so text order is date order.
 *
 * An iteration has two rules on top, because only Ship ends a sprint. A
 * sprint past its end that nobody shipped is still the current one: without
 * it, its column and its open tasks would leave a board filtered on "is
 * current" the day after its end. The oldest such sprint wins, so the next one
 * becomes current when it ships. And a sprint shipped before its end hands the
 * day on at once: when no open sprint holds today, the first open one after
 * the newest shipped one is current, by start and then the Settings order.
 */
function currentOptions(property: PropertyDTO, today: string): string[] {
  const open = property.options.filter((o) => o.targetAt !== null && !o.shippedAt);
  if (property.type === "iteration") {
    const ended = open.filter((o) => o.targetAt! < today);
    if (ended.length) {
      // The options are in the Settings order, which breaks a tie of one end day.
      const oldest = ended.reduce((a, b) => (b.targetAt! < a.targetAt! ? b : a));
      return [oldest.id];
    }
  }
  const starts = optionStarts(property.options);
  const holding = open.filter((o) => (starts.get(o.id) ?? today) <= today && today <= o.targetAt!);
  if (holding.length || property.type !== "iteration") return holding.map((o) => o.id);
  return nextAfterShipped(property, starts, today);
}

/* The first open sprint after the newest shipped one, in the order of their
   starts with the Settings order breaking a tie. A sprint with no start sorts
   where nothing before it does, first. Before the shipped one began, it has
   handed nothing on, so nothing is current. */
function nextAfterShipped(
  property: PropertyDTO,
  starts: Map<string, string | null>,
  today: string,
): string[] {
  const dated = property.options
    .map((o, index) => ({ o, index, start: starts.get(o.id) ?? "" }))
    .filter(({ o }) => o.targetAt !== null)
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.index - b.index));
  let newest = -1;
  dated.forEach(({ o }, i) => {
    if (o.shippedAt) newest = i;
  });
  if (newest < 0 || dated[newest].start > today) return [];
  const next = dated.slice(newest + 1).find(({ o }) => !o.shippedAt);
  return next ? [next.o.id] : [];
}

/**
 * The one option that holds `today`, or null when none does or two overlap.
 * A picker opens on it and the composer seeds it, so both mean the sprint a
 * filter "is current" means, and neither works a date out of its own.
 */
export function currentOption(property: PropertyDTO, today: string): string | null {
  if (!isSelect(property.type)) return null;
  const now = currentOptions(property, today);
  return now.length === 1 ? now[0] : null;
}

/**
 * The rule's stand-in property. A checkbox is what it reads like, so it is
 * one: the menu, the chip and the matching all follow from the type.
 */
export const BLOCKED_PROPERTY: PropertyDTO = {
  id: BLOCKED_KEY,
  name: "Blocked",
  type: "checkbox",
  position: "",
  config: {},
  options: [],
};

/** The stand-in of the second word, a checkbox for the same reason. */
export const AGENT_WAITING_PROPERTY: PropertyDTO = {
  id: AGENT_WAITING_KEY,
  name: "Agent waiting",
  type: "checkbox",
  position: "",
  config: {},
  options: [],
};

/** The stand-in of the parent, a Tasks property, since a parent is a task. */
export const PARENT_PROPERTY: PropertyDTO = {
  id: PARENT_KEY,
  name: "Parent",
  type: "relation",
  position: "",
  config: {},
  options: [],
};

/** The stand-ins of the two days, dates for the same reason. */
export const CREATED_PROPERTY: PropertyDTO = {
  id: CREATED_KEY,
  name: "Created",
  type: "date",
  position: "",
  config: {},
  options: [],
};

export const UPDATED_PROPERTY: PropertyDTO = {
  id: UPDATED_KEY,
  name: "Updated",
  type: "date",
  position: "",
  config: {},
  options: [],
};

/** The words that are not properties, in the order the panel lists them. */
const BUILT_IN: PropertyDTO[] = [
  BLOCKED_PROPERTY,
  AGENT_WAITING_PROPERTY,
  PARENT_PROPERTY,
  CREATED_PROPERTY,
  UPDATED_PROPERTY,
];

/** True when a rule names one of the two days the server stamps. */
function isStamp(propertyId: string): boolean {
  return propertyId === CREATED_KEY || propertyId === UPDATED_KEY;
}

/** True when a rule names one of the words rather than a property. */
export function isBuiltIn(propertyId: string): boolean {
  return BUILT_IN.some((p) => p.id === propertyId);
}

/**
 * The properties a filter may ask about: the project's, and the words that
 * are not properties. The panel and the chips read this; nothing else does,
 * because nothing else may put "Blocked" where a property belongs.
 */
export function filterProperties(properties: PropertyDTO[]): PropertyDTO[] {
  /* A type that asks nothing is not offered, so a pick never opens an empty question. */
  return [...properties.filter((p) => OPS_FOR_TYPE[p.type].length > 0), ...BUILT_IN];
}

/** The properties by id, with the built-in words among them. */
function byIdWithBuiltIn(properties: PropertyDTO[]): Map<string, PropertyDTO> {
  const byId = new Map(properties.map((p) => [p.id, p]));
  for (const word of BUILT_IN) byId.set(word.id, word);
  return byId;
}

/* ------------------------------------------------------------------ */
/* What each type may ask                                              */
/* ------------------------------------------------------------------ */

/**
 * The operators a property type offers, in the order the menu shows them. The
 * first one is what a new rule starts as, so it is the question people ask most.
 */
export const OPS_FOR_TYPE: Record<PropertyType, FilterOp[]> = {
  select: ["is", "is_not"],
  multi_select: ["is", "is_not"],
  person: ["is", "is_not"],
  checkbox: ["is"],
  text: ["contains", "not_contains", "empty", "not_empty"],
  number: ["eq", "gt", "lt", "empty", "not_empty"],
  date: ["on", "before", "after", "within", "empty", "not_empty"],
  link: ["contains", "not_contains", "empty", "not_empty"],
  /* "Nothing yet" is "is empty" here: a picker of tasks has no row for it. */
  relation: ["is", "is_not", "empty", "not_empty"],
  iteration: ["is", "is_not"],
};

/**
 * The operators one property offers. A stamp is never empty, so it asks
 * neither "is empty" nor "is not empty": one would hide every task and the
 * other none.
 */
export function opsFor(property: PropertyDTO): FilterOp[] {
  const ops = OPS_FOR_TYPE[property.type];
  return isStamp(property.id) ? ops.filter((op) => !isBareOp(op)) : ops;
}

/**
 * The windows one property offers. A stamp is never in the future, so only
 * the windows that look back are a question about it.
 */
export function windowsFor(property: PropertyDTO): readonly DateWindow[] {
  return isStamp(property.id) ? PAST_WINDOWS : DATE_WINDOWS;
}

const PAST_WINDOWS: readonly DateWindow[] = ["today", "this_week", "last_7", "last_30"];

/** True when the operator takes a set of values rather than one piece of text. */
export function isSetOp(op: FilterOp): boolean {
  return op === "is" || op === "is_not";
}

/** True when the operator takes nothing at all. */
export function isBareOp(op: FilterOp): boolean {
  return op === "empty" || op === "not_empty";
}

/**
 * True when the operator takes the name of a window of days rather than a day.
 *
 * It reads `text` like the other date operators, which is why `hasAnswer`
 * needs no case for it: a wordless "is within" is a question with no answer,
 * and nothing is written until somebody picks a window.
 */
export function isWindowOp(op: FilterOp): boolean {
  return op === "within";
}

/**
 * True when a rule has an answer and not only a question.
 *
 * Picking a property says what is being asked about; it never says what the
 * answer is, because the board cannot know. Until somebody says, there is no
 * rule: nothing is written, nothing is broadcast, and no chip is drawn. This is
 * the one place that decides it, so the panel and the reader always agree.
 *
 * "Is empty" is its own answer, which is why a bare operator counts.
 */
export function hasAnswer(rule: FilterRule): boolean {
  if (isBareOp(rule.op)) return true;
  if (isSetOp(rule.op)) return (rule.values ?? []).length > 0;
  return (rule.text ?? "").trim() !== "";
}

export const OP_LABEL: Record<FilterOp, string> = {
  is: "is",
  is_not: "is not",
  contains: "contains",
  not_contains: "does not contain",
  eq: "is",
  gt: "is over",
  lt: "is under",
  on: "is on",
  before: "is before",
  after: "is after",
  within: "is within",
  empty: "is empty",
  not_empty: "is not empty",
};

/* ------------------------------------------------------------------ */
/* Reading a value                                                     */
/* ------------------------------------------------------------------ */

/**
 * The value of a task, as the set of keys a rule can match. A select gives one
 * key, a multi-select gives one per option, a checkbox gives "true" or "false",
 * and anything with nothing in it gives NO_VALUE_KEY. This is what lets one
 * operator serve four types. A list draws its chip from the same reading.
 */
export function keysOf(value: TaskValue, type: PropertyType): string[] {
  if (type === "checkbox") return [value === true ? "true" : "false"];
  if (Array.isArray(value)) return value.length ? value.map(String) : [NO_VALUE_KEY];
  if (value === null || value === undefined || value === "") return [NO_VALUE_KEY];
  return [String(value)];
}

/** True when the task holds nothing for this property. */
function isEmpty(value: TaskValue, type: PropertyType): boolean {
  // A checkbox is never empty. Off is a value, and a rule that called it empty
  // would hide every task nobody had ticked.
  if (type === "checkbox") return false;
  if (Array.isArray(value)) return value.length === 0;
  return value === null || value === undefined || value === "";
}

/* ------------------------------------------------------------------ */
/* Matching                                                            */
/* ------------------------------------------------------------------ */

/**
 * True when one task passes one rule. An unreadable rule passes everything.
 *
 * `today` is the day the board was read on, in the project's zone. It is
 * handed in and never looked up, the way `lifeOf` is handed the clock — but
 * with no default, because a default would be a clock and this function runs
 * once on the server and again in the browser. Two clocks are two answers,
 * and the second one throws the first render away.
 *
 * `viewer` is the id of whoever reads the board, and it is what ME_KEY means.
 * It has no default for the same reason: a view is shared, so a caller that
 * forgot it would read "Me" as nobody on every screen.
 *
 * `waiting` is `waitingTasks()` of the open runs, and it has no default
 * either: a caller that forgot it would find no agent waiting anywhere.
 *
 * `timeZone` is the project's, and only a rule about a stamp reads it. No
 * default: a caller that forgot it would move every task changed late in the
 * evening to the wrong day.
 */
export function matches(
  task: TaskDTO,
  rule: FilterRule,
  property: PropertyDTO,
  today: string,
  viewer: string | null,
  waiting: ReadonlySet<string>,
  timeZone: string,
): boolean {
  /* The built-in words read off the links, the runs and the task row rather
     than off the values, and nothing else about them differs: each is a
     checkbox or a date from here down. A stamp becomes the day it was in the
     project's zone, and the zone is named, so the server and the browser read
     the same day. */
  const value =
    rule.propertyId === BLOCKED_KEY
      ? (task.blockedBy?.length ?? 0) > 0
      : rule.propertyId === AGENT_WAITING_KEY
        ? waiting.has(task.id)
        : rule.propertyId === CREATED_KEY
          ? todayIn(timeZone, new Date(task.createdAt))
          : rule.propertyId === UPDATED_KEY
            ? todayIn(timeZone, new Date(task.updatedAt))
            : rule.propertyId === PARENT_KEY
              ? (task.parentId ?? null)
              : (task.values[rule.propertyId] ?? null);
  const type = property.type;

  switch (rule.op) {
    case "empty":
      return isEmpty(value, type);
    case "not_empty":
      return !isEmpty(value, type);

    case "is":
    case "is_not": {
      /* Me is read here and only here. Without a viewer the word stays as it
         is, and no task holds it, so it matches nobody. */
      const wanted = (rule.values ?? []).flatMap((key) =>
        key === ME_KEY && viewer
          ? [viewer]
          : /* With no option current, the word stays as it is, and no task
               holds it, so it matches nothing. */
            key === CURRENT_KEY && isSelect(property.type)
            ? [key, ...currentOptions(property, today)]
            : [key],
      );
      // A set with nothing chosen asks nothing, so it hides nothing.
      if (wanted.length === 0) return true;
      const held = keysOf(value, type);
      const hit = held.some((key) => wanted.includes(key));
      return rule.op === "is" ? hit : !hit;
    }

    case "contains":
    case "not_contains": {
      const needle = (rule.text ?? "").trim().toLowerCase();
      if (!needle) return true;
      /* A link value is a list, and a match in any one of its links is a
         match. "Does not contain" then means no link holds it. */
      const hay = type === "link" ? linksOf(value) : typeof value === "string" ? [value] : [];
      const hit = hay.some((text) => text.toLowerCase().includes(needle));
      return rule.op === "contains" ? hit : !hit;
    }

    case "eq":
    case "gt":
    case "lt": {
      const against = Number(rule.text);
      if (rule.text === undefined || rule.text === "" || !Number.isFinite(against)) return true;
      if (typeof value !== "number") return false;
      if (rule.op === "eq") return value === against;
      return rule.op === "gt" ? value > against : value < against;
    }

    case "on":
    case "before":
    case "after": {
      const against = rule.text ?? "";
      if (!against) return true;
      if (typeof value !== "string" || !value) return false;
      // Both are YYYY-MM-DD, so text order is date order. No Date, no timezone,
      // and the same answer on the server and in the browser.
      if (rule.op === "on") return value === against;
      return rule.op === "before" ? value < against : value > against;
    }

    case "within": {
      const word = rule.text ?? "";
      // A word from a newer version, or from a hand-written rule. It asks
      // nothing this board can answer, so it hides nothing.
      if (!isDateWindow(word)) return true;
      const days = windowDays(word, today);
      if (!days) return true;
      if (typeof value !== "string" || !value) return false;
      // Both ends are YYYY-MM-DD, so text order is date order: no Date, no
      // zone, and the same answer on the server and in the browser.
      if (days.from !== null && value < days.from) return false;
      if (days.to !== null && value > days.to) return false;
      return true;
    }

    default:
      return true;
  }
}

/* ------------------------------------------------------------------ */
/* Reading what was saved                                              */
/* ------------------------------------------------------------------ */

function isOp(value: unknown): value is FilterOp {
  return typeof value === "string" && (FILTER_OPS as readonly string[]).includes(value);
}

/**
 * The rules of a saved view, with every rule that can no longer be read thrown
 * away. Nothing cleans a filter up when its property or its option is deleted,
 * so a view can hold a rule that points at nothing. A rule nobody can see must
 * never keep hiding cards, which is why this runs before the board draws the
 * chips and again before it hides anything: the two always agree.
 */
export function readFilters(raw: unknown, properties: PropertyDTO[]): ViewFilters {
  const list = (raw as { rules?: unknown })?.rules;
  if (!Array.isArray(list)) return EMPTY_FILTERS;

  const byId = byIdWithBuiltIn(properties);
  const rules: FilterRule[] = [];

  for (const entry of list) {
    // Past the cap a rule is dropped as a dead one is: the write refused it.
    if (rules.length >= RULES_MAX) break;
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Partial<FilterRule>;
    const property = typeof raw.propertyId === "string" ? byId.get(raw.propertyId) : undefined;
    if (!property || !isOp(raw.op)) continue;
    if (!opsFor(property).includes(raw.op)) continue;

    let built: FilterRule;
    if (isBareOp(raw.op)) {
      built = { propertyId: property.id, op: raw.op };
    } else if (isWindowOp(raw.op)) {
      /* A window is one word from a closed list. A word that is not on it is
         a rule nobody can read, and it goes the way a dead option does —
         here, on every read, rather than in a cleanup pass that would have to
         run wherever a version changes. */
      const word = typeof raw.text === "string" ? raw.text : "";
      if (!isDateWindow(word) || !windowsFor(property).includes(word)) continue;
      built = { propertyId: property.id, op: raw.op, text: word };
    } else if (isSetOp(raw.op)) {
      const live = liveKeys(property);
      const values = (Array.isArray(raw.values) ? raw.values : [])
        .filter((v): v is string => typeof v === "string")
        .filter((v) => (live === null ? openKey(property, v) : live.has(v)));
      built = {
        propertyId: property.id,
        op: raw.op,
        values: Array.from(new Set(values)).slice(0, VALUES_MAX),
      };
    } else {
      built = {
        propertyId: property.id,
        op: raw.op,
        text: typeof raw.text === "string" ? cutText(raw.text, 200) : "",
      };
    }

    // A rule with no answer left — every option it named was deleted, or the
    // box was emptied — is a question about nothing. It goes.
    if (hasAnswer(built)) rules.push(built);
  }

  return { rules };
}

/** The most rules one set keeps. A view rides in every board read. */
export const RULES_MAX = 50;
/** The most values one rule keeps. */
export const VALUES_MAX = 200;

/**
 * The sentence that refuses a filter over the caps, or null. The write routes
 * ask it before `readFilters`, which would drop the excess without a word.
 */
export function filtersTooBig(raw: unknown): string | null {
  const list = (raw as { rules?: unknown } | null | undefined)?.rules;
  if (!Array.isArray(list)) return null;
  if (list.length > RULES_MAX) return `A filter holds at most ${RULES_MAX} rules.`;
  for (const entry of list) {
    const values = (entry as { values?: unknown } | null)?.values;
    if (Array.isArray(values) && values.length > VALUES_MAX)
      return `A filter rule holds at most ${VALUES_MAX} values.`;
  }
  return null;
}

export const FILTERS_SHAPE = 'Send filters as { "rules": [ … ] }. An empty list clears them.';

/**
 * The sentence that refuses a filter a write route was sent, or null. Only the
 * outer shape is asked: `readFilters` reads any other shape as no rules, so a
 * bare list or a null would wipe a view's rules for everybody. A rule inside
 * the list that cannot be read is still dropped, as on every read.
 */
export function filtersSaid(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return FILTERS_SHAPE;
  if (!Array.isArray((raw as { rules?: unknown }).rules)) return FILTERS_SHAPE;
  return filtersTooBig(raw);
}

/* Where there is no list to check against, a key is still an id or a word
   the type allows, so a rule cannot carry any string somebody sent. */
function openKey(property: PropertyDTO, key: string): boolean {
  if (key === NO_VALUE_KEY) return true;
  if (key === ME_KEY) return property.type === "person";
  return isId(key);
}

/**
 * The keys a set rule may hold for this property, or null when the property
 * has no list to check against — a person rule names members, and a member who
 * left is still a fair question to ask about the tasks they left behind. ME_KEY
 * passes the same way, and only a person rule can hold it: every other type
 * has a list, and the word is not on it.
 */
function liveKeys(property: PropertyDTO): Set<string> | null {
  if (hasOptions(property.type)) {
    /* "Current" is kept even when no option is dated any more: it is a word
       and cannot be deleted, and its chip still says what it hides. */
    const words = isSelect(property.type) ? [NO_VALUE_KEY, CURRENT_KEY] : [NO_VALUE_KEY];
    return new Set([...property.options.map((o) => o.id), ...words]);
  }
  if (property.type === "checkbox") return new Set(["true", "false"]);
  /* A Tasks rule names task ids, and the server reads a rule with the
     properties only. A task deleted since keeps its place, as a member who
     left does: the chip says so, and the rest of the rule goes on working. */
  return null;
}

/**
 * The view's rules and one person's, as the one set that decides their screen.
 *
 * A filter narrows and never widens, so the two sets join by being put end to
 * end: every rule of both has to pass, exactly as two rules of a view do. The
 * view's come first because they are the ones everybody is looking at, and
 * because the strip draws them in this order.
 *
 * Everything that hides, counts or seeds reads this one answer, so a person's
 * screen can never disagree with itself. What a person may *remove* is the
 * only place the two are told apart, and that is the strip's business.
 */
export function mergeFilters(viewFilters: ViewFilters, lens: ViewFilters): ViewFilters {
  if (lens.rules.length === 0) return viewFilters;
  if (viewFilters.rules.length === 0) return lens;
  return { rules: [...viewFilters.rules, ...lens.rules] };
}

/** True when this set already asks something about this property. */
export function asksAbout(filters: ViewFilters, propertyId: string): boolean {
  return filters.rules.some((rule) => rule.propertyId === propertyId);
}

/**
 * True when a write makes a board grouped by a property the view was not
 * grouped by before. A list or a roadmap that becomes a board again keeps the
 * property it had, so it is not a new grouping: a rule somebody took off
 * there must not come back.
 */
export function groupsAnew(
  before: { kind: string; groupById: string | null },
  after: { kind: string; groupById: string | null },
): boolean {
  return after.kind === "board" && after.groupById !== null && before.groupById !== after.groupById;
}

/**
 * The view's rules once it is grouped by `property`. A board grouped by an
 * iteration starts on the sprint that is on now, because that is the one a
 * person means nine times out of ten. It is an ordinary rule, so its chip
 * comes off as any rule does. A view that already asks about the property
 * keeps what it asks: somebody chose that. So does a view whose writer's own
 * lens asks about it, because a second rule there is the clash `clashOf`
 * refuses at every other door. And so does a property with no open option on
 * `today`: the rule would take every column away, and a shipped sprint has no
 * column to leave.
 */
export function startsOnCurrent(
  filters: ViewFilters,
  property: PropertyDTO,
  today: string,
  lens: ViewFilters = EMPTY_FILTERS,
): ViewFilters {
  if (property.type !== "iteration") return filters;
  if (asksAbout(filters, property.id) || asksAbout(lens, property.id)) return filters;
  const now = new Set(currentOptions(property, today));
  if (!property.options.some((o) => now.has(o.id) && o.shippedAt === null)) return filters;
  return {
    rules: [...filters.rules, { propertyId: property.id, op: "is", values: [CURRENT_KEY] }],
  };
}

/**
 * The property a person's rules and the view's rules both name, or null.
 *
 * One property, one rule, whoever asked. A lens may only narrow, so a second
 * rule about a property the view already speaks about is a trap: "Priority is
 * High" on the view and "Priority is Low" of mine empties the board with two
 * chips and nothing that says why, and **Save for everyone** would hand that to
 * the team. It counts the property and not the operator, because nobody
 * reading two chips can tell a pair that narrows from a pair that can never
 * both pass.
 *
 * This is the one place that decides it, so the panel that refuses the pick
 * and the route that refuses the promote always agree, exactly as `hasAnswer`
 * serves the panel and the reader. `mergeFilters` stays a plain joining: the
 * guard belongs at the two doors a rule comes in by.
 *
 * It answers null for a rule whose property is not in `properties`, and that
 * is safe rather than lax: every caller reads both sets with `readFilters`
 * first, which throws a rule about a deleted property away before this sees
 * it. So the pair can never be "a clash nobody can name", and the alternative
 * — refusing on a property there is no name for — would give `clashSaid`
 * nothing to say and stop a person writing rules that hide nothing. The
 * browser asks with the properties it holds, which may be a moment behind; the
 * two routes ask with the ones they just read, and they are the answer.
 */
export function clashOf(
  viewFilters: ViewFilters,
  lens: ViewFilters,
  properties: PropertyDTO[],
): PropertyDTO | null {
  const rule = lens.rules.find((r) => asksAbout(viewFilters, r.propertyId));
  if (!rule) return null;
  /* The built-in word counts as a property here: two rules about it fight
     each other exactly as two about Priority would, and it has a name to put
     in the sentence. */
  return byIdWithBuiltIn(properties).get(rule.propertyId) ?? null;
}

/** The one sentence both doors say, so a person hears the same thing twice. */
export function clashSaid(property: PropertyDTO): string {
  return `The view already filters ${property.name}. Remove it for everyone first.`;
}

/* ------------------------------------------------------------------ */
/* Using them                                                          */
/* ------------------------------------------------------------------ */

const NO_RUNS: ReadonlySet<string> = new Set();

/** The tasks a view shows. Every rule has to pass. */
export function applyFilters(
  tasks: TaskDTO[],
  filters: ViewFilters,
  properties: PropertyDTO[],
  today: string,
  viewer: string | null,
  waiting: ReadonlySet<string>,
  timeZone: string,
): TaskDTO[] {
  if (filters.rules.length === 0) return tasks;
  const byId = byIdWithBuiltIn(properties);
  return tasks.filter((task) =>
    filters.rules.every((rule) => {
      const property = byId.get(rule.propertyId);
      return property ? matches(task, rule, property, today, viewer, waiting, timeZone) : true;
    }),
  );
}

/**
 * The columns a filtered board keeps.
 *
 * A rule that names the grouping property also speaks about the columns: with
 * "Status is Todo" on a board grouped by Status, every other column is empty,
 * and an empty column you may still drop a card into is a trap — the card would
 * vanish the moment it landed. So the columns the rules exclude go too, and the
 * only columns left are ones a card can actually live in.
 *
 * Nothing is lost with them. A task in one of these columns holds the value the
 * column stands for, so it failed the same rule and is not on the board either.
 */
export function allowedColumns<T extends { value: TaskValue }>(
  columns: T[],
  filters: ViewFilters,
  groupProperty: PropertyDTO | null,
  today: string,
  viewer: string | null,
): T[] {
  if (!groupProperty) return columns;
  const rules = filters.rules.filter((r) => r.propertyId === groupProperty.id);
  if (rules.length === 0) return columns;

  /* A shipped sprint has no column, so its cards live in the empty one. That
     column then holds those values too, or "Sprint is Sprint 14" would take
     away the one column its cards are in. */
  const shipped = splitShipped(groupProperty).shipped.map((o) => o.id);
  return columns.filter((column) => {
    const held = column.value === null ? [null, ...shipped] : [column.value];
    return held.some((value) => survives(value, rules, groupProperty, today, viewer));
  });
}

/**
 * Whether a card written into this column survives the filter: the one rule
 * the board's drop and its composer both ask.
 *
 * `allowedColumns()` keeps the empty column of a shipped sprint for the cards
 * already in it, but a card dropped or added there is written no value at all.
 * Under "Sprint is Sprint 14" that card would vanish where it landed. So the
 * column stays to be read, and takes no drop from another column and no new
 * task.
 */
export function takesCards(
  column: { value: TaskValue },
  filters: ViewFilters,
  groupProperty: PropertyDTO | null,
  today: string,
  viewer: string | null,
): boolean {
  if (!groupProperty) return true;
  const rules = filters.rules.filter((r) => r.propertyId === groupProperty.id);
  return survives(column.value, rules, groupProperty, today, viewer);
}

function survives(
  value: TaskValue,
  rules: FilterRule[],
  property: PropertyDTO,
  today: string,
  viewer: string | null,
): boolean {
  const stand = { values: { [property.id]: value } } as TaskDTO;
  /* The rules here name a property, never a word, so no run and no zone is
     asked. */
  return rules.every((rule) => matches(stand, rule, property, today, viewer, NO_RUNS, "UTC"));
}

/* ------------------------------------------------------------------ */
/* A new task on a filtered board                                      */
/* ------------------------------------------------------------------ */

/**
 * The values a task needs to carry to survive the filters it is born into.
 *
 * Without this, adding a task to a filtered board is a trap: the card is
 * written, the board hides it on the same breath, and nothing on screen says
 * why. So the board fills in what the filter asks for.
 *
 * Only a rule it can answer without guessing: one that says a value *is*
 * something, and names exactly one. "Priority is High or Urgent" has no single
 * answer, "Priority is not Low" has too many, and the grouping property is the
 * column's to decide. Anything it cannot answer is left alone.
 *
 * "Assignee is Me" has one answer, and it is `viewer`: the task goes to
 * whoever added it. With no viewer it has none, and it is left alone.
 *
 * "Sprint is current" has one answer when one option holds `today`, and the
 * task goes into it. With none, or with two that overlap, it is left alone.
 */
export function seedValues(
  filters: ViewFilters,
  properties: PropertyDTO[],
  groupPropertyId: string | null,
  viewer: string | null,
  today: string,
  members: readonly Pick<MemberDTO, "id">[] = [],
  tasks: readonly TaskName[] = [],
): Record<string, TaskValue> {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const seed: Record<string, TaskValue> = {};

  for (const rule of filters.rules) {
    /* "is" and nothing else, so a relative date rule is skipped here as well:
       which day inside "this week" the task means is a guess, and this
       function never guesses. A task added under one is written with no date
       and hidden, which is the cost "Priority is High or Urgent" already
       carries. */
    if (rule.op !== "is" || rule.propertyId === groupPropertyId) continue;
    /* "Parent is X" makes the new task a part of X. Only a parent the parent
       route would take: one that is on the board, live, and not a part
       itself, which is the one refusal a task with no parts can meet. The
       server asks `parentRefusal` again and writes no parent when it says no. */
    if (rule.propertyId === PARENT_KEY) {
      const keys = rule.values ?? [];
      const parent = keys.length === 1 ? tasks.find((t) => t.id === keys[0]) : undefined;
      if (parent && !parent.archivedAt && !parent.parentId) seed[PARENT_KEY] = parent.id;
      continue;
    }
    /* Nothing writes a link or a run from the composer, and a value for a
       word that is not a property would be written to a property that is not
       there. */
    if (isBuiltIn(rule.propertyId)) continue;
    const keys = rule.values ?? [];
    if (keys.length !== 1 || keys[0] === NO_VALUE_KEY) continue;
    const property = byId.get(rule.propertyId);
    if (!property) continue;
    if (keys[0] === ME_KEY) {
      if (property.type === "person" && viewer) seed[property.id] = viewer;
      continue;
    }
    if (keys[0] === CURRENT_KEY) {
      const now = currentOption(property, today);
      if (now) seed[property.id] = now;
      continue;
    }

    switch (property.type) {
      case "multi_select":
        seed[property.id] = [keys[0]];
        break;
      case "relation":
        /* A deleted task is never written: the server would refuse it, and
           the composer would fail on a word it wrote, as for a former member. */
        if (taskOf(keys[0], tasks)) seed[property.id] = [keys[0]];
        break;
      case "checkbox":
        seed[property.id] = keys[0] === "true";
        break;
      case "person":
        /* A new task goes only to a member: not to somebody who left, and
           not to a user a copied view still names. The server would refuse
           the value, and the composer would fail on a word it wrote. */
        if (members.some((m) => m.id === keys[0])) seed[property.id] = keys[0];
        break;
      case "iteration":
      case "select":
        seed[property.id] = keys[0];
        break;
      default:
        break;
    }
  }

  return seed;
}

/**
 * What the composer says it is about to do, or "" when it does nothing: what
 * the filter sets, then what the type starts with. The composer sends only the
 * first; the server writes the defaults, and this only says so.
 */
export function seedNote(
  seed: Record<string, TaskValue>,
  properties: PropertyDTO[],
  members: MemberDTO[],
  starts: Record<string, TaskValue> = {},
  tasks: readonly TaskName[] = [],
): string {
  const byId = byIdWithBuiltIn(properties);
  const said: string[] = [];

  for (const [propertyId, value] of Object.entries(seed)) {
    const property = byId.get(propertyId);
    if (!property) continue;
    /* A checkbox's word already names it: "Flaky", "Not flaky". */
    if (typeof value === "boolean") {
      said.push(keyName(String(value), property, members));
      continue;
    }
    const key = Array.isArray(value) ? value[0] : String(value);
    said.push(`${property.name} ${keyName(key, property, members, [], tasks)}`);
  }

  const sets = said.length ? `sets ${said.join(", ")}` : "";
  const starting = startsSaid(starts, byId, members);
  return [sets, starting && `starts with ${starting}`].filter(Boolean).join("; ");
}

/** The defaults in words: "Severity Minor, Labels ui and api, Flaky". */
function startsSaid(
  starts: Record<string, TaskValue>,
  byId: Map<string, PropertyDTO>,
  members: MemberDTO[],
): string {
  const said: string[] = [];
  for (const [propertyId, value] of Object.entries(starts)) {
    const property = byId.get(propertyId);
    if (!property) continue;
    if (typeof value === "boolean") said.push(keyName(String(value), property, members));
    else if (Array.isArray(value)) {
      const names = value.map((id) => keyName(id, property, members));
      said.push(`${property.name} ${names.join(" and ")}`);
    } else if (typeof value === "string" && hasOptions(property.type)) {
      said.push(`${property.name} ${keyName(value, property, members)}`);
    } else if (value !== null) said.push(`${property.name} ${value}`);
  }
  return said.join(", ");
}

/** What a Tasks rule needs to name a task: every task, live and archived. */
export type TaskName = Pick<TaskDTO, "id" | "key" | "title"> & {
  /* A seeded parent must be live and not a part itself, so the seed reads
     both when they are there. An archived task carries no parent. */
  archivedAt?: string | null;
  parentId?: string | null;
};

/**
 * The tasks a set of rules points at, by id, each once. A page that holds no
 * board asks the server for the names of these and of no other task.
 */
export function tasksInRules(rules: readonly FilterRule[], properties: PropertyDTO[]): string[] {
  const relations = new Set(
    filterProperties(properties)
      .filter((p) => p.type === "relation")
      .map((p) => p.id),
  );
  const ids = rules
    .filter((r) => relations.has(r.propertyId))
    .flatMap((r) => r.values ?? [])
    .filter((key) => key !== NO_VALUE_KEY);
  return [...new Set(ids)];
}

/* ------------------------------------------------------------------ */
/* Saying what a rule asks                                             */
/* ------------------------------------------------------------------ */

/**
 * The name of one key of a set rule, for the chip and for the menu.
 *
 * These are the words `buildColumns` already prints on a column header —
 * "Unassigned", "No due", "Not done" — and not "Empty", "On" and "Off". A
 * person who has read the board has then already read the filter.
 *
 * A key that names nothing left reads as "?" rather than disappearing, because
 * a chip that silently dropped a word would misdescribe what is being hidden.
 */
export function keyName(
  key: string,
  property: PropertyDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
  tasks: readonly TaskName[] = [],
): string {
  if (key === NO_VALUE_KEY) {
    return property.type === "person" ? "Unassigned" : `No ${property.name.toLowerCase()}`;
  }
  if (key === ME_KEY) return "Me";
  if (key === CURRENT_KEY) return "current";
  if (property.type === "checkbox") {
    if (key === "true") return property.name;
    /* "Not agent waiting" reads as broken English; the word names a thing. */
    if (property.id === AGENT_WAITING_KEY) return "No agent waiting";
    return `Not ${property.name.toLowerCase()}`;
  }
  if (property.type === "person") {
    const person = personOf(key, members, former);
    return person ? personName(person) : "?";
  }
  /* A task is named by its key, live or archived. One deleted since the rule
     was written still counts in the rule, so the chip says what it is. */
  if (property.type === "relation") return taskOf(key, tasks)?.key ?? "a deleted task";
  return property.options.find((o) => o.id === key)?.name ?? "?";
}

/**
 * What a chip says about a window: "Due this week".
 *
 * "Overdue" is left to speak for itself, exactly as "Unassigned" is: a chip
 * that put the property first would read "Due is overdue", which says the
 * same thing twice and says it badly.
 */
function windowSaid(property: PropertyDTO, word: string): string {
  if (!isDateWindow(word)) return property.name;
  if (word === "overdue") return DATE_WINDOW_NAME.overdue;
  return `${property.name} ${DATE_WINDOW_SAID[word as Exclude<DateWindow, "overdue">]}`;
}

/** The colour of one key, for the dot on the chip. */
export function keyColor(
  key: string,
  property: PropertyDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
): string {
  /* A task has no colour of its own. */
  if (property.type === "relation" && key !== NO_VALUE_KEY) return "#6b7280";
  if (key === NO_VALUE_KEY) return "#3f4650";
  /* Me is a different person on every screen, so it wears no one's colour. */
  if (key === ME_KEY) return "#6b7280";
  /* Current is a different option every sprint, so it wears none's colour. */
  if (key === CURRENT_KEY) return "#6b7280";
  if (property.type === "checkbox") return key === "true" ? "#4f8a5b" : "#6b7280";
  if (property.type === "person") return personOf(key, members, former)?.color ?? "#3f4650";
  return property.options.find((o) => o.id === key)?.color ?? "#3f4650";
}

/**
 * True when the name of this key already carries the property, so a chip that
 * said the property first would say it twice: "Unassigned", not "Assignee is
 * Unassigned"; "Not done", not "Done is Not done".
 */
function keySpeaksForItself(key: string, property: PropertyDTO): boolean {
  return key === NO_VALUE_KEY || property.type === "checkbox";
}

/** What one rule asks, in one short line. The chip and the title both use it. */
export function describeRule(
  rule: FilterRule,
  property: PropertyDTO,
  members: MemberDTO[],
  former: FormerDTO[] = [],
  tasks: readonly TaskName[] = [],
): string {
  if (isBareOp(rule.op)) return `${property.name} ${OP_LABEL[rule.op]}`;
  if (isWindowOp(rule.op)) return windowSaid(property, rule.text ?? "");
  if (isSetOp(rule.op)) {
    const keys = rule.values ?? [];
    if (rule.op === "is" && keys.length === 1 && keySpeaksForItself(keys[0], property)) {
      return keyName(keys[0], property, members, former, tasks);
    }
    const names = keys.map((key) => keyName(key, property, members, former, tasks));
    const said =
      names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
    return `${property.name} ${OP_LABEL[rule.op]} ${said}`;
  }
  return `${property.name} ${OP_LABEL[rule.op]} ${rule.text ?? ""}`.trim();
}
