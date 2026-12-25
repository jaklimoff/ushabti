"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { relativeTime } from "@/lib/board";
import { ink } from "@/lib/colors";
import {
  duration,
  elapsed,
  isOpen,
  isWaiting,
  leaseLeft,
  lifeOf,
  LIFE_WORD,
  progressOf,
  runLine,
  STATUS_WORD,
} from "@/lib/run-state";
import { joinLog } from "@/lib/run-log";
import type { AgentRunDetailDTO, AgentRunLogDTO, AgentRunStepDTO, RunControl } from "@/lib/types";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { useNow } from "@/components/ui/useElapsed";
import styles from "../panel.module.css";
import { Tick, firstUp } from "./shared";

/**
 * The run block of the design: what the agent does now, the plan behind it and
 * the log under that. The buttons ask; only Take over decides.
 */
export function AgentRunBlock({
  run,
  onControl,
}: {
  run: AgentRunDetailDTO;
  onControl: (control: RunControl | "take_over") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const now = useNow(isOpen(run.status));
  const since = elapsed(run.startedAt, now);
  const life = lifeOf(run, now);
  const paused = run.status === "paused";
  // Both waiting runs stopped on purpose, so neither has anything to pause or
  // stop. Only the note below tells the two apart, because only the words do.
  const waiting = isWaiting(run.status);
  const handedOver = run.status === "handed_over";

  async function press(control: RunControl | "take_over") {
    if (busy) return;
    setBusy(true);
    try {
      await onControl(control);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.run} data-testid="panel-run" data-waiting={waiting || undefined}>
      <div className={styles.runHead}>
        <Avatar
          name={run.agent.name}
          color={run.agent.color}
          emoji={run.agent.emoji}
          size={18}
          kind="agent"
          live={run.status === "running" && life === "reporting"}
        />
        <span className={styles.runAgent}>{run.agent.name}</span>
        <span className={styles.runState}>
          {firstUp(life === "reporting" ? STATUS_WORD[run.status] : LIFE_WORD[life])}
        </span>
        <span className={styles.runSince}>started {since} ago</span>
      </div>

      <div className={styles.runNow}>
        <span
          className={`${styles.runNowDot} ${paused || waiting ? styles.runNowDotPaused : ""}`}
          style={{ background: run.agent.color }}
        />
        <span className={styles.runNowText}>{runLine(run)}</span>
        {run.stepsTotal > 0 && (
          <span className={styles.runCount}>
            {Math.min(run.stepsDone + 1, run.stepsTotal)} / {run.stepsTotal}
          </span>
        )}
      </div>

      {run.stepsTotal > 0 && (
        <>
          <span className={styles.runBar}>
            <span
              className={styles.runBarFill}
              style={{ width: `${progressOf(run) * 100}%`, background: run.agent.color }}
            />
          </span>
          <RunPlan steps={run.steps} color={run.agent.color} since={since} />
        </>
      )}

      <RunLog runId={run.id} log={run.log} more={run.logMore} />

      {handedOver ? (
        <div className={styles.runNote} data-testid="panel-run-handed-over">
          {run.agent.name} handed the task to {run.step.trim() || "the next agent"} and stopped. The
          next agent that claims the task finishes this run and starts its own. Nothing runs until
          then, so there is nothing to pause or stop.
        </div>
      ) : waiting ? (
        <div className={styles.runNote} data-testid="panel-run-waiting">
          {run.agent.name} asked a question and stopped. Answer it in a comment, and it picks the
          task up again. Nothing runs until then, so there is nothing to pause or stop.
        </div>
      ) : (
        <div className={styles.runNote}>
          Your edits still save while the agent works. Take over ends the run and gives you the
          card.
        </div>
      )}

      <div className={styles.runButtons}>
        {waiting ? null : paused ? (
          <Button variant="ghost" disabled={busy} onClick={() => void press("resume")}>
            Resume
          </Button>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => void press("pause")}>
            Pause
          </Button>
        )}
        {!waiting && (
          <Button variant="ghost" disabled={busy} onClick={() => void press("stop")}>
            Stop
          </Button>
        )}
        <span className={styles.spacer} />
        <Button disabled={busy} onClick={() => void press("take_over")}>
          Take over
        </Button>
      </div>
      {run.control && (
        <div className={styles.runNote} data-testid="panel-run-pending">
          Asked the agent to {run.control}. It answers on its next report.
        </div>
      )}
      {life !== "reporting" && (
        <div className={styles.runNote} data-testid="panel-run-quiet">
          {life === "silent"
            ? `Nothing from ${run.agent.name} for ${elapsed(run.updatedAt, now)}.`
            : `${run.agent.name} is alive but has reported nothing for ${elapsed(run.updatedAt, now)}.`}{" "}
          The board closes this run in {duration(leaseLeft(run, now))}, and the task goes back to
          whoever wants it.
        </div>
      )}
    </div>
  );
}

/**
 * The plan of a run. A live run says how long it has been on the step it is
 * on; a run that is over says nothing there, because nothing is moving.
 */
export function RunPlan({
  steps,
  color,
  since,
}: {
  steps: AgentRunStepDTO[];
  color: string;
  since?: string;
}) {
  return (
    <div className={styles.runPlan} data-testid="panel-run-plan">
      {steps.map((step) => (
        <div key={step.id} className={styles.runStep}>
          <span
            className={`${styles.runStepBox} ${
              step.state === "done"
                ? styles.runStepDone
                : step.state === "active"
                  ? `${styles.runStepActive} ${since ? "" : styles.runStepStill}`
                  : ""
            }`}
            /* The tick takes the ink that reads on the agent's own colour. */
            style={step.state === "done" ? { background: color, color: ink(color) } : undefined}
          >
            {step.state === "done" && <Tick size={8} />}
          </span>
          <span
            className={`${styles.runStepText} ${step.state === "done" ? styles.runStepStruck : ""}`}
          >
            {step.text}
          </span>
          {step.state === "active" && since && <span className={styles.runSince}>{since}</span>}
        </div>
      ))}
    </div>
  );
}

type HeldLog = { runId: string; lines: AgentRunLogDTO[]; more: boolean };

/**
 * The log of a run, as it was written: the tail the run came with, and every
 * page of older lines somebody asked for.
 *
 * Once a page is asked for, the panel holds the whole stretch itself. A
 * reload replaces the run and its tail moves on as the agent writes, so the
 * lines that fall out of the new tail are kept here, and a tail that jumped
 * past them is joined by reading across the gap. The held lines belong to
 * one run: a panel opened on another task drops them.
 */
export function RunLog({
  runId,
  log,
  more,
}: {
  runId: string;
  log: AgentRunLogDTO[];
  more: boolean;
}) {
  const [held, setHeld] = useState<HeldLog | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mine = held?.runId === runId ? held : null;
  const joined = mine ? joinLog(mine.lines, log) : null;
  const lines = joined ? joined.lines : log;
  const earlier = mine ? mine.more : more;
  const gapBefore = joined?.gapBefore ?? null;

  /* Fold each new tail into what is held, so a line that leaves the tail
     stays. A tail that jumped past the held lines is joined by reading the
     pages across the gap first. */
  useEffect(() => {
    if (!mine || (!gapBefore && lines.length === mine.lines.length)) return;
    let gone = false;
    const known = new Set(mine.lines.map((line) => line.id));
    void (async () => {
      const across: AgentRunLogDTO[] = [];
      let cursor = gapBefore;
      while (cursor) {
        const page = await api
          .get<{ lines: AgentRunLogDTO[]; more: boolean }>(`/api/runs/${runId}?before=${cursor}`)
          .catch(() => null);
        if (!page || gone) return;
        const meets = page.lines.findIndex((line) => known.has(line.id));
        const newer = meets === -1 ? page.lines : page.lines.slice(0, meets);
        across.unshift(...[...newer].reverse());
        cursor = meets === -1 && page.more ? (page.lines.at(-1)?.id ?? null) : null;
      }
      if (gone) return;
      setHeld((current) => {
        if (current?.runId !== runId) return current;
        const filled = joinLog(current.lines, across).lines;
        return { ...current, lines: joinLog(filled, log).lines };
      });
    })();
    return () => {
      gone = true;
    };
  }, [runId, log, gapBefore, lines.length, mine]);

  async function showEarlier() {
    if (busy) return;
    const first = lines[0];
    if (!first) return;
    setBusy(true);
    setFailed(false);
    try {
      const page = await api.get<{ lines: AgentRunLogDTO[]; more: boolean }>(
        `/api/runs/${runId}?before=${first.id}`,
      );
      setHeld((current) => {
        const base = current?.runId === runId ? joinLog(current.lines, log).lines : log;
        // The cursor was the first line then; a page for an older cursor is
        // already in, and a page for another run is not ours.
        if (base[0]?.id !== first.id) return current;
        return { runId, lines: [...[...page.lines].reverse(), ...base], more: page.more };
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (lines.length === 0) return null;
  return (
    <div className={styles.runLog} data-testid="panel-run-log">
      {earlier && (
        <button
          className={styles.runMore}
          disabled={busy}
          data-testid="run-log-earlier"
          onClick={() => void showEarlier()}
        >
          {failed ? "Those lines did not load. Try again" : "Show earlier lines"}
        </button>
      )}
      {lines.map((line) => (
        <div key={line.id} className={styles.runLogRow} data-testid="run-log-line">
          <span className={styles.runLogTime}>{relativeTime(line.createdAt)}</span>
          <span className={styles.runLogText}>{line.text}</span>
        </div>
      ))}
    </div>
  );
}
