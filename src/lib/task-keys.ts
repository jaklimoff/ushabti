/**
 * A task key written in a description or a comment, and the link it becomes.
 *
 * People and agents write keys all day — "waits on USH-12" — and a key that
 * is plain text has to be copied into the search. So the markdown draws a key
 * of this project as a link to that task. Nothing is stored: the saved text
 * stays what was written, so the API and an agent read the raw words.
 *
 * Only a key that names a task on the board or in the archive becomes a link.
 * A deleted task is not in the board data, so on the client it reads exactly
 * as an unknown key does, and both stay plain text. A key of another project
 * is never looked at.
 */

import type { KeyFacts } from "./key-chips";

/** A key found in a piece of text, where it sits, and how it was written. */
export type KeyMatch = { index: number; written: string; key: string };

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every key of this project in the text, in any letter case.
 *
 * A key is a word of its own. A letter, a digit, `_` or `-` before it, or
 * after its number, means it is part of something longer: `xUSH-12` is not a
 * key, and `USH-123` is never `USH-12`.
 */
export function taskKeysIn(text: string, projectKey: string): KeyMatch[] {
  if (!projectKey) return [];
  const pattern = new RegExp(`(?<![\\w-])${escapeRegExp(projectKey)}-\\d+(?![\\w-])`, "gi");
  const found: KeyMatch[] = [];
  for (const m of text.matchAll(pattern)) {
    found.push({ index: m.index, written: m[0], key: m[0].toUpperCase() });
  }
  return found;
}

/** What turning keys into links needs to know about the board. */
export type TaskLinks = {
  projectId: string;
  projectKey: string;
  /** The keys of every task on the board and in the archive. */
  keys: Iterable<string>;
  /** What a chip draws of each task, by the key in upper case. With none, a key is a plain link. */
  facts?: ReadonlyMap<string, KeyFacts>;
};

/** A key that names a task, and the address its link opens. */
export type KeyLink = KeyMatch & { href: string; facts?: KeyFacts };

/**
 * The keys in the text that name a task the board knows, with their links.
 * The page and the live box both ask this, so a key is a link in both or in
 * neither. `known` maps an upper-case key to the key as the board writes it.
 */
export function keyLinksIn(
  text: string,
  links: TaskLinks,
  known = new Map([...links.keys].map((k) => [k.toUpperCase(), k])),
): KeyLink[] {
  return taskKeysIn(text, links.projectKey).flatMap((match) => {
    const key = known.get(match.key);
    if (!key) return [];
    const href = `/p/${encodeURIComponent(links.projectId)}?task=${encodeURIComponent(key)}`;
    const facts = links.facts?.get(match.key);
    return [facts ? { ...match, key, href, facts } : { ...match, key, href }];
  });
}
