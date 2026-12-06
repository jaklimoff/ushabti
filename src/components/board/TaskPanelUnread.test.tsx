import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { BoardData, TaskDTO } from "@/lib/types";
import { newProject, renderWithBoard, withTask, type Answer } from "@/test/board";
import { fillBox, liveValue, serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A read of the open task that fails for any reason but a task that is gone
 * keeps the panel: a blip must not shut what somebody is reading, or throw
 * away what they are typing (USH-565).
 */

const byTestId = (id: string) => page.getByTestId(id);

/** The element's words hold `text`. `toHaveTextContent` asks for all of them. */
const says = (id: string, text: string) =>
  expect.poll(() => byTestId(id).query()?.textContent ?? "").toContain(text);

/** The server, with the read of one task answering `failing` while it is set. */
async function draw(data: BoardData, task: TaskDTO, failFirst: number | null = null) {
  const server = serving(data);
  let failing: number | null = failFirst;
  /* The address a link to the task opens on. */
  window.history.replaceState(null, "", `?task=${task.key}`);
  const answer: Answer = (sent) => {
    if (failing != null && sent.method === "GET" && sent.path === `/api/tasks/${task.id}`)
      return { status: failing, body: { error: "Something broke." } };
    return server.answer(sent);
  };
  const drawn = await renderWithBoard(<BoardShell initialTask={task.key} />, data, answer);
  await expect.element(byTestId("task-panel")).toBeVisible();
  const reads = () => drawn.sent("GET").filter((r) => r.path === `/api/tasks/${task.id}`).length;
  return {
    ...drawn,
    reads,
    fail: (status: number | null) => (failing = status),
  };
}

describe("A failed read of the open task", () => {
  afterEach(() => window.history.replaceState(null, "", window.location.pathname));

  test("a 500 on a later read keeps the panel and what was typed, says so, and reads again", async () => {
    const data = newProject();
    const task = withTask(data, "Read me again", { Status: "Todo" });
    const { ring, reads, fail } = await draw(data, task);
    await expect.element(byTestId("comment-box")).toBeInTheDocument();

    const note = "Half a note that must survive.";
    await fillBox(note, "comment-box");

    fail(500);
    const before = reads();
    ring(task.id);
    await expect.poll(reads).toBeGreaterThan(before);
    await says("toast", "This task could not be read.");
    await expect.element(byTestId("task-panel")).toBeVisible();
    expect(new URL(window.location.href).searchParams.get("task")).toBe(task.key);
    expect(liveValue("comment-box")).toBe(note);

    // It asks again on its own, and the read that works lands with no word.
    fail(null);
    await expect.poll(() => reads(), { timeout: 5000 }).toBeGreaterThan(before + 1);
    await expect.element(byTestId("task-panel")).toBeVisible();
    expect(liveValue("comment-box")).toBe(note);
  });

  test("a fetch that never reached the server keeps the panel open too", async () => {
    const data = newProject();
    const task = withTask(data, "Slow server", { Status: "Todo" });
    const { ring, fail } = await draw(data, task);
    await expect.element(byTestId("comment-box")).toBeInTheDocument();

    // No status a server sends: the fetch itself throws, as offline or a timeout does.
    fail(0);
    ring(task.id);
    await says("toast", "This task could not be read.");
    await expect.element(byTestId("task-panel")).toBeVisible();
  });

  test("a 404 shuts the panel and takes the task out of the address", async () => {
    const data = newProject();
    const task = withTask(data, "Deleted elsewhere", { Status: "Todo" });
    const { ring, fail } = await draw(data, task);
    await expect.element(byTestId("comment-box")).toBeInTheDocument();

    expect(new URL(window.location.href).searchParams.get("task")).toBe(task.key);
    fail(404);
    ring(task.id);
    await expect.element(byTestId("task-panel")).not.toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get("task")).toBeNull();
  });

  test("a first read that fails says so and offers to try again", async () => {
    const data = newProject();
    const task = withTask(data, "Never read", { Status: "Todo" });
    const { reads, fail } = await draw(data, task, 503);

    await says("panel-unread", "This task could not be loaded.");
    await expect.element(byTestId("task-title")).toHaveTextContent("Never read");
    expect(new URL(window.location.href).searchParams.get("task")).toBe(task.key);

    fail(null);
    const before = reads();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(reads).toBe(before + 1);
    await expect.element(byTestId("panel-unread")).not.toBeInTheDocument();
    await expect.element(byTestId("comment-box")).toBeInTheDocument();
  });
});
