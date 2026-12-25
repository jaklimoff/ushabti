import type { AgentsAtWork } from "./agents-at-work";
import type { PulseColumn } from "./pulse";

/* The words the project card says, apart from the counts, so a browser loads only these. */

/**
 * How long a project with nothing in the bars has been quiet: "3 weeks",
 * "2 months". In weeks first, because the bars already cover two of them.
 */
export function quietFor(at: string, now: number): string {
  const days = Math.max(0, Math.floor((now - Date.parse(at)) / 86_400_000));
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (days < 7) return count(days, "day");
  if (days < 60) return count(Math.floor(days / 7), "week");
  if (days < 365) return count(Math.floor(days / 30), "month");
  return count(Math.floor(days / 365), "year");
}

/**
 * What the bars say to somebody who cannot see them: the total, and the
 * busiest day with how far back it was. The newest of two equal days wins.
 */
export function pulseLabel(days: number[]): string {
  const total = days.reduce((sum, n) => sum + n, 0);
  const said = `${total} ${total === 1 ? "change" : "changes"} in ${days.length} days`;
  if (total === 0) return said;
  let busiest = days.length - 1;
  for (let i = days.length - 1; i >= 0; i--) if (days[i] > days[busiest]) busiest = i;
  const back = days.length - 1 - busiest;
  const when = back === 0 ? "today" : back === 1 ? "yesterday" : `${back} days ago`;
  return `${said}. The busiest day was ${when}, with ${days[busiest]}.`;
}

function namesSaid(names: string[], word: string): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} ${word}`;
  if (names.length === 2) return `${names[0]} and ${names[1]} ${word}`;
  return `${names[0]} and ${names.length - 1} more ${word}`;
}

/**
 * "Builder working", "Builder and Scout working", "Builder and 2 more
 * working", then the silent ones after a dot: "Builder working · Scout
 * silent". Null when no agent holds a run, so the card shows the last change
 * instead. A silent agent is named rather than dropped, or the card and a
 * list row would disagree about it.
 */
export function agentsLine({ names, silent }: AgentsAtWork): string | null {
  const said = [namesSaid(names, "working"), namesSaid(silent, "silent")].filter(Boolean);
  return said.length > 0 ? said.join(" · ") : null;
}

/**
 * The columns the bar draws and the ones that step aside. A folded column is
 * the person saying "not this pile", so it leaves the bar and reads last.
 */
export function splitFolded(
  columns: PulseColumn[],
  folded: readonly string[],
): { open: PulseColumn[]; aside: PulseColumn[] } {
  return {
    open: columns.filter((c) => !folded.includes(c.id)),
    aside: columns.filter((c) => folded.includes(c.id)),
  };
}

/** How long a sprint has: it counts days where a release names its day. */
export function daysSaid(left: number): string {
  if (left > 1) return `${left} days left`;
  if (left === 1) return "1 day left";
  if (left === 0) return "last day";
  return left === -1 ? "1 day over" : `${-left} days over`;
}
