"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { describeRule, filterProperties, hasAnswer, type TaskName } from "@/lib/filters";
import type { Searchable } from "@/lib/search";
import type { LeaveSend } from "@/lib/leave";
import type { FilterRule, FormerDTO, MemberDTO, PropertyDTO } from "@/lib/types";
import { useConfirm } from "@/components/ui/ConfirmRow";
import { useDismiss } from "@/components/ui/useDismiss";
import styles from "./board.module.css";
import { LazyAsk, LazyPickRule } from "./lazy-filter-panels";
import { warmFilterPanels } from "./warm";

/* Apart from Filters, which reads the store, so a list's form draws the
   board's chips without loading the board. */

/**
 * A set of rules drawn as the board draws a lens: a chip for each, and
 * **+ Rule** to add one. It holds no store, so a list's source asks its
 * project with the very chips a board does.
 */
export function RuleChips({
  properties,
  members,
  former,
  tasks,
  noTasks,
  onOpen,
  rules,
  onRules,
  owed,
  bare = false,
}: {
  properties: PropertyDTO[];
  members: MemberDTO[];
  former: FormerDTO[];
  /** What a Tasks rule may name. Without them a Tasks property is not offered. */
  tasks?: readonly Searchable[];
  /** Why `tasks` is not the whole project yet, for a search that finds none. */
  noTasks?: string;
  /** A panel opened, so a page that reads its tasks late can ask for them. */
  onOpen?: () => void;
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
            tasks={tasks}
            noTasks={noTasks}
            onOpen={onOpen}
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
          onClick={() => {
            if (!open) onOpen?.();
            setOpen(!open);
          }}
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
              tasks={tasks}
              noTasks={noTasks}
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
  tasks?: readonly TaskName[];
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
export function Chip({
  rule,
  property,
  members,
  former,
  tasks,
  noTasks,
  onOpen,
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
  noTasks?: string;
  onOpen?: () => void;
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
          onClick={() => {
            if (!open) onOpen?.();
            setOpen(!open);
          }}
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
              noTasks={noTasks}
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
