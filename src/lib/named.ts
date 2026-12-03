/**
 * Who a piece of text names with `@Name`.
 *
 * The pattern is the watcher's in `board.mjs`, so a name the server reads and
 * a name that wakes an agent are the same name: `@` not inside a word, the
 * name in any case, and not followed by more of a word. An email address
 * names nobody, because its `@` sits inside a word. A code span counts, as it
 * does for the watcher.
 *
 * When one name begins another, "Ada" and "Ada Lovelace", the longer one is
 * the one named at that `@`. A name two people share names both.
 */

export type Nameable = { id: string; name: string };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The watcher's pattern for one name. */
export function mentionPattern(name: string): RegExp {
  return new RegExp(`(?<![\\w-])@${escapeRegExp(name)}(?![\\w-])`, "gi");
}

/** The ids of everybody the text names. */
export function namedIn(text: string, people: readonly Nameable[]): Set<string> {
  const named = new Set<string>();
  if (!text.includes("@")) return named;

  const byName = new Map<string, string[]>();
  for (const p of people) {
    const name = p.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), p.id]);
  }

  /* Longest first, so the first name to claim an `@` is the longest that
     fits there, and a shorter name never takes it back. */
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const taken = new Set<number>();
  for (const name of names) {
    for (const found of text.matchAll(mentionPattern(name))) {
      if (taken.has(found.index)) continue;
      taken.add(found.index);
      for (const id of byName.get(name) ?? []) named.add(id);
    }
  }
  return named;
}

/** Whom `after` names that `before` did not. */
export function newlyNamed(
  before: string,
  after: string,
  people: readonly Nameable[],
): Set<string> {
  const had = namedIn(before, people);
  return new Set([...namedIn(after, people)].filter((id) => !had.has(id)));
}
