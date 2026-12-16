"use client";

import { runLine } from "@/lib/run-state";
import type { AgentRunDTO } from "@/lib/types";
import { RunRow, useRunNow } from "../RunRow";
import boardStyles from "../board.module.css";
import styles from "../panel.module.css";

/**
 * A running agent in the head: the card's own strip, as one line that opens
 * the Agent tab. The tab sits under the fields, so without this line a task
 * an agent is working on opens on fields and no sign of the agent. The plan,
 * the log and the buttons stay on the tab.
 */
export function HeadRun({ run, onOpen }: { run: AgentRunDTO; onOpen: () => void }) {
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
