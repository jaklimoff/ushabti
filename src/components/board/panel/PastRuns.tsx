"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { pastRunWords } from "@/lib/run-state";
import type { AgentRunDetailDTO, AgentRunRowDTO } from "@/lib/types";
import { Avatar } from "@/components/ui/Avatar";
import styles from "../panel.module.css";
import { Label } from "@/components/ui/Form";
import { firstUp } from "./shared";
import { RunPlan, RunLog } from "./AgentRun";

/**
 * The runs that are over, newest first.
 *
 * A row is a record and reads like one: who, when, how long, how it ended and
 * what it set out to do. A failed run gets no colour of its own — the strip on
 * a card uses colour to say something is alive now, and a record in red would
 * shout about yesterday. Pressing a row opens the plan and the log as they
 * were left, one row at a time, because two open rows are a list nobody can
 * read.
 */
export function PastRuns({
  taskId,
  runs,
  total,
}: {
  taskId: string;
  runs: AgentRunRowDTO[];
  total: number;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  /* Every row shown once somebody asked for more, newest first. A reload
     hands back only the newest twenty, and a run that closes meanwhile
     pushes the twentieth out of them, so the rest are kept here. */
  const [kept, setKept] = useState<{ taskId: string; rows: AgentRunRowDTO[] } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const fresh = new Set(runs.map((run) => run.id));
  const shown =
    kept?.taskId === taskId ? [...runs, ...kept.rows.filter((run) => !fresh.has(run.id))] : runs;

  async function showMore() {
    if (loadingMore) return;
    const last = shown.at(-1);
    if (!last) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const page = await api.get<{ runs: AgentRunRowDTO[]; more: boolean }>(
        `/api/tasks/${taskId}/runs?before=${last.id}`,
      );
      setKept((current) => {
        const base = current?.taskId === taskId ? current.rows : [];
        const rows = [...runs, ...base.filter((run) => !fresh.has(run.id))];
        // A page asked for after another task opened, or twice, is dropped.
        if (rows.at(-1)?.id !== last.id) return current;
        return { taskId, rows: [...rows, ...page.runs] };
      });
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }
  /* What the opened rows answered. A run that is over never changes, so it is
     read once and kept for as long as the panel is on this task. */
  const [seen, setSeen] = useState<Record<string, AgentRunDetailDTO>>({});
  const [failed, setFailed] = useState<string | null>(null);

  async function press(runId: string) {
    if (openId === runId) {
      setOpenId(null);
      return;
    }
    setOpenId(runId);
    setFailed(null);
    if (seen[runId]) return;
    try {
      const res = await api.get<{ run: AgentRunDetailDTO }>(`/api/runs/${runId}`);
      setSeen((current) => ({ ...current, [runId]: res.run }));
    } catch {
      setFailed(runId);
    }
  }

  return (
    <div className={styles.past} data-testid="panel-past-runs">
      <Label data-testid="past-runs-total">Earlier runs · {Math.max(total, shown.length)}</Label>
      {shown.map((run) => {
        const words = pastRunWords(run);
        const open = openId === run.id;
        const detail = seen[run.id];
        return (
          <div key={run.id} className={styles.pastItem}>
            <button
              className={styles.pastRow}
              data-testid="past-run"
              aria-expanded={open}
              onClick={() => void press(run.id)}
            >
              <Avatar
                name={run.agent.name}
                color={run.agent.color}
                emoji={run.agent.emoji}
                size={16}
                kind="agent"
              />
              <span className={styles.pastAgent}>{run.agent.name}</span>
              <span className={styles.pastDot}>·</span>
              <span className={styles.pastWhen}>{words.when}</span>
              <span className={styles.pastDot}>·</span>
              <span className={styles.pastWhen}>{words.length}</span>
              <span className={styles.pastDot}>·</span>
              <span className={styles.pastEnded}>{firstUp(words.ended)}</span>
              {/* The goal takes the rest of the line, and a line of its own
                  on a screen too narrow to hold both. */}
              <span className={styles.pastGoal}>{run.goal}</span>
            </button>
            {open && (
              <div className={styles.pastOpen} data-testid="past-run-open">
                {detail ? (
                  <>
                    {detail.steps.length > 0 && (
                      <RunPlan steps={detail.steps} color={run.agent.color} />
                    )}
                    <RunLog runId={detail.id} log={detail.log} more={detail.logMore} />
                    {detail.steps.length === 0 && detail.log.length === 0 && (
                      <span className={styles.runNote}>This run left no plan and no log.</span>
                    )}
                  </>
                ) : (
                  <span className={styles.runNote}>
                    {failed === run.id ? "That run did not load." : "Loading…"}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
      {shown.length < total && (
        <button
          className={styles.runMore}
          disabled={loadingMore}
          data-testid="past-runs-more"
          onClick={() => void showMore()}
        >
          {moreFailed ? "Those runs did not load. Try again" : "Show 20 more"}
        </button>
      )}
    </div>
  );
}
