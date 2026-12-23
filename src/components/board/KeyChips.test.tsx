import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ME, optionOf, newProject, propertyOf, renderWithBoard, withTask } from "@/test/board";
import { liveValue, serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A key of a task the board knows reads as a chip with the task's title:
 * in the live box away from the caret, in a comment and in the palette's
 * pane. On the caret's line it is the key as it was written.
 */

const LONG = `A title long enough to be cut ${"and then some more words ".repeat(8)}end`;
const TEXT = [
  "Related: TST-2",
  "Comes after TST-3, which is over",
  "Replaces TST-9",
  "Plain TST-4, cut TST-5",
  "Stays words: TST-99, `TST-2` and [the link](/TST-2)",
  "last line",
].join("\n");

const byTestId = (id: string) => page.getByTestId(id);
const chipsIn = (testId: string) => [
  ...byTestId(testId).element().querySelectorAll<HTMLElement>("[data-key-chip]"),
];
const chipOf = (testId: string, key: string) => {
  const chip = chipsIn(testId).find((el) => el.getAttribute("data-task-key") === key);
  if (!chip) throw new Error(`No chip for ${key} in ${testId}.`);
  return chip;
};
const part = (chip: HTMLElement, name: string) => chip.querySelector<HTMLElement>(`[data-${name}]`);
const bubble = () => document.querySelector<HTMLElement>("[data-testid=link-bubble]");
const bubbleButton = (name: "Open" | "Edit") =>
  [...(bubble()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name)!;

function caret(testId: string): number {
  const el = byTestId(testId).element() as unknown as {
    cmTile?: { root?: { view?: { state: { selection: { main: { head: number } } } } } };
  };
  return el.cmTile!.root!.view!.state.selection.main.head;
}

let opened: MockInstance<typeof window.open>;
beforeEach(() => {
  opened = vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(() => {
  opened.mockRestore();
});

async function draw(where: "panel" | "board" = "panel") {
  const data = newProject();
  const status = propertyOf(data, "Status");
  data.project.doneWhen = { propertyId: status.id, optionIds: [optionOf(data, "Status", "Done")] };
  const host = withTask(data, "The host task", { Status: "Todo" });
  host.description = TEXT;
  const open = withTask(data, "New folder is not obvious", { Status: "Todo", Priority: "Urgent" });
  withTask(data, "Sign-up asks for the name last", { Status: "Done", Priority: "High" });
  withTask(data, "No colour at all");
  withTask(data, LONG, { Priority: "Medium" });
  data.archived.push({
    id: "00000000-0000-4000-8000-999999999999",
    number: 9,
    key: "TST-9",
    title: "Onboarding with five questions",
    position: "a0000009",
    archivedAt: "2026-10-07T09:00:00.000Z",
    shippedIn: null,
  });
  const server = serving(data);
  server.comment(host, "As TST-2 says, and TST-3 and TST-9 too");
  const drawn = await renderWithBoard(
    <BoardShell initialTask={where === "panel" ? host.key : null} />,
    data,
    server.answer,
  );
  return { ...drawn, ...server, host, open };
}

/** The comment names three keys; the description five a chip draws. */
async function chipsDrawn(testId: "live-editor" | "comment-markdown") {
  await expect.poll(() => chipsIn(testId).length).toBe(testId === "comment-markdown" ? 3 : 5);
}

describe("A task key as a chip", () => {
  test("draws the card's square, the key and the title, and each state", async () => {
    await draw();
    await chipsDrawn("live-editor");
    const keys = chipsIn("live-editor").map((c) => c.getAttribute("data-task-key"));
    expect(keys).toEqual(["TST-2", "TST-3", "TST-9", "TST-4", "TST-5"]);

    const open = chipOf("live-editor", "TST-2");
    expect(open.getAttribute("data-key-chip")).toBe("open");
    expect(part(open, "key-code")!.textContent).toBe("TST-2");
    expect(part(open, "key-title")!.textContent).toBe("New folder is not obvious");
    // Priority Urgent is the colour the card leads with.
    expect(getComputedStyle(part(open, "key-square")!).backgroundColor).toBe("rgb(224, 87, 77)");
    expect(getComputedStyle(part(open, "key-title")!).textDecorationLine).toBe("none");
    expect(getComputedStyle(open).borderTopLeftRadius).toBe("6px");

    const over = chipOf("live-editor", "TST-3");
    expect(over.getAttribute("data-key-chip")).toBe("over");
    const struck = getComputedStyle(part(over, "key-title")!);
    expect(struck.textDecorationLine).toBe("line-through");
    expect(struck.color).toBe(getComputedStyle(part(over, "key-code")!).color);
    expect(getComputedStyle(part(over, "key-square")!).opacity).toBe("0.5");

    const archived = chipOf("live-editor", "TST-9");
    expect(archived.getAttribute("data-key-chip")).toBe("archived");
    expect(part(archived, "key-archived")!.textContent).toBe("archived");
    expect(getComputedStyle(part(archived, "key-title")!).textDecorationLine).toBe("none");

    // A card that wears no colour draws no square.
    expect(part(chipOf("live-editor", "TST-4"), "key-square")).toBe(null);
    expect(part(chipOf("live-editor", "TST-2"), "key-square")).not.toBe(null);

    // An unknown key, a key in code and a key in a link stay words.
    const last = byTestId("live-editor").element().querySelectorAll(".cm-line")[4];
    expect(last.querySelector("[data-key-chip]")).toBe(null);
    expect(last.textContent).toContain("TST-99");
    expect(last.textContent).toContain("TST-2");
  });

  test("cuts a long title at 300 px, and the tooltip holds the whole of it", async () => {
    await draw();
    await chipsDrawn("live-editor");
    const chip = chipOf("live-editor", "TST-5");
    const title = part(chip, "key-title")!;
    expect(title.getBoundingClientRect().width).toBeLessThanOrEqual(300);
    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
    expect(getComputedStyle(title).textOverflow).toBe("ellipsis");
    expect(chip.title).toBe(`TST-5 ${LONG}`);
    expect(chipOf("live-editor", "TST-9").title).toBe(
      "TST-9 Onboarding with five questions (archived)",
    );
  });

  test("keeps the line's height", async () => {
    await draw();
    await chipsDrawn("live-editor");
    const lines = byTestId("live-editor").element().querySelectorAll<HTMLElement>(".cm-line");
    // "Related: TST-2" holds a chip; "last line" holds none.
    expect(lines[0].getBoundingClientRect().height).toBe(lines[5].getBoundingClientRect().height);
  });

  test("on the caret's line the key is plain words that can be typed into", async () => {
    await draw();
    await chipsDrawn("live-editor");
    await userEvent.hover(chipOf("live-editor", "TST-2"));
    await expect.poll(bubble).not.toBe(null);
    await userEvent.click(bubbleButton("Edit"));
    expect(caret("live-editor")).toBe(TEXT.indexOf("TST-2") + "TST-2".length);
    const first = () => byTestId("live-editor").element().querySelectorAll(".cm-line")[0];
    await expect.poll(() => first().querySelector("[data-key-chip]")).toBe(null);
    expect(first().querySelector(".cm-lp-link")?.textContent).toBe("TST-2");
    // The other lines keep their chips.
    expect(chipsIn("live-editor").length).toBe(4);
    await userEvent.keyboard("1");
    expect(liveValue("live-editor").split("\n")[0]).toBe("Related: TST-21");
  });

  /* From e2e/key-chips.spec.ts: hover rings it in the accent. */
  test("a hover rings the chip in the accent", async () => {
    await draw();
    await chipsDrawn("live-editor");
    const over = chipOf("live-editor", "TST-3");
    expect(getComputedStyle(over).boxShadow).not.toMatch(/rgba\(63, 176, 200, 0\.55\)/);
    await userEvent.hover(over);
    await expect
      .poll(() => getComputedStyle(over).boxShadow)
      .toMatch(/rgba\(63, 176, 200, 0\.55\)/);
    await expect.poll(bubble).not.toBe(null);
  });

  test("Open of the bubble on a chip opens the task", async () => {
    await draw();
    await chipsDrawn("live-editor");
    await userEvent.hover(chipOf("live-editor", "TST-2"));
    await expect.poll(bubble).not.toBe(null);
    expect([...bubble()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Open",
      "Edit",
    ]);
    await userEvent.click(bubbleButton("Open"));
    await expect.element(byTestId("task-title")).toHaveTextContent("New folder is not obvious");
    expect(opened).not.toHaveBeenCalled();
  });

  test("draws the same chip in a comment, and a press on it opens the task", async () => {
    await draw();
    await chipsDrawn("comment-markdown");
    const open = chipOf("comment-markdown", "TST-2");
    expect(open.tagName).toBe("A");
    expect(part(open, "key-title")!.textContent).toBe("New folder is not obvious");
    expect(getComputedStyle(part(open, "key-square")!).backgroundColor).toBe("rgb(224, 87, 77)");
    expect(getComputedStyle(open).textDecorationLine).toBe("none");
    expect(chipOf("comment-markdown", "TST-3").getAttribute("data-key-chip")).toBe("over");
    expect(
      getComputedStyle(part(chipOf("comment-markdown", "TST-3"), "key-title")!).textDecorationLine,
    ).toBe("line-through");
    expect(chipOf("comment-markdown", "TST-9").getAttribute("data-key-chip")).toBe("archived");
    await userEvent.click(part(open, "key-title")!);
    await expect.element(byTestId("task-title")).toHaveTextContent("New folder is not obvious");
  });

  test("renaming a task draws its chips again, in the box and in a comment", async () => {
    const { wrote, open, ring } = await draw();
    await chipsDrawn("live-editor");
    await chipsDrawn("comment-markdown");
    wrote(open, { title: "A new folder says what it is" }, { ...ME, kind: "human" });
    ring();
    await expect
      .poll(() => part(chipOf("live-editor", "TST-2"), "key-title")!.textContent)
      .toBe("A new folder says what it is");
    await expect
      .poll(() => part(chipOf("comment-markdown", "TST-2"), "key-title")!.textContent)
      .toBe("A new folder says what it is");
  });

  test("draws the same chip in the palette's pane", async () => {
    await draw("board");
    await byTestId("search-button").click();
    await byTestId("search-box").fill("host");
    await expect.element(byTestId("search-pane")).toHaveAttribute("data-task", "TST-1");
    await expect.poll(() => chipsIn("search-pane").length).toBe(5);
    const open = chipOf("search-pane", "TST-2");
    expect(part(open, "key-title")!.textContent).toBe("New folder is not obvious");
    expect(getComputedStyle(part(open, "key-square")!).backgroundColor).toBe("rgb(224, 87, 77)");
    expect(chipOf("search-pane", "TST-3").getAttribute("data-key-chip")).toBe("over");
    expect(part(chipOf("search-pane", "TST-9"), "key-archived")!.textContent).toBe("archived");
    expect(part(chipOf("search-pane", "TST-4"), "key-square")).toBe(null);
  });
});
