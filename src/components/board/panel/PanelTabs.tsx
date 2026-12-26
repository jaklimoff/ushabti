"use client";

import styles from "../panel.module.css";
import { bringTabs } from "./tab-row";

export type PanelTab = "comments" | "activity" | "agent";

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
 *
 * While the row stands at the bottom edge, a tab picked there also goes to
 * it, by a press or by an arrow: a tab selected out of sight tells nobody
 * anything.
 */
export function PanelTabs({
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
    go(next.id);
  }

  function go(tab: PanelTab) {
    onPick(tab);
    /* A click focuses no button in Safari, and a focus in the comment box
       would open a phone's keyboard. */
    document.getElementById(`${ids}-tab-${tab}`)?.focus({ preventScroll: true });
    /* After the tab's content is drawn, so the scroll ends where it ends. */
    requestAnimationFrame(() => bringTabs(ids));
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
            onClick={() => go(tab.id)}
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
