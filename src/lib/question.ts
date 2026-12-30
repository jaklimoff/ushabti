/**
 * An agent's question: which comment holds it, and the link that goes to its
 * answer box. Ask mail, the Inbox, Home and the board all read it here.
 */

/**
 * Whether a comment is the question a run's step was cut from. A step holds
 * at most 200 characters, with its spaces put on one line, so a long
 * question was cut there; the agent's own comment begins with the same words.
 */
export function asksIn(step: string, body: string): boolean {
  const head = step.replace(/…$/, "").trim();
  return head !== "" && body.replace(/\s+/g, " ").trim().startsWith(head);
}

/**
 * The comment that holds a waiting run's question: the newest one of the
 * agent that asked which begins with the step. Null when the agent asked
 * with no comment, or the comment is gone.
 */
export function questionComment<C extends { body: string; author: { id: string } | null }>(
  run: { step: string; agent: { id: string } },
  comments: readonly C[],
): C | null {
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (c.author?.id === run.agent.id && asksIn(run.step, c.body)) return c;
  }
  return null;
}

/**
 * The link to a task. `answer` opens it to answer the agent that asks:
 * the question in view and the focus in the comment box. A link that
 * outlives the question opens the task as a plain one does.
 */
export function taskLink(
  projectId: string,
  key: string,
  { answer = false, origin = "" }: { answer?: boolean; origin?: string } = {},
): string {
  const at = `${origin}/p/${encodeURIComponent(projectId)}?task=${encodeURIComponent(key)}`;
  return answer ? `${at}&answer=1` : at;
}
