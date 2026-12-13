"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  asksAbout,
  clashSaid,
  describeRule,
  filterProperties,
  hasAnswer,
  isBareOp,
  isBuiltIn,
  isSetOp,
  isWindowOp,
  keyColor,
  keyName,
  ME_KEY,
  CURRENT_KEY,
  offersCurrent,
  opsFor,
  OP_LABEL,
  windowsFor,
} from "@/lib/filters";
import { DATE_WINDOW_NAME } from "@/lib/day";
import { taskOf } from "@/lib/related";
import { SEARCH_LIMIT, searchTasks, type Searchable } from "@/lib/search";
import { pickableOptions, splitShipped } from "@/lib/option-dates";
import { canSort, pressSort, sortLabel, sortWay } from "@/lib/sort";
import { listColumns } from "@/lib/list-view";
import type { CardItem } from "@/lib/card-view";
import type { LeaveSend } from "@/lib/leave";
import {
  NO_VALUE_KEY,
  type FilterOp,
  type FilterRule,
  type FormerDTO,
  type MemberDTO,
  type PropertyDTO,
  type PropertyType,
  type ViewDTO,
  type ViewSort,
} from "@/lib/types";
import { useConfirm } from "@/components/ui/ConfirmRow";
import { useDismiss } from "@/components/ui/useDismiss";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { AskBox, BUILTIN_DOT, propertyColor, Rows, step, type Row } from "./Ask";
import { FilterIcon, SortIcon } from "./icons";
import { useBoard } from "./store";
import styles from "./board.module.css";
import { Label } from "@/components/ui/Form";

/* ------------------------------------------------------------------ */
/* The parts a rule is made of                                         */
/* ------------------------------------------------------------------ */

/**
 * Everything a rule about this property may name, in the order the board shows
 * it. "Nothing yet" is one of them rather than an operator of its own, because
 * "Todo, or nothing yet" is one question, and two rules cannot ask it: every
 * rule has to pass.
 */
function keysFor(
  property: PropertyDTO,
  members: MemberDTO[],
  former: FormerDTO[],
  chosen: string[],
): string[] {
  /* Me comes first: it is the one a shared "My tasks" view is made of, and it
     means whoever reads the view, not the person who picked it. Who left comes
     last, under a heading of its own, so their tasks can still be found. */
  if (property.type === "person") {
    return [ME_KEY, ...members.map((m) => m.id), NO_VALUE_KEY, ...former.map((f) => f.id)];
  }
  if (property.type === "checkbox") return ["true", "false"];
  /* A shipped sprint waits behind the fold unless the rule already names it. */
  const options = pickableOptions(property, chosen).map((o) => o.id);
  /* Current sits beside Nothing yet, so "current, or nothing yet" is one rule. */
  if (offersCurrent(property, chosen)) return [...options, CURRENT_KEY, NO_VALUE_KEY];
  return [...options, NO_VALUE_KEY];
}

/**
 * The row that opens the shipped sprints. It is not a value, so it carries no
 * tick. A report asks for an old sprint, so the list keeps them, but behind
 * one row, so fifty old ones do not stand before this week's.
 */
const SHIPPED_FOLD = "__shipped__";

/**
 * A new rule carries the question and no answer. It used to arrive with the
 * first option already chosen, which meant picking "Priority" hid most of the
 * board before anybody had said which priority they meant. The board cannot
 * know the answer, so it does not guess one.
 */
function emptyRule(property: PropertyDTO): FilterRule {
  const op = opsFor(property)[0];
  return isSetOp(op)
    ? { propertyId: property.id, op, values: [] }
    : { propertyId: property.id, op, text: "" };
}

/** The dot beside a window of days. A window is not a value of anything. */
const WINDOW_DOT = "#6b7280";

/** What the box asks for once a property has been picked. */
const ASK: Record<PropertyType, string> = {
  select: "Which value?",
  multi_select: "Which value?",
  person: "Who?",
  checkbox: "Which value?",
  text: "What words?",
  number: "What number?",
  date: "Which date?",
  link: "What part of a link?",
  relation: "Which task?",
  iteration: "Which value?",
};

/*
 * What a write of these rules would send.
 *
 * The box saves on blur, and a tab closed on it sends no blur, so the box
 * says here what the write it owes would have been; see `useSaveOnLeave`.
 * The team's rules are patched onto the view and mine are put on my lens,
 * which is the only difference between the two. A lens is put whole, so mine
 * carry my order, my widths and my board width with them, or a tab closed on the box would
 * take them away.
 */
function viewSend(viewId: string, rules: FilterRule[]): LeaveSend {
  return { method: "PATCH", url: `/api/views/${viewId}`, body: { filters: { rules } } };
}

export function lensSend(view: ViewDTO, rules: FilterRule[]): LeaveSend {
  return {
    method: "PUT",
    url: `/api/views/${view.id}/lens`,
    body: {
      filters: { rules },
      sort: view.lensSort,
      widths: view.lensWidths,
      board: { width: view.lensBoardWidth },
    },
  };
}

/* ------------------------------------------------------------------ */
/* Asking one property something                                       */
/* ------------------------------------------------------------------ */

/**
 * The second half of the panel, and the whole of a chip's own panel: an
 * operator, and the answer. It writes a rule only once the rule has an answer,
 * and takes the rule away again when the answer is taken back.
 */
function Ask({
  property,
  rule,
  members,
  former,
  tasks = [],
  onChange,
  owed,
  onBack,
  onClose,
}: {
  property: PropertyDTO;
  rule: FilterRule;
  members: MemberDTO[];
  former: FormerDTO[];
  /** Every task a Tasks rule may name, live and archived. */
  tasks?: readonly Searchable[];
  onChange: (rule: FilterRule) => void;
  /** The request this box would send for that rule, for a tab that is going. */
  owed: (rule: FilterRule) => LeaveSend | null;
  /** Absent in a chip's panel: there is nowhere to go back to. */
  onBack?: () => void;
  onClose: () => void;
}) {
  const ops = opsFor(property);
  const set = isSetOp(rule.op);
  const bare = isBareOp(rule.op);
  /* A window is one word from a closed list, so the box searches the list
     instead of holding the answer, exactly as it does for a set. */
  const win = isWindowOp(rule.op);
  const [query, setQuery] = useState(bare || set || win ? "" : (rule.text ?? ""));
  const [at, setAt] = useState(0);
  const [unfolded, setUnfolded] = useState(false);
  /* Whether somebody typed in the box since its last save. The box is filled
     in once and goes stale the moment another tab changes the rule, so a box
     nobody typed in has nothing to save and would put the old words back. */
  const [typed, setTyped] = useState(false);

  // A fresh [] on every render would rebuild the rows on every keystroke.
  const chosen = useMemo(() => rule.values ?? [], [rule.values]);
  const rows: Row[] = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    if (win) {
      return windowsFor(property)
        .map((word) => ({
          id: word,
          name: DATE_WINDOW_NAME[word],
          color: WINDOW_DOT,
          on: rule.text === word,
        }))
        .filter((row) => !wanted || row.name.toLowerCase().includes(wanted));
    }
    if (!set) return [];
    /* A Tasks rule picks from the search the field uses: what is picked
       first, ticked, then what the words find. A board has too many tasks
       to list them all. */
    if (property.type === "relation") {
      const picked = chosen.map((id): Row => {
        const task = taskOf(id, tasks);
        return {
          id,
          name: task ? `${task.key} ${task.title}` : keyName(id, property, members, former, tasks),
          color: keyColor(id, property, members, former),
          on: true,
        };
      });
      const found = searchTasks([...tasks], query, null, SEARCH_LIMIT, new Set(chosen)).map(
        (hit): Row => ({
          id: hit.task.id,
          name: `${hit.task.key} ${hit.task.title}`,
          color: keyColor(hit.task.id, property, members, former),
          on: false,
          ...(hit.task.archivedAt ? { note: "archived" } : {}),
        }),
      );
      return [...picked, ...found];
    }
    const toRow = (key: string): Row => ({
      id: key,
      /* The chip reads "Sprint is current"; a row of the menu opens a line. */
      name: key === CURRENT_KEY ? "Current" : keyName(key, property, members, former),
      color: keyColor(key, property, members, former),
      on: chosen.includes(key),
      ...(property.type === "person" && former.some((f) => f.id === key)
        ? { group: "Left the project" }
        : {}),
    });
    const matches = (row: Row) => !wanted || row.name.toLowerCase().includes(wanted);
    const open = keysFor(property, members, former, chosen).map(toRow).filter(matches);
    const shipped = splitShipped(property)
      .shipped.filter((o) => !chosen.includes(o.id))
      .map((o) => toRow(o.id));
    if (shipped.length === 0) return open;
    // A search reaches behind the fold: somebody typing "Sprint 14" means it.
    if (wanted) return [...open, ...shipped.filter(matches)];
    const fold: Row = {
      id: SHIPPED_FOLD,
      name: "Shipped",
      color: "#6b7280",
      note: `${shipped.length} ${unfolded ? "▾" : "▸"}`,
    };
    return [...open, fold, ...(unfolded ? shipped : [])];
  }, [chosen, former, members, property, query, rule.text, set, tasks, unfolded, win]);

  /* Changing the operator keeps the answer it can carry and drops what it
     cannot. It never invents one. */
  function setOp(op: FilterOp) {
    /* The box means one thing for a window and another for a day, so what was
       typed for one is not an answer — or even a search — for the other. */
    if (isWindowOp(op) !== win) setQuery("");
    if (isBareOp(op)) return onChange({ propertyId: property.id, op });
    if (isSetOp(op)) {
      return onChange({ propertyId: property.id, op, values: set ? chosen : [] });
    }
    /* A window is a word and a date is a day. Text moves only between
       operators that read it the same way. */
    const keeps = !set && isWindowOp(op) === win;
    onChange({ propertyId: property.id, op, text: keeps ? (rule.text ?? "") : "" });
  }

  /*
   * One window is the whole answer, so a pick replaces rather than adds. The
   * panel stays open, as the value list does, because changing your mind is
   * the next press and not a second trip.
   */
  function pickWindow(word: string) {
    onChange({ propertyId: property.id, op: rule.op, text: word });
    setQuery("");
  }

  function toggle(key: string) {
    if (key === SHIPPED_FOLD) return setUnfolded((u) => !u);
    onChange({
      ...rule,
      values: chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key],
    });
    // A tick leaves the list where it is, so the next one is where you left it.
    setQuery("");
  }

  /** The box is the answer for a text, number or date rule. */
  function commitText() {
    if (set || bare || win) return;
    setTyped(false);
    const text = query.trim();
    if ((rule.text ?? "") === text) return;
    onChange({ ...rule, text });
  }

  /*
   * A field saves on blur, and this one has three ways to lose the focus that
   * do not raise a blur: Escape, a click outside, and the ‹ that goes back.
   * All three unmount this, so what was typed is saved on the way out. Without
   * it, typing a word and clicking the board throws the word away — the one
   * thing the rest of this product never does.
   */
  const latest = useRef({ query, rule, set, bare, win, typed, onChange });
  useEffect(() => {
    latest.current = { query, rule, set, bare, win, typed, onChange };
  });
  useEffect(
    () => () => {
      const now = latest.current;
      if (now.set || now.bare || now.win || !now.typed) return;
      const text = now.query.trim();
      if ((now.rule.text ?? "") !== text) now.onChange({ ...now.rule, text });
    },
    [],
  );

  /* The fourth way to lose the focus is the tab itself, and that one unmounts
     nothing. The same words go out on the way off the page instead. */
  useSaveOnLeave(() => {
    if (set || bare || win || !typed) return null;
    const text = query.trim();
    if ((rule.text ?? "") === text) return null;
    return owed({ ...rule, text });
  });

  const listId = `filter-values-${property.id}`;

  return (
    <>
      <div className={styles.askHead}>
        {onBack ? (
          <button
            className={styles.askTag}
            title="Choose another property"
            aria-label={`Filtering by ${property.name}. Choose another property`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onBack}
          >
            <span aria-hidden>‹</span>
            {property.name}
          </button>
        ) : (
          <span className={`${styles.askTag} ${styles.askTagFlat}`}>{property.name}</span>
        )}
        <input
          className={styles.askBox}
          autoFocus
          role="combobox"
          aria-expanded={set || win}
          aria-controls={set || win ? listId : undefined}
          aria-activedescendant={(set || win) && rows.length ? `${listId}-${at}` : undefined}
          aria-label={
            win
              ? `Find a window of days for ${property.name}`
              : set
                ? `Find a value of ${property.name}`
                : `What ${property.name} ${OP_LABEL[rule.op]}`
          }
          /* A date box cannot hold a search word, and a window is searched
             for by name. */
          type={property.type === "date" && !set && !bare && !win ? "date" : "text"}
          inputMode={property.type === "number" && !set ? "decimal" : undefined}
          data-testid="filter-box"
          value={query}
          placeholder={bare ? "" : win ? "Which days?" : ASK[property.type]}
          readOnly={bare}
          onChange={(e) => {
            setQuery(e.target.value);
            setTyped(true);
            setAt(0);
          }}
          onBlur={commitText}
          onKeyDown={(e) => {
            /* Escape puts the panel away. There is no cancel anywhere in this
               product, so it saves what was typed on the way, like a blur. */
            if (e.key === "Escape") return;
            if (e.key === "Backspace" && query === "" && onBack) {
              e.preventDefault();
              return onBack();
            }
            if (!set && !win) {
              if (e.key === "Enter") {
                e.preventDefault();
                commitText();
                onClose();
              }
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              return setAt((n) => step(n, rows.length, 1));
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              return setAt((n) => step(n, rows.length, -1));
            }
            if (e.key === "Enter" && rows[at]) {
              e.preventDefault();
              if (win) return pickWindow(rows[at].id);
              toggle(rows[at].id);
            }
          }}
        />
      </div>

      {ops.length > 1 && (
        <div className={styles.chipRow}>
          {ops.map((op) => (
            <button
              key={op}
              className={`${styles.chip} ${rule.op === op ? styles.chipOn : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOp(op)}
            >
              {OP_LABEL[op]}
            </button>
          ))}
        </div>
      )}

      {/* The third row of the picker: the words a window is made of. It is
          the same listbox the set operators use, so the panel is one thing to
          learn however the question is shaped. */}
      {win && (
        <Rows
          rows={rows}
          at={at}
          listId={listId}
          empty="No window by that name."
          onPick={(row) => pickWindow(row.id)}
        />
      )}

      {set && (
        <Rows
          rows={rows}
          at={at}
          listId={listId}
          empty={
            property.type !== "relation"
              ? "Nothing by that name."
              : query.trim()
                ? "No task matches."
                : "Type a key or words of a title."
          }
          onPick={(row) => toggle(row.id)}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The trigger in the view strip                                       */
/* ------------------------------------------------------------------ */

/**
 * Adding a filter is two answers in one panel that does not move: which
 * property, then what about it. The rule reaches the view on the first answer
 * and not before, so nobody else on the board sees a half-made question.
 */
export function FilterButton({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  /* A rule somebody adds here is their own. The view's rules are the team's
     answer to what this board is about, and a member narrowing their screen
     must not re-answer it for everybody. The way onto the view is one press in
     the strip, and it is named. */
  const { data, view, filters, viewFilters, lens, setLens } = useBoard();

  const close = () => setOpen(false);
  const ref = useDismiss<HTMLDivElement>(close, open);

  // Every rule that hides a card on this screen, the view's and mine alike:
  // the pill says what the board is doing, not who asked for it.
  const count = filters.rules.length;

  return (
    <div className={styles.filterAnchor} ref={ref}>
      <button
        className={`${styles.pill} ${styles.tool} ${count ? styles.filterOn : ""}`}
        data-testid="filter-button"
        aria-expanded={open}
        title={count ? "Change what this view shows" : "Show only some of the tasks"}
        onClick={() => setOpen(!open)}
      >
        <span className={styles.toolMark}>
          <FilterIcon size={13} />
        </span>
        <span className={styles.toolWord}>Filter</span>
        {count ? ` ${count}` : ""}
      </button>

      {open && (
        <PickRule
          properties={data.properties}
          members={data.members}
          former={data.former}
          tasks={[...data.tasks, ...data.archived]}
          rules={lens.rules}
          shown={filters.rules}
          /*
           * The view already asks about this property, and a rule of mine may
           * only narrow. A second rule beside it would empty the board with two
           * chips that fight each other, so the panel says so and writes
           * nothing. The view's rule is not mine to change from here: the ✕ on
           * its own chip is the way out, and it asks for everybody before it
           * goes.
           */
          refuse={(property) => (asksAbout(viewFilters, property.id) ? clashSaid(property) : null)}
          onRules={(rules) => void setLens(rules)}
          owed={(rules) => (view ? lensSend(view, rules) : null)}
          onClose={close}
        />
      )}
    </div>
  );
}

/**
 * The panel that makes one rule: which property, then what about it. The rule
 * reaches `onRules` on the first answer and not before. It holds no store, so
 * the board's Filter and a list's **+ Rule** are the same panel.
 */
function PickRule({
  properties,
  members,
  former,
  tasks,
  rules,
  shown = rules,
  refuse,
  onRules,
  owed,
  onClose,
}: {
  properties: PropertyDTO[];
  members: MemberDTO[];
  former: FormerDTO[];
  /**
   * Every task a Tasks rule may name. Without them a Tasks property is not
   * offered, because its question could find nothing to answer with.
   */
  tasks?: readonly Searchable[];
  /** The set a rule made here lands in. */
  rules: FilterRule[];
  /** Every rule on the screen, for the note beside a property. */
  shown?: FilterRule[];
  /** The sentence that refuses a property, or null to take it. */
  refuse?: (property: PropertyDTO) => string | null;
  onRules: (rules: FilterRule[]) => void;
  owed: (rules: FilterRule[]) => LeaveSend | null;
  onClose: () => void;
}) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  /** Where in the set the rule went, or null while it has no answer yet. */
  const [slot, setSlot] = useState<number | null>(null);
  const [draft, setDraft] = useState<FilterRule | null>(null);
  /** The line that says why a property was not taken, or null. */
  const [refused, setRefused] = useState<string | null>(null);

  function reset() {
    setPickedId(null);
    setQuery("");
    setAt(0);
    setSlot(null);
    setDraft(null);
    setRefused(null);
  }

  // The property may have been deleted by somebody else while the panel is
  // open, in which case there is nothing left to ask about.
  /* The project's properties, and the words that are not properties. A link
     and a run are not fields, so "Blocked" and "Agent waiting" have no
     property to be — each is a fixed word, the way a card's key is a fixed
     row. */
  const askable = useMemo(
    () => filterProperties(properties).filter((p) => tasks || p.type !== "relation"),
    [properties, tasks],
  );
  const picked = pickedId ? (askable.find((p) => p.id === pickedId) ?? null) : null;
  const rule = picked ? ((slot !== null ? rules[slot] : null) ?? draft) : null;

  const summary = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of shown) {
      const property = askable.find((p) => p.id === r.propertyId);
      if (property) map.set(r.propertyId, describeRule(r, property, members, former, tasks));
    }
    return map;
  }, [askable, members, former, shown, tasks]);

  const rows: Row[] = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return askable
      .filter((p) => !wanted || p.name.toLowerCase().includes(wanted))
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: isBuiltIn(p.id) ? BUILTIN_DOT : propertyColor(p),
        note: summary.get(p.id),
      }));
  }, [askable, query, summary]);

  function pick(propertyId: string) {
    const property = askable.find((p) => p.id === propertyId);
    if (!property) return;
    const no = refuse?.(property) ?? null;
    if (no) {
      setRefused(no);
      return;
    }
    /*
     * A second "is" rule about one property could only narrow the first, so
     * picking it again opens the rule that is already there. A date is left
     * alone: "after March" and "before June" are two rules on purpose.
     */
    const found = rules.findIndex((r) => r.propertyId === property.id && isSetOp(r.op));
    setSlot(found >= 0 ? found : null);
    setDraft(found >= 0 ? rules[found] : emptyRule(property));
    setPickedId(property.id);
    setQuery("");
    setAt(0);
    setRefused(null);
  }

  /* What the set would hold with this rule answered, or with the answer taken
     back. The write and the leave both ask it, so they cannot disagree. */
  function rulesAfter(next: FilterRule): FilterRule[] {
    if (!hasAnswer(next)) {
      return slot === null ? rules : rules.filter((_, i) => i !== slot);
    }
    if (slot === null) return [...rules, next];
    return rules.map((r, i) => (i === slot ? next : r));
  }

  /* The one place a rule arrives, changes or goes. */
  function change(next: FilterRule) {
    setDraft(next);
    if (hasAnswer(next)) {
      if (slot === null) setSlot(rules.length);
      onRules(rulesAfter(next));
      return;
    }
    // The answer was taken back, so the rule goes with it.
    if (slot !== null) {
      onRules(rulesAfter(next));
      setSlot(null);
    }
  }

  return (
    <div className={`${styles.popover} ${styles.filterPop}`} data-testid="filter-menu">
      {picked && rule ? (
        <Ask
          key={picked.id}
          property={picked}
          rule={rule}
          members={members}
          former={former}
          tasks={tasks}
          onChange={change}
          owed={(next) => owed(rulesAfter(next))}
          onBack={reset}
          onClose={onClose}
        />
      ) : (
        <>
          <Label>Show only tasks where</Label>
          {/* The same box in the same place as step two, so picking a
              property reads as the box moving on rather than swapping. */}
          <AskBox
            query={query}
            onQuery={(value) => {
              setQuery(value);
              // Looking for another property is the answer to the line.
              setRefused(null);
            }}
            rows={rows}
            at={at}
            setAt={setAt}
            onPick={(row) => pick(row.id)}
            listId="filter-properties"
            label="Find a property to filter by"
            placeholder="Which property?"
            testId="filter-search"
          />
          {/* The list stays where it is, so the next property is one
              press away and nothing on the board has moved. */}
          {refused && (
            <span className={styles.filterNote} role="status" data-testid="filter-refused">
              {refused}
            </span>
          )}
          <Rows
            rows={rows}
            at={at}
            listId="filter-properties"
            empty="No property by that name."
            onPick={(row) => pick(row.id)}
          />
        </>
      )}
    </div>
  );
}

/**
 * A set of rules drawn as the board draws a lens: a chip for each, and
 * **+ Rule** to add one. It holds no store, so a list's source asks its
 * project with the very chips a board does.
 */
export function RuleChips({
  properties,
  members,
  former,
  rules,
  onRules,
  owed,
  bare = false,
}: {
  properties: PropertyDTO[];
  members: MemberDTO[];
  former: FormerDTO[];
  rules: FilterRule[];
  onRules: (rules: FilterRule[]) => void;
  owed: (rules: FilterRule[]) => LeaveSend | null;
  /** Inside a card off the board: no strip of its own around the chips. */
  bare?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const ref = useDismiss<HTMLDivElement>(close, open);
  const askable = filterProperties(properties);

  function edited(at: number, next: FilterRule | null): FilterRule[] {
    if (!next || !hasAnswer(next)) return rules.filter((_, i) => i !== at);
    return rules.map((r, i) => (i === at ? next : r));
  }

  return (
    <div
      className={`${styles.filterRow} ${bare ? styles.filterRowBare : ""}`}
      data-testid="rule-chips"
    >
      {rules.map((rule, i) => {
        const property = askable.find((p) => p.id === rule.propertyId);
        if (!property) return null;
        return (
          <Chip
            key={`${rule.propertyId}-${i}`}
            rule={rule}
            property={property}
            members={members}
            former={former}
            onChange={(next) => onRules(edited(i, next))}
            owed={(next) => owed(edited(i, next))}
            onRemove={() => onRules(edited(i, null))}
          />
        );
      })}
      <div className={styles.filterAnchor} ref={ref}>
        <button
          className={`${styles.pill} ${styles.tool}`}
          data-testid="rule-add"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          + Rule
        </button>
        {open && (
          <PickRule
            properties={properties}
            members={members}
            former={former}
            rules={rules}
            onRules={onRules}
            owed={owed}
            onClose={close}
          />
        )}
      </div>
    </div>
  );
}

/**
 * A set of rules to read and not to change: the board's chips with no ✕, no
 * panel and no **+ Rule**. Settings shows a view's rules here, and the board
 * is where they change.
 */
export function ReadRuleChips({
  properties,
  members,
  former,
  tasks,
  rules,
}: {
  properties: PropertyDTO[];
  members: MemberDTO[];
  former: FormerDTO[];
  tasks?: readonly Searchable[];
  rules: FilterRule[];
}) {
  const askable = filterProperties(properties);
  return (
    <div className={`${styles.filterRow} ${styles.filterRowBare}`} data-testid="rule-chips-read">
      {rules.map((rule, i) => {
        const property = askable.find((p) => p.id === rule.propertyId);
        if (!property) return null;
        return (
          <span
            key={`${rule.propertyId}-${i}`}
            className={`${styles.filterChip} ${styles.filterChipRead}`}
            data-testid="filter-chip-read"
          >
            <span className={styles.filterChipBody}>
              {describeRule(rule, property, members, former, tasks)}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Asking a board for an order                                         */
/* ------------------------------------------------------------------ */

/**
 * A list is ordered by pressing a heading. A board has no heading, so it asks
 * here instead — the same panel the filter opens, in the same place, because
 * there is nothing else in this product that a board has to learn twice.
 *
 * The rows are the columns a list would draw, named the way a list names them:
 * one question, one set of words, whichever shape the view is in. Pressing a
 * row is the press on a heading, so `pressSort` stays the only place that rule
 * lives. It works a press out against the view's order: down, then up, then
 * my order goes, and the screen falls back to the view's order if it has one
 * and to the board's own order if not.
 */
export function SortButton({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const { cardItems, sort, viewSort, setSort } = useBoard();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);

  function close() {
    setOpen(false);
    setQuery("");
    setAt(0);
  }

  const ref = useDismiss<HTMLDivElement>(close, open);

  /* What a list would put a heading on. A board that offered more would order
     itself by something no card on it is drawing. */
  const rows: Row[] = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return listColumns(cardItems)
      .filter((column) => canSort(column.item))
      .filter((column) => !wanted || column.name.toLowerCase().includes(wanted))
      .map((column) => {
        const on = sort?.columnId === column.id;
        return {
          id: column.id,
          name: column.name,
          color: column.item.property ? propertyColor(column.item.property) : BUILTIN_DOT,
          on,
          note: on && sort ? sortWay(column.item, sort.direction) : undefined,
        };
      });
  }, [cardItems, query, sort]);

  /* The panel stays open, because the second press is the one that turns the
     order around and it belongs on the row that says which order is on. The
     order is mine, so it lands on my lens and nobody else's board holds still. */
  function pick(columnId: string) {
    void setSort(pressSort(sort, viewSort, columnId));
    setQuery("");
    setAt(0);
  }

  return (
    <div className={styles.filterAnchor} ref={ref}>
      <button
        className={`${styles.pill} ${styles.tool} ${sort ? styles.filterOn : ""}`}
        data-testid="sort-button"
        aria-expanded={open}
        title={sort ? "Change the order the cards are in" : "Order the cards in every column"}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className={styles.toolMark}>
          <SortIcon size={13} />
        </span>
        <span className={styles.toolWord}>Sort</span>
      </button>

      {open && (
        <div className={`${styles.popover} ${styles.filterPop}`} data-testid="sort-menu">
          <Label>Order the cards by</Label>
          {/* The same box in the same place as the filter's, so the two
              controls beside each other are one thing to learn. */}
          <AskBox
            query={query}
            onQuery={setQuery}
            rows={rows}
            at={at}
            setAt={setAt}
            onPick={(row) => pick(row.id)}
            listId="sort-columns"
            label="Find what to order the cards by"
            placeholder="Which one?"
            testId="sort-search"
          />
          <Rows
            rows={rows}
            at={at}
            listId="sort-columns"
            empty="Nothing on the card can be ordered."
            onPick={(row) => pick(row.id)}
          />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The chips under the strip                                           */
/* ------------------------------------------------------------------ */

/**
 * A filtered board says so on its own line, and the line is the control.
 *
 * Two sets of chips sit on it: the view's, which everybody on the board sees,
 * and mine, which nobody else does. They read the same and sit in the same
 * order the board reads them in — the view's first, then mine — because they
 * do the same thing to the cards. Only a thin divider and the tail say which
 * is which, and a second chip style would make them look like two features.
 *
 * The line exists while any rule hides a card, and also while the panel is
 * open, so the first answer does not push the board down a line under an open
 * panel.
 */
export function FilterChips({
  panelOpen,
  onSort,
}: {
  panelOpen: boolean;
  /** Opens the Sort panel. Only a board has one: a list orders by its headings. */
  onSort?: () => void;
}) {
  const {
    data,
    view,
    filters,
    viewFilters,
    lens,
    sort,
    viewSort,
    lensSort,
    setSort,
    setViewSort,
    cardItems,
    setFilters,
    setLens,
    clearLens,
    promoteLens,
  } = useBoard();
  const askable = filterProperties(data.properties);
  const tasks = [...data.tasks, ...data.archived];
  /* One order, drawn two ways, so one chip says it either way: a board is in
     the order as much as a list is, and the ✕ is the way out of both. */
  if (filters.rules.length === 0 && !sort && !panelOpen) return null;

  /* Mine wins over the view's, so only the order on the screen gets a chip:
     two would name two orders when the cards are in one. */
  const teamSort = lensSort ? null : viewSort;
  const theirs = viewFilters.rules.length > 0 || teamSort !== null;
  const mine = lens.rules.length > 0 || lensSort !== null;

  /** One rule of a set, changed or taken out. Both sets go the same way. */
  function edited(rules: FilterRule[], at: number, next: FilterRule | null): FilterRule[] {
    if (!next || !hasAnswer(next)) return rules.filter((_, i) => i !== at);
    return rules.map((r, i) => (i === at ? next : r));
  }

  return (
    <div className={styles.filterRow} data-testid="filter-row">
      {teamSort && (
        <SortChip
          sort={teamSort}
          items={cardItems}
          shared
          onOpen={onSort}
          onClear={() => void setViewSort(null)}
        />
      )}

      {viewFilters.rules.map((rule, i) => {
        const property = askable.find((p) => p.id === rule.propertyId);
        if (!property) return null;
        return (
          <Chip
            key={`view-${rule.propertyId}-${i}`}
            rule={rule}
            property={property}
            members={data.members}
            former={data.former}
            tasks={tasks}
            shared
            onChange={(next) => void setFilters(edited(viewFilters.rules, i, next))}
            owed={(next) => (view ? viewSend(view.id, edited(viewFilters.rules, i, next)) : null)}
            onRemove={() => void setFilters(edited(viewFilters.rules, i, null))}
          />
        );
      })}

      {/* Only where the two meet. One set on its own needs nothing said. */}
      {theirs && mine && (
        <span className={styles.filterDivider} data-testid="filter-divider" aria-hidden />
      )}

      {lensSort && (
        <SortChip
          sort={lensSort}
          items={cardItems}
          onOpen={onSort}
          onClear={() => void setSort(null)}
        />
      )}

      {lens.rules.map((rule, i) => {
        const property = askable.find((p) => p.id === rule.propertyId);
        if (!property) return null;
        return (
          <Chip
            key={`mine-${rule.propertyId}-${i}`}
            rule={rule}
            property={property}
            members={data.members}
            former={data.former}
            tasks={tasks}
            onChange={(next) => void setLens(edited(lens.rules, i, next))}
            owed={(next) => (view ? lensSend(view, edited(lens.rules, i, next)) : null)}
            onRemove={() => void setLens(edited(lens.rules, i, null))}
          />
        );
      })}

      {mine && (
        <>
          {/* Mine only. The view's rules are the team's and go one at a time,
              through the question their own ✕ asks. */}
          <button
            className={styles.filterClear}
            data-testid="filter-clear"
            title="Remove the filters and the order you added"
            onClick={() => void clearLens()}
          >
            Clear
          </button>
          <span className={styles.filterMine} data-testid="filter-mine">
            {/* The same sentence twice, because a phone has no room for the
                long one and the row must not wrap or clip. */}
            <span className={styles.wide}>· Only you see this —</span>
            <span className={styles.narrow}>Only you ·</span>
            <button
              className={styles.filterPromote}
              data-testid="filter-promote"
              title="Everybody on this board will see what you picked"
              onClick={() => void promoteLens()}
            >
              <span className={styles.wide}>Save for everyone</span>
              <span className={styles.narrow}>Save for all</span>
            </button>
          </span>
        </>
      )}
    </div>
  );
}

/**
 * The order a view is in, and the way out of it.
 *
 * A list heading says which column and which way, and a board has no heading
 * at all. Both leave the same thing unsaid: that the cards are no longer in
 * the order they can be dragged in. That is why this names the drag rather
 * than just the column, and why it is the one chip both shapes draw. It
 * wears a rule chip's look, because it is the same kind of thing: something
 * the view does to what you see. On a board its body opens the Sort panel,
 * as a rule's body opens its editor; a list has no panel, so there it reads.
 */
function SortChip({
  sort,
  items,
  shared = false,
  onOpen,
  onClear,
}: {
  sort: ViewSort;
  items: CardItem[];
  shared?: boolean;
  onOpen?: () => void;
  onClear: () => void;
}) {
  const asking = useConfirm();
  const ref = useDismiss<HTMLDivElement>(() => asking.cancel(), asking.asking);

  /* The question takes the focus, so putting the chip back gives it back to
     the ✕, exactly as a rule's chip does. */
  const cross = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !asking.asking) cross.current?.focus();
    asked.current = asking.asking;
  }, [asking.asking]);

  const label = sortLabel(sort, items);
  if (!label) return null;
  const { name } = label;
  const said = `Sorted by ${name}, ${label.way}`;

  /* The view's order is the team's: taking it away moves every board that
     reads this view, so it asks first, as a shared rule does. */
  if (asking.asking) {
    return (
      <div className={styles.filterAnchor} ref={ref}>
        <span
          className={`${styles.filterChip} ${styles.filterChipAsking}`}
          role="alertdialog"
          aria-label={`Remove the order ${name} for everyone?`}
          data-testid="sort-chip-question"
        >
          <span className={styles.filterChipBody}>Remove for everyone?</span>
          <button
            className={styles.filterChipGo}
            autoFocus
            data-testid="sort-chip-remove"
            onClick={() => asking.confirm(onClear)}
          >
            Remove
          </button>
        </span>
      </div>
    );
  }

  return (
    <div className={styles.filterAnchor} ref={ref}>
      <span
        className={`${styles.filterChip} ${onOpen ? "" : styles.filterChipRead}`}
        data-testid="sort-chip"
        data-shared={shared ? "true" : undefined}
      >
        {onOpen ? (
          <button
            className={styles.filterChipBody}
            data-testid="sort-chip-open"
            title="Change the order"
            onClick={onOpen}
          >
            {said}
          </button>
        ) : (
          <span className={styles.filterChipBody}>{said}</span>
        )}
        <button
          className={styles.filterChipX}
          ref={cross}
          data-testid="sort-clear"
          aria-label={
            shared ? "Back to the board's own order, for everyone" : "Back to the board's own order"
          }
          title={
            shared
              ? "Back to the board's own order, for everyone on this board"
              : "Back to the board's own order, which is the one you can drag"
          }
          onClick={() => (shared ? asking.ask() : onClear())}
        >
          ✕
        </button>
      </span>
    </div>
  );
}

/**
 * One rule, and the two ways it can go.
 *
 * `shared` says the rule is the view's, so taking it away takes it away from
 * everybody who is looking at this board. The board has no dialogs, so the
 * chip becomes the question where it stands, exactly as a settings row does,
 * and it names who pays: "Remove for everyone?". Escape or a click elsewhere
 * puts the chip back. Its panel says the same above the question, because
 * changing a rule of the view changes it for everybody as well.
 */
function Chip({
  rule,
  property,
  members,
  former,
  tasks,
  shared = false,
  onChange,
  owed,
  onRemove,
}: {
  rule: FilterRule;
  property: PropertyDTO;
  members: MemberDTO[];
  former: FormerDTO[];
  tasks?: readonly Searchable[];
  shared?: boolean;
  onChange: (rule: FilterRule) => void;
  owed: (rule: FilterRule) => LeaveSend | null;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const asking = useConfirm();
  const said = describeRule(rule, property, members, former, tasks);
  const ref = useDismiss<HTMLDivElement>(() => {
    setOpen(false);
    asking.cancel();
  }, open || asking.asking);

  /*
   * The question takes the focus, so putting the chip back has to give it
   * back. Escape unmounts the Remove button, and focus would fall to the body:
   * the next Tab then starts at the top of the page, a long way from the row
   * the person was working on. The ✕ is where they were, so that is where
   * they go back to.
   */
  const cross = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !asking.asking) cross.current?.focus();
    asked.current = asking.asking;
  }, [asking.asking]);

  if (asking.asking) {
    return (
      <div className={styles.filterAnchor} ref={ref}>
        <span
          className={`${styles.filterChip} ${styles.filterChipAsking}`}
          role="alertdialog"
          aria-label={`Remove the filter ${said} for everyone?`}
          data-testid="filter-chip-question"
        >
          <span className={styles.filterChipBody}>Remove for everyone?</span>
          <button
            className={styles.filterChipGo}
            autoFocus
            data-testid="filter-chip-remove"
            onClick={() => asking.confirm(onRemove)}
          >
            Remove
          </button>
        </span>
      </div>
    );
  }

  return (
    <div className={styles.filterAnchor} ref={ref}>
      <span className={`${styles.filterChip} ${open ? styles.filterChipOpen : ""}`}>
        <button
          className={styles.filterChipBody}
          data-testid="filter-chip"
          data-shared={shared ? "true" : undefined}
          aria-expanded={open}
          title="Change this filter"
          onClick={() => setOpen((v) => !v)}
        >
          {said}
        </button>
        <button
          className={styles.filterChipX}
          ref={cross}
          aria-label={
            shared ? `Remove the filter ${said} for everyone` : `Remove the filter ${said}`
          }
          title={shared ? "Remove for everyone" : "Remove"}
          onClick={() => (shared ? asking.ask() : onRemove())}
        >
          ✕
        </button>
      </span>

      {open && (
        <div className={`${styles.popover} ${styles.filterPop}`} data-testid="filter-editor">
          {/* The ✕ of this chip asks before it takes the rule from everybody,
              so changing the rule says the same before anything is written. */}
          {shared && (
            <p className={styles.filterShared} data-testid="filter-editor-shared">
              Changes this for everyone
            </p>
          )}
          <Ask
            property={property}
            rule={rule}
            members={members}
            former={former}
            tasks={tasks}
            onChange={onChange}
            owed={owed}
            onClose={() => setOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
