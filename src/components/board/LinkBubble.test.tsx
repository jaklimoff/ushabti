import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AttachmentDTO } from "@/lib/types";
import { DOUBLE_CLICK_MS } from "@/lib/live-markdown";
import { detailOf, newProject, renderWithBoard, withTask } from "@/test/board";
import { fillBox, liveValue, serving, intoDescription } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A drawn link in a live box carries a bubble with Open and Edit: a mouse
 * that rests on it brings it, and so does a tap, which opens nothing. Edit
 * is how somebody changes the link, which a plain press never lets them.
 */

const FILE = "0a1b2c3d-0000-4000-8000-00000000000f";
const ADDRESS = "https://example.com/docs";
const TEXT = `see [the docs](${ADDRESS}) and TST-2\nor https://example.com/bare\n![plan](/api/attachments/${FILE})\nlast line`;

const byTestId = (id: string) => page.getByTestId(id);
const inBox = (testId: string, selector: string) => [
  ...byTestId(testId).element().querySelectorAll<HTMLElement>(selector),
];
const drawnLink = (testId: string, words: string) => {
  const found = inBox(testId, "[data-lp-open]").find((el) => el.textContent?.includes(words));
  if (!found) throw new Error(`No link in ${testId} reads ${words}.`);
  return found;
};
const bubble = () => document.querySelector<HTMLElement>("[data-testid=link-bubble]");
const bubbleButton = (name: "Open" | "Edit") =>
  [...(bubble()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name)!;

function caret(testId: string): { anchor: number; head: number } {
  const el = byTestId(testId).element() as unknown as {
    cmTile?: {
      root?: { view?: { state: { selection: { main: { anchor: number; head: number } } } } };
    };
  };
  const { anchor, head } = el.cmTile!.root!.view!.state.selection.main;
  return { anchor, head };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waitOpen = () => wait(DOUBLE_CLICK_MS + 150);

/** A finger that lands on the element and lifts where it landed. */
function tap(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  const touch = new Touch({ identifier: 1, target: el, ...at });
  el.dispatchEvent(
    new TouchEvent("touchstart", {
      bubbles: true,
      cancelable: true,
      touches: [touch],
      targetTouches: [touch],
      changedTouches: [touch],
    }),
  );
  const end = new TouchEvent("touchend", {
    bubbles: true,
    cancelable: true,
    touches: [],
    targetTouches: [],
    changedTouches: [touch],
  });
  el.dispatchEvent(end);
  return end;
}

let opened: MockInstance<typeof window.open>;
beforeEach(() => {
  opened = vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(() => {
  opened.mockRestore();
});

async function openPanel() {
  const data = newProject();
  const task = withTask(data, "Links inside", { Status: "Todo" });
  withTask(data, "The other one", { Status: "Todo" });
  const server = serving(data);
  const pdf: AttachmentDTO = {
    id: FILE,
    taskId: task.id,
    uploaderId: null,
    name: "plan.pdf",
    mime: "application/pdf",
    size: 2048,
    width: null,
    height: null,
    createdAt: new Date().toISOString(),
    removedAt: null,
    url: `/api/attachments/${FILE}`,
  };
  const drawn = await renderWithBoard(<BoardShell initialTask={task.key} />, data, (sent) => {
    if (sent.method === "GET" && sent.path === `/api/tasks/${task.id}`) {
      return { body: { task: detailOf(server.taskOf(task.id)!, { attachments: [pdf] }) } };
    }
    return server.answer(sent);
  });
  return { ...drawn, ...server, task };
}

async function description() {
  const opened = await openPanel();
  await intoDescription();
  await fillBox(TEXT);
  await expect.poll(() => inBox("live-editor", "[data-lp-open]").length).toBe(4);
  return opened;
}

async function hoverLink(words: string, testId = "live-editor") {
  await userEvent.hover(drawnLink(testId, words));
  await expect.poll(bubble).not.toBe(null);
}

describe("The bubble of a link in a live box", () => {
  test("comes on a task key, a link, a bare address and a file, with Open and Edit", async () => {
    await description();
    for (const words of ["the docs", "TST-2", "example.com/bare", "plan.pdf"]) {
      await hoverLink(words);
      const names = [...bubble()!.querySelectorAll("button")].map((b) => b.textContent);
      expect(names).toEqual(["Open", "Edit"]);
      // Off the link and the bubble, it goes.
      await userEvent.hover(inBox("live-editor", ".cm-line")[3]);
      await expect.poll(bubble).toBe(null);
    }
  });

  test("Edit puts the caret at the end of the address, and the line shows its source", async () => {
    await description();
    await hoverLink("the docs");
    await userEvent.click(bubbleButton("Edit"));
    expect(caret("live-editor").head).toBe(TEXT.indexOf(ADDRESS) + ADDRESS.length);
    await expect.poll(() => inBox("live-editor", ".cm-line")[0].textContent).toContain(ADDRESS);
    expect(bubble()).toBe(null);
    await waitOpen();
    expect(opened).not.toHaveBeenCalled();
    // The next key goes into the address.
    await userEvent.keyboard("/more");
    expect(liveValue("live-editor")).toContain(`${ADDRESS}/more)`);
  });

  test("Edit on a key puts the caret after the key", async () => {
    await description();
    await hoverLink("TST-2");
    await userEvent.click(bubbleButton("Edit"));
    expect(caret("live-editor").head).toBe(TEXT.indexOf("TST-2") + "TST-2".length);
    await expect.poll(() => inBox("live-editor", ".cm-line")[0].textContent).toContain("](");
  });

  test("Open opens a link outside and a key in the panel", async () => {
    await description();
    await hoverLink("the docs");
    await userEvent.click(bubbleButton("Open"));
    expect(opened).toHaveBeenCalledWith(ADDRESS, "_blank", "noopener,noreferrer");
    expect(bubble()).toBe(null);

    await hoverLink("TST-2");
    await userEvent.click(bubbleButton("Open"));
    await expect.element(byTestId("task-title")).toHaveTextContent("The other one");
    expect(opened).toHaveBeenCalledTimes(1);
  });

  test("a tap shows the bubble and opens nothing; Open in it opens", async () => {
    await description();
    const before = caret("live-editor");
    const end = tap(drawnLink("live-editor", "TST-2"));
    expect(end.defaultPrevented).toBe(true);
    await expect.poll(bubble).not.toBe(null);
    await waitOpen();
    expect(opened).not.toHaveBeenCalled();
    await expect.element(byTestId("task-title")).toHaveTextContent("Links inside");
    expect(caret("live-editor")).toEqual(before);

    tap(drawnLink("live-editor", "the docs"));
    await waitOpen();
    expect(opened).not.toHaveBeenCalled();
    bubbleButton("Open").click();
    expect(opened).toHaveBeenCalledWith(ADDRESS, "_blank", "noopener,noreferrer");
  });

  test("Escape, a key typed, a scroll and a blur take it away", async () => {
    await description();
    const box = byTestId("live-editor").element() as HTMLElement;

    await hoverLink("the docs");
    await userEvent.keyboard("{Escape}");
    await expect.poll(bubble).toBe(null);
    // Escape went to the bubble alone: the panel is still open.
    await expect.element(byTestId("task-title")).toHaveTextContent("Links inside");

    await hoverLink("example.com/bare");
    await userEvent.keyboard("x");
    await expect.poll(bubble).toBe(null);

    await hoverLink("the docs");
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("scroll"));
    await expect.poll(bubble).toBe(null);

    await hoverLink("the docs");
    box.blur();
    await expect.poll(bubble).toBe(null);
  });

  test("Tab reaches Open and Edit, and Enter on Edit edits", async () => {
    await description();
    await hoverLink("the docs");
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(bubbleButton("Open"));
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(bubbleButton("Edit"));
    await userEvent.keyboard("{Enter}");
    expect(caret("live-editor").head).toBe(TEXT.indexOf(ADDRESS) + ADDRESS.length);
    expect(byTestId("live-editor").element().contains(document.activeElement)).toBe(true);
  });

  test("a plain click on the link still opens it", async () => {
    await description();
    await userEvent.click(drawnLink("live-editor", "the docs"));
    await waitOpen();
    expect(opened).toHaveBeenCalledWith(ADDRESS, "_blank", "noopener,noreferrer");
  });

  test("the comment composer shows the same bubble", async () => {
    await openPanel();
    await fillBox("ask TST-2 about it\nlast", "comment-box");
    await expect.poll(() => inBox("comment-box", "[data-lp-open]").length).toBe(1);
    await hoverLink("TST-2", "comment-box");
    await userEvent.click(bubbleButton("Edit"));
    expect(caret("comment-box").head).toBe("ask TST-2".length);
    await expect
      .poll(() => inBox("comment-box", ".cm-line")[0].querySelector("[data-lp-open]"))
      .toBe(null);
  });
});
