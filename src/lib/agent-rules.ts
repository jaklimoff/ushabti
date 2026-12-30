import type { BoardData } from "./types";

/**
 * The rules a project gives the agents that work on its board.
 *
 * The soft limit is shown under the field and refuses nothing: the text goes
 * into every run, so the count says what it costs. The hard limit only keeps
 * one row from holding a book.
 */
export const AGENT_RULES_SOFT = 2000;
export const AGENT_RULES_MAX = 20000;

/** The sentence under the field: how long the text is against the limit. */
export function rulesCount(text: string): string {
  return `${text.length.toLocaleString("en")} / ${AGENT_RULES_SOFT.toLocaleString("en")} characters`;
}

/**
 * The text an empty box offers to start from, or null when it would not be
 * true here. It names three options, so it is offered only while the property
 * the main board groups by has all three.
 */
export function startingRules(board: Pick<BoardData, "views" | "properties">): string | null {
  const main = board.views.find((v) => v.isDefault && v.kind === "board");
  const property = board.properties.find((p) => p.id === main?.groupById);
  if (!property) return null;
  const has = (name: string) => property.options.some((o) => o.name === name);
  if (!["Todo", "In Progress", "Ready"].every(has)) return null;
  return [
    "- Take a task from Todo.",
    `- Set ${property.name} to In Progress when you start.`,
    `- Set ${property.name} to Ready when a person should look at it.`,
    "- Ask on the task when it can be read in two ways.",
    "- Leave Done to a person.",
  ].join("\n");
}
