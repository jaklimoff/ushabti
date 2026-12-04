import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { previewContextFor } from "../live-context";
import { focusIs, livePreview, pieces, previewContext } from "../live-markdown";
import { renderMarkdown } from "../markdown-render";
import { mentionChips, mentionPieces, type MentionPeople } from "../mention-chips";
import { namedIn } from "../named";
import type { MemberDTO } from "../types";

const member = (id: string, name: string, kind: "human" | "agent" = "human"): MemberDTO => ({
  id,
  name,
  email: null,
  color: "#5b8def",
  emoji: null,
  role: "member",
  kind,
  listeningAt: null,
});

const people: MentionPeople = {
  members: [
    member("ada", "Ada"),
    member("lovelace", "Ada Lovelace"),
    member("worker", "Code Worker", "agent"),
  ],
  former: [{ id: "old", name: "Old Reviewer", color: "#999999", emoji: null, kind: "human" }],
  me: "ada",
};

const tones = (text: string) =>
  mentionChips(text, people).map((c) => [c.written, c.id, c.tone] as const);

describe("which @Name reads as a chip", () => {
  it("draws a member by the server's own rule, the longest name first", () => {
    const text = "Ask @Ada Lovelace and @Code Worker, not me@Ada.";
    expect(tones(text)).toEqual([
      ["@Ada Lovelace", "lovelace", "member"],
      ["@Code Worker", "worker", "member"],
    ]);
    // A chip means the server counts that person as named, and nobody else.
    expect(new Set(mentionChips(text, people).map((c) => c.id))).toEqual(
      namedIn(text, people.members),
    );
  });

  it("draws me in the accent, somebody who left in grey, and a stranger as words", () => {
    expect(tones("@Ada, @Old Reviewer and @Nobody")).toEqual([
      ["@Ada", "ada", "me"],
      ["@Old Reviewer", "old", "former"],
    ]);
  });

  it("splits a line into its words and its chips, the stored text whole", () => {
    const parts = mentionPieces("Ask @Code Worker now", people);
    expect(parts.map((p) => (typeof p === "string" ? p : p.written)).join("")).toBe(
      "Ask @Code Worker now",
    );
    expect(parts[1]).toMatchObject({ name: "Code Worker", kind: "agent" });
  });

  it("draws a chip in the rendered Markdown, and leaves code as code", () => {
    const html = renderMarkdown(
      "Ask @Code Worker, then `@Code Worker` and [@Ada](https://x.test)\n\n```\n@Ada\n```",
      null,
      null,
      (text) => mentionChips(text, people),
    );
    expect(html.match(/data-mention="/g)).toHaveLength(1);
    expect(html).toContain('data-written="@Code Worker"');
    expect(html).toContain("<code>@Code Worker</code>");
    expect(html).toContain("<code>@Ada\n</code>");
  });

  it("gives a former member the tip that says so", () => {
    const html = renderMarkdown("from @Old Reviewer", null, null, (t) => mentionChips(t, people));
    expect(html).toContain('title="Left the project"');
    expect(html).toContain('data-tone="former"');
  });

  it("draws a chip in the live box on the caret's own line, and none in code", () => {
    const doc = "Ask @Code Worker and `@Ada`";
    const state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [livePreview(), previewContext.of(previewContextFor([], null, () => {}, people))],
    }).update({ effects: focusIs.of(true) }).state;
    const chips = pieces(state).filter((p) => p.kind === "mention");
    expect(chips).toEqual([expect.objectContaining({ from: 4, to: 16 })]);
  });
});
