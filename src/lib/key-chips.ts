/**
 * A key of a task the board knows, drawn as a chip with the task's title, so
 * a reader sees what "USH-12" is without opening it.
 *
 * The one drawing for the rendered Markdown and the live box, as
 * `mention-chips.ts` is for a name. It reads only what a task has of its
 * own: the key, the title, whether it is over, whether it is archived, and
 * the colour its card wears. No property is named here, so no value, Status
 * included, can reach a chip.
 *
 * It stays free of marked: the board and the live box read it.
 */

/** Open, over by the project's Done when, or archived. Archived wins over over. */
export type KeyState = "open" | "over" | "archived";

/** What a chip draws of the task a key names. */
export type KeyFacts = {
  title: string;
  state: KeyState;
  /** The card's colour, or null for a card that wears none: then no square. */
  accent: string | null;
};

export const ARCHIVED_WORD = "archived";

/** The tooltip: the key and the whole title, since the title may be cut. */
export function keyTip(key: string, facts: KeyFacts): string {
  const tip = `${key} ${facts.title}`;
  return facts.state === "archived" ? `${tip} (${ARCHIVED_WORD})` : tip;
}

/** A task the chip can be drawn for. */
export type KeyTask = { key: string; title: string };

type Row = [string, string, KeyState, string | null];

/**
 * What a chip draws of every task, by the key in upper case, as a key is
 * matched. `look` answers for a live task; an archived one carries no
 * values, so its card wears no colour.
 */
export function keyFactsOf<T extends KeyTask>(
  tasks: readonly T[],
  archived: readonly KeyTask[],
  look: (task: T) => { over: boolean; accent: string | null },
): Map<string, KeyFacts> {
  const map = new Map<string, KeyFacts>();
  for (const t of tasks) {
    const { over, accent } = look(t);
    map.set(t.key.toUpperCase(), { title: t.title, state: over ? "over" : "open", accent });
  }
  for (const t of archived)
    map.set(t.key.toUpperCase(), { title: t.title, state: "archived", accent: null });
  return map;
}

/** The facts as one string, which holds still while nothing a chip draws changed. */
export function writeKeyFacts(facts: ReadonlyMap<string, KeyFacts>, only?: Iterable<string>) {
  const rows: Row[] = [];
  for (const key of only ?? facts.keys()) {
    const f = facts.get(key);
    if (f) rows.push([key, f.title, f.state, f.accent]);
  }
  return JSON.stringify(rows);
}

/** The string of `writeKeyFacts` as a lookup again. */
export function readKeyFacts(written: string | null | undefined): Map<string, KeyFacts> {
  const map = new Map<string, KeyFacts>();
  if (!written) return map;
  for (const [key, title, state, accent] of JSON.parse(written) as Row[])
    map.set(key, { title, state, accent });
  return map;
}

/**
 * The board's facts, held still for every Markdown under one owner. A
 * comment asks only for the keys it names, so renaming one task draws again
 * the words that name it and nothing else; a new board read that changed no
 * chip draws nothing.
 */
export type KeyFactsSource = {
  subscribe: (tell: () => void) => () => void;
  /** Every task's facts, as `writeKeyFacts` writes them. */
  written: () => string;
  /** The facts of these keys only, in upper case. */
  writtenFor: (keys: Iterable<string>) => string;
  set: (facts: ReadonlyMap<string, KeyFacts>) => void;
};

export function keyFactsSource(first: ReadonlyMap<string, KeyFacts>): KeyFactsSource {
  let facts = first;
  let all: string | null = null;
  const told = new Set<() => void>();
  return {
    subscribe: (tell) => {
      told.add(tell);
      return () => void told.delete(tell);
    },
    written: () => (all ??= writeKeyFacts(facts)),
    writtenFor: (keys) => writeKeyFacts(facts, keys),
    set: (next) => {
      if (next === facts) return;
      facts = next;
      all = null;
      for (const tell of told) tell();
    },
  };
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The chip as HTML for the rendered Markdown. It is still the link the key
 * was, so a press, a middle click and a copied address work as before. The
 * sanitiser lets no style through, so `Markdown` paints the square's colour
 * from the board, never from the text. `mine` is the renderer's mark.
 */
export function keyChipHtml(
  link: { key: string; written: string; href: string },
  facts: KeyFacts,
  mine: string,
): string {
  const square = facts.accent ? `<span${mine} data-key-square="" aria-hidden="true"></span>` : "";
  const archived =
    facts.state === "archived" ? `<span${mine} data-key-archived="">${ARCHIVED_WORD}</span>` : "";
  return (
    `<a${mine} href="${escapeHtml(link.href)}" data-task-key="${escapeHtml(link.key)}"` +
    ` data-key-chip="${facts.state}" data-written="${escapeHtml(link.written)}"` +
    ` title="${escapeHtml(keyTip(link.key, facts))}">` +
    square +
    `<span${mine} data-key-code="">${escapeHtml(link.key)}</span>` +
    `<span${mine} data-key-title="">${escapeHtml(facts.title)}</span>` +
    archived +
    `</a>`
  );
}

/** The chip as an element, for the live box, with the same attributes. */
export function keyChipElement(key: string, written: string, facts: KeyFacts): HTMLElement {
  const el = document.createElement("span");
  el.setAttribute("data-task-key", key);
  el.setAttribute("data-key-chip", facts.state);
  el.setAttribute("data-written", written);
  el.title = keyTip(key, facts);
  if (facts.accent) {
    const square = document.createElement("span");
    square.setAttribute("data-key-square", "");
    square.setAttribute("aria-hidden", "true");
    square.style.setProperty("--key-c", facts.accent);
    el.append(square);
  }
  const code = document.createElement("span");
  code.setAttribute("data-key-code", "");
  code.textContent = key;
  const title = document.createElement("span");
  title.setAttribute("data-key-title", "");
  title.textContent = facts.title;
  el.append(code, title);
  if (facts.state === "archived") {
    const word = document.createElement("span");
    word.setAttribute("data-key-archived", "");
    word.textContent = ARCHIVED_WORD;
    el.append(word);
  }
  return el;
}

/** The squares' colours on drawn Markdown, read from the board. */
export function paintKeySquares(root: ParentNode, facts: ReadonlyMap<string, KeyFacts>) {
  for (const el of root.querySelectorAll<HTMLElement>("[data-key-chip]")) {
    const accent = facts.get((el.getAttribute("data-task-key") ?? "").toUpperCase())?.accent;
    const square = el.querySelector<HTMLElement>("[data-key-square]");
    if (square && accent) square.style.setProperty("--key-c", accent);
  }
}
