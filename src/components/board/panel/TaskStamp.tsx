"use client";

import { fullTime, longAgo, shortDay } from "@/lib/board";
import { MINUTE_TICK, useNow } from "@/components/ui/useElapsed";
import styles from "../panel.module.css";

/**
 * How long ago an archived task was archived. Its own component, so the clock
 * it reads draws these words and not the panel. "just now" becomes "1 minute
 * ago" without a reload.
 */
export function ArchivedAgo({ archivedAt }: { archivedAt: string }) {
  const now = useNow(true, MINUTE_TICK);
  /* The words come from a clock, and the server reads its clock a moment
     before the browser reads its own. React is told so, rather than being
     left to find the two texts disagree on a boundary. */
  return <span suppressHydrationWarning>Archived {longAgo(archivedAt, now)}</span>;
}

/**
 * When the task was made, by whom, and when somebody last did something to
 * it. Its own component, so the clock it reads re-renders this line and not
 * the panel. The hovers give the whole moment in the project's zone, because
 * "2 hours ago" is a reading of the reader's clock and a day is the project's.
 */
export function TaskStamp({
  createdAt,
  updatedAt,
  creator,
  timeZone,
}: {
  createdAt: string;
  updatedAt: string;
  creator: string | null;
  timeZone: string;
}) {
  const now = useNow(true, MINUTE_TICK);
  return (
    <div className={styles.stamp} data-testid="task-stamp">
      <span title={fullTime(createdAt, timeZone)} data-testid="task-made">
        Made {shortDay(createdAt, timeZone, now)}
        {creator && ` by ${creator}`}
      </span>
      <span className={styles.archivedSep}>·</span>
      {/* Read from a clock, as the archived row is. */}
      <span
        title={fullTime(updatedAt, timeZone)}
        data-testid="task-changed"
        suppressHydrationWarning
      >
        changed {longAgo(updatedAt, now)}
      </span>
    </div>
  );
}
