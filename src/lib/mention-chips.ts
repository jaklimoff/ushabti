import { facePaint, initials } from "./colors";
import { mentionsIn } from "./named";
import type { FormerDTO, MemberDTO } from "./types";

/**
 * Which `@Name` in a text is drawn as a chip, and how it reads.
 *
 * The one helper for a card title, a list row, the panel title, the rendered
 * Markdown and the live box. It asks `mentionsIn()`, the rule the server
 * counts by, so a chip means exactly "this person is named". The stored
 * words never change: a chip is only a drawing of `@Name`.
 *
 * A member is matched first, by the server's rule over the members alone. A
 * name that only somebody who left has is then drawn grey, unless a member's
 * name already claimed that `@`.
 */

/** Me in the accent, another member in their colour, somebody who left in grey. */
export type MentionTone = "me" | "member" | "former";

export type MentionPeople = {
  members: readonly MemberDTO[];
  former: readonly FormerDTO[];
  /** The person looking, whose own name reads in the accent. */
  me: string | null;
};

export type MentionChip = {
  index: number;
  /** The words as stored, `@Name`, which a copy carries. */
  written: string;
  id: string;
  name: string;
  color: string;
  emoji: string | null;
  kind: "human" | "agent";
  tone: MentionTone;
};

export const LEFT_TIP = "Left the project";

export function mentionChips(text: string, people: MentionPeople | null): MentionChip[] {
  if (!people || !text.includes("@")) return [];
  const chips: MentionChip[] = [];
  const members = mentionsIn(text, people.members);
  for (const m of members) {
    const who = people.members.find((p) => p.id === m.ids[0]);
    if (!who) continue;
    chips.push(chipOf(m.index, m.written, who, who.id === people.me ? "me" : "member"));
  }
  const ends = members.map((m) => [m.index, m.index + m.written.length]);
  for (const m of mentionsIn(text, people.former)) {
    const to = m.index + m.written.length;
    if (ends.some(([a, b]) => m.index < b && to > a)) continue;
    const who = people.former.find((p) => p.id === m.ids[0]);
    if (who) chips.push(chipOf(m.index, m.written, who, "former"));
  }
  return chips.sort((a, b) => a.index - b.index);
}

function chipOf(index: number, written: string, who: FormerDTO, tone: MentionTone): MentionChip {
  return {
    index,
    written,
    id: who.id,
    // The name as the text writes it, so a chip reads what was typed.
    name: written.slice(1),
    color: who.color,
    emoji: who.emoji,
    kind: who.kind,
    tone,
  };
}

/** What the face wears: the emoji, the ◆ of an agent, or the initials. */
export function faceOf(chip: Pick<MentionChip, "emoji" | "kind" | "name">): string {
  return chip.emoji ?? (chip.kind === "agent" ? "◆" : initials(chip.name));
}

/** The pieces of a text: plain words, and the chips between them. */
export type MentionPiece = string | MentionChip;

export function mentionPieces(text: string, people: MentionPeople | null): MentionPiece[] {
  const out: MentionPiece[] = [];
  let from = 0;
  for (const chip of mentionChips(text, people)) {
    if (chip.index > from) out.push(text.slice(from, chip.index));
    out.push(chip);
    from = chip.index + chip.written.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/**
 * The chip as an element, for the live box and the rendered Markdown, which
 * are drawn outside React. The same attributes as `MentionText`, so one sheet
 * draws all of them.
 */
export function mentionElement(chip: MentionChip): HTMLElement {
  const el = document.createElement("span");
  el.setAttribute("data-mention", chip.id);
  el.setAttribute("data-tone", chip.tone);
  el.setAttribute("data-written", chip.written);
  el.title = chip.tone === "former" ? LEFT_TIP : chip.name;
  el.style.setProperty("--mention-c", chip.color);
  const face = document.createElement("span");
  face.setAttribute("data-mention-face", "");
  face.setAttribute("aria-hidden", "true");
  face.textContent = faceOf(chip);
  paintFace(face, chip);
  el.append(face, document.createTextNode(chip.name));
  return el;
}

/** The face's colours, as `Avatar` paints them. */
export function paintFace(face: HTMLElement, chip: Pick<MentionChip, "color" | "emoji">) {
  const paint = facePaint(chip.color, Boolean(chip.emoji));
  face.style.background = paint.background;
  face.style.color = paint.color;
  if (paint.boxShadow) face.style.boxShadow = paint.boxShadow;
}

/**
 * A copy of words that hold a chip carries `@Name`, as stored. Outside the
 * live box a chip is a face and a name, so the copy is put back together from
 * what the selection holds. Installed once, for the whole page.
 */
let copying = false;
export function copyMentionsAsWritten() {
  if (copying || typeof document === "undefined") return;
  copying = true;
  document.addEventListener("copy", (e) => {
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !e.clipboardData) return;
    const box = document.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) box.append(sel.getRangeAt(i).cloneContents());
    const chips = box.querySelectorAll("[data-written]");
    // The live box copies its own words, which are already `@Name`.
    if (chips.length === 0 || (e.target as Element | null)?.closest?.(".cm-editor")) return;
    for (const chip of chips) chip.replaceWith(chip.getAttribute("data-written") ?? "");
    e.clipboardData.setData("text/plain", box.textContent ?? "");
    e.preventDefault();
  });
}
