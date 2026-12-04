import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { newProject, renderWithBoard, withAgent, withTask } from "@/test/board";
import { intoDescription, liveValue, serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A member a text names with `@Name` reads as a chip with their face, on a
 * card, in the panel title, in the description and in the live box. The
 * stored words stay `@Name`.
 */

const AGENT = "Night Builder";
const byTestId = (id: string) => page.getByTestId(id);
const chipsIn = (el: Element) => [...el.querySelectorAll<HTMLElement>("[data-mention]")];

type View = {
  state: { doc: { toString(): string }; selection: { main: { from: number; to: number } } };
};
const viewOf = (testId: string) =>
  (byTestId(testId).element() as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
const selection = (testId: string) => {
  const { from, to } = viewOf(testId).state.selection.main;
  return [from, to];
};

async function openTask(title: string, description: string) {
  const data = newProject();
  withAgent(data, AGENT);
  data.former.push({
    id: "old",
    name: "Old Reviewer",
    color: "#999999",
    emoji: null,
    kind: "human",
  });
  const task = withTask(data, title, { Status: "Todo" });
  task.description = description;
  const server = serving(data);
  await renderWithBoard(<BoardShell initialTask={task.key} />, data, server.answer);
  await expect.element(byTestId("task-title")).toBeInTheDocument();
  return { data, task };
}

describe("A name after @ reads as a chip", () => {
  test("a card, the panel title and the description draw one chip per member", async () => {
    await openTask(
      `Ask @${AGENT} to rerun it`,
      `@${AGENT}, @Ada Tester, @Old Reviewer, @Nobody and \`@${AGENT}\``,
    );
    const card = byTestId("card").first().element();
    await expect.poll(() => chipsIn(card).map((c) => c.dataset.written)).toEqual([`@${AGENT}`]);
    // The agent wears its ◆, and the chip names it without the @.
    expect(chipsIn(card)[0].textContent).toBe(`◆${AGENT}`);

    const title = byTestId("task-title").element();
    await expect.poll(() => chipsIn(title).length).toBe(1);
    expect(liveValue("task-title")).toBe(`Ask @${AGENT} to rerun it`);

    await intoDescription();
    const box = byTestId("live-editor").element();
    await expect
      .poll(() => chipsIn(box).map((c) => [c.dataset.written, c.dataset.tone, c.title]))
      .toEqual([
        [`@${AGENT}`, "member", AGENT],
        ["@Ada Tester", "me", "Ada Tester"],
        ["@Old Reviewer", "former", "Left the project"],
      ]);
    // A name in code stays code, and a name nobody has stays words.
    expect(box.querySelector(".cm-lp-code")?.textContent).toBe(`@${AGENT}`);
  });

  test("a chip in the box is one character to the caret, and two Backspaces take it", async () => {
    await openTask("Plain", "");
    await intoDescription();
    await userEvent.keyboard(`Over to @${AGENT}`);
    const box = byTestId("live-editor").element();
    await expect.poll(() => chipsIn(box).length).toBe(1);
    const end = "Over to ".length + AGENT.length + 1;

    // The arrows step over the chip whole.
    await userEvent.keyboard("{ArrowLeft}");
    expect(selection("live-editor")).toEqual([8, 8]);
    await userEvent.keyboard("{ArrowRight}");
    expect(selection("live-editor")).toEqual([end, end]);

    // The first Backspace marks the whole chip; the next takes the whole name.
    await userEvent.keyboard("{Backspace}");
    expect(selection("live-editor")).toEqual([8, end]);
    expect(liveValue("live-editor")).toBe(`Over to @${AGENT}`);
    await userEvent.keyboard("{Backspace}");
    expect(liveValue("live-editor")).toBe("Over to ");
  });

  test("a copy of a drawn chip carries @Name", async () => {
    await openTask(`Ask @${AGENT} now`, "");
    const card = byTestId("card-title").first().element();
    await expect.poll(() => chipsIn(card).length).toBe(1);
    const range = document.createRange();
    range.selectNodeContents(card);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    const copied = new DataTransfer();
    card.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData: copied }));
    expect(copied.getData("text/plain")).toBe(`Ask @${AGENT} now`);
  });
});
