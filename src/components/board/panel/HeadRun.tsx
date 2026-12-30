"use client";

import { WAITS } from "@/lib/filters";
import { plainQuestion } from "@/lib/plain-words";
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
 *
 * A run that waits for an answer is the one exception: the strip shows the
 * whole question, from its comment when one holds it, and leads to the
 * answer box, because that is where the question is answered.
 */
export function HeadRun({
  run,
  question,
  onOpen,
  onAnswer,
}: {
  run: AgentRunDTO;
  /** The comment that holds the question, when one does. */
  question: string | null;
  onOpen: () => void;
  onAnswer: () => void;
}) {
  const { life, clock } = useRunNow(run);
  const asks = run.status === WAITS;
  const line = asks ? plainQuestion(question ?? run.step) || runLine(run) : runLine(run);
  return (
    <button
      type="button"
      className={`${boardStyles.runStrip} ${styles.headRun}`}
      data-testid="panel-head-run"
      data-life={life}
      data-status={run.status}
      aria-label={
        asks
          ? `${run.agent.name} asks: ${line.replace(/\n/g, " ")}, ${clock.text}. Go to the answer box`
          : `${run.agent.name}: ${line}, ${clock.text}. Open the Agent tab`
      }
      onClick={asks ? onAnswer : onOpen}
    >
      <RunRow run={run} clock={clock} line={line} />
    </button>
  );
}
