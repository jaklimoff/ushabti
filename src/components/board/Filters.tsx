"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { asksAbout, clashSaid, describeRule, filterProperties, hasAnswer } from "@/lib/filters";
import { type Searchable } from "@/lib/search";
import { sortLabel } from "@/lib/sort";
import type { CardItem } from "@/lib/card-view";
import type { LeaveSend } from "@/lib/leave";
import {
  type FilterRule,
  type FormerDTO,
  type MemberDTO,
  type PropertyDTO,
  type ViewDTO,
  type ViewSort,
} from "@/lib/types";
import { useConfirm } from "@/components/ui/ConfirmRow";
import { useDismiss } from "@/components/ui/useDismiss";
import { FilterIcon, SortIcon } from "./icons";
import { useBoard } from "./store";
import styles from "./board.module.css";
import { ready } from "./ready";
import { loaded, loadFilterPanels, warmFilterPanels } from "./warm";

/* The panels Filter, Sort and a chip open are not on the first paint, so
   they come in a chunk of their own and the first load carries only the
   buttons and the chips. An idle board has fetched it, and so has a pointer
   or the focus on one of them; a press before that draws the panel the
   moment it comes. */
type Panels = typeof import("./FilterPanels");
function panel<K extends "Ask" | "PickRule" | "SortMenu">(name: K) {
  return lazy(() =>
    loaded.filterPanels
      ? ready({ default: loaded.filterPanels[name] as Panels[K] })
      : loadFilterPanels().then((m) => ({ default: m[name] as Panels[K] })),
  );
}
const LazyAsk = panel("Ask");
const LazyPickRule = panel("PickRule");
const LazySortMenu = panel("SortMenu");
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
        onPointerEnter={warmFilterPanels}
        onFocus={warmFilterPanels}
      >
        <span className={styles.toolMark}>
          <FilterIcon size={13} />
        </span>
        <span className={styles.toolWord}>Filter</span>
        {count ? ` ${count}` : ""}
      </button>

      {open && (
        <Suspense fallback={null}>
          <LazyPickRule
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
            refuse={(property) =>
              asksAbout(viewFilters, property.id) ? clashSaid(property) : null
            }
            onRules={(rules) => void setLens(rules)}
            owed={(rules) => (view ? lensSend(view, rules) : null)}
            onClose={close}
          />
        </Suspense>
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
          onPointerEnter={warmFilterPanels}
          onFocus={warmFilterPanels}
        >
          + Rule
        </button>
        {open && (
          <Suspense fallback={null}>
            <LazyPickRule
              properties={properties}
              members={members}
              former={former}
              rules={rules}
              onRules={onRules}
              owed={owed}
              onClose={close}
            />
          </Suspense>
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
  const { sort } = useBoard();
  const close = () => setOpen(false);
  const ref = useDismiss<HTMLDivElement>(close, open);

  return (
    <div className={styles.filterAnchor} ref={ref}>
      <button
        className={`${styles.pill} ${styles.tool} ${sort ? styles.filterOn : ""}`}
        data-testid="sort-button"
        aria-expanded={open}
        title={sort ? "Change the order the cards are in" : "Order the cards in every column"}
        onClick={() => (open ? close() : setOpen(true))}
        onPointerEnter={warmFilterPanels}
        onFocus={warmFilterPanels}
      >
        <span className={styles.toolMark}>
          <SortIcon size={13} />
        </span>
        <span className={styles.toolWord}>Sort</span>
      </button>

      {open && (
        <Suspense fallback={null}>
          <LazySortMenu />
        </Suspense>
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
          onPointerEnter={warmFilterPanels}
          onFocus={warmFilterPanels}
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
          <Suspense fallback={null}>
            <LazyAsk
              property={property}
              rule={rule}
              members={members}
              former={former}
              tasks={tasks}
              onChange={onChange}
              owed={owed}
              onClose={() => setOpen(false)}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
