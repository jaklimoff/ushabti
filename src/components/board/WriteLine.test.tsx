import { byTestId } from "@/test/locate";
import { describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { newProject, optionOf, renderWithBoard, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * A quick second edit, and an edit right before the panel or the tab goes.
 * The writes of one task go out one at a time, so the server keeps the last
 * pick the screen shows. A read of the panel answered after it closed still
 * brings the card its counts, because the tab skips its own echo.
 */

const VALUE = /^\/api\/tasks\/[0-9a-f-]+\/values\/[0-9a-f-]+$/;
const ITEM = /^\/api\/checklist\/[0-9a-f-]+$/;
const TASK = /^\/api\/tasks\/[0-9a-f-]+$/;

const card = (title: string) => byTestId("card").filter({ hasText: title });
const field = (name: string) =>
  page.elementLocator(
    document.querySelector(`[data-testid="task-panel"] [data-property="${name}"]`)!,
  );
/** What a card says. Its count chip reads as "1/2". */
const says = (title: string) => () => card(title).element().textContent ?? "";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A request the test lets go by hand. */
function gate() {
  let open = () => {};
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open: () => open() };
}

describe("The writes of one task go one at a time", () => {
  test("a second pick goes out after the first is answered, and the server keeps it", async () => {
    const data = newProject();
    const task = withTask(data, "Pick twice", { Status: "Todo" });
    const server = serving(data);
    const first = gate();
    let values = 0;
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={task.key} />,
      data,
      server.answer,
      {
        hold: ({ method, path }) =>
          method === "PUT" && VALUE.test(path) && ++values === 1 ? first.shut : undefined,
      },
    );
    await expect.element(byTestId("task-panel")).toBeVisible();
    const priority = data.properties.find((p) => p.name === "Priority")!.id;

    await field("Priority").getByRole("button", { name: "High" }).click();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    await field("Priority").getByRole("button", { name: "Urgent" }).click();
    // The screen shows the second pick at once, and the write waits.
    await expect
      .element(field("Priority").getByRole("button", { name: "Urgent" }))
      .toHaveAttribute("aria-pressed", "true");
    await wait(300);
    expect(sent("PUT", VALUE)).toHaveLength(1);

    first.open();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(2);
    expect(sent("PUT", VALUE).map((r) => r.body)).toEqual([
      { value: optionOf(data, "Priority", "High") },
      { value: optionOf(data, "Priority", "Urgent") },
    ]);
    await expect
      .poll(() => server.taskOf(task.id)!.values[priority])
      .toBe(optionOf(data, "Priority", "Urgent"));
  });

  test("a pick that waits goes out once with keepalive when the tab closes", async () => {
    const data = newProject();
    const task = withTask(data, "Close on a pick", { Status: "Todo" });
    const server = serving(data);
    const first = gate();
    let values = 0;
    const kept: { body: unknown; keepalive: boolean }[] = [];
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={task.key} />,
      data,
      server.answer,
      {
        hold: ({ method, path }) =>
          method === "PUT" && VALUE.test(path) && ++values === 1 ? first.shut : undefined,
      },
    );
    const fetched = globalThis.fetch;
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), location.origin).pathname;
      if (init?.method === "PUT" && VALUE.test(path))
        kept.push({ body: JSON.parse(String(init.body)), keepalive: !!init.keepalive });
      return fetched(input, init);
    };
    await expect.element(byTestId("task-panel")).toBeVisible();

    await field("Priority").getByRole("button", { name: "High" }).click();
    await expect.poll(() => sent("PUT", VALUE).length).toBe(1);
    await field("Priority").getByRole("button", { name: "Urgent" }).click();
    await wait(100);

    // A page kept for the back button is hidden, shown and hidden again.
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    await expect.poll(() => sent("PUT", VALUE).length).toBe(2);
    expect(kept).toEqual([
      { body: { value: optionOf(data, "Priority", "High") }, keepalive: false },
      { body: { value: optionOf(data, "Priority", "Urgent") }, keepalive: true },
    ]);

    // The first answer comes, and the pick that went with the tab is not sent again.
    first.open();
    await wait(300);
    expect(sent("PUT", VALUE)).toHaveLength(2);
  });
});

describe("A count reaches the card although the panel went", () => {
  async function drawn() {
    const data = newProject();
    const task = withTask(data, "Counting task", { Status: "Todo" });
    const other = withTask(data, "Other task", { Status: "Todo" });
    const server = serving(data);
    server.item(task, "First thing");
    server.item(task, "Second thing");
    data.tasks.find((t) => t.id === task.id)!.checklistTotal = 2;
    server.taskOf(task.id)!.checklistTotal = 2;
    const read = gate();
    let holding = false;
    const drawing = await renderWithBoard(
      <BoardShell initialTask={task.key} />,
      data,
      server.answer,
      {
        hold: ({ method, path }) =>
          holding && method === "GET" && path === `/api/tasks/${task.id}` ? read.shut : undefined,
      },
    );
    await expect.element(byTestId("task-panel")).toBeVisible();
    await expect.poll(says("Counting task")).toContain("0/2");
    holding = true;
    await byTestId("task-panel").getByRole("button", { name: "Mark as done" }).first().click();
    await expect.poll(() => drawing.sent("PATCH", ITEM).length).toBe(1);
    const reads = () => drawing.sent("GET", TASK).filter((r) => r.path.endsWith(task.id)).length;
    await expect.poll(reads).toBe(2);
    return { ...drawing, read, other };
  }

  test("a tick and a close at once leave 1/2 on the card", async () => {
    const { read } = await drawn();
    await page.getByRole("button", { name: "Close task" }).click();
    await expect.element(byTestId("task-panel")).not.toBeInTheDocument();

    read.open();
    await expect.poll(says("Counting task")).toContain("1/2");
    // The late read opens nothing and says nothing.
    await wait(200);
    expect(byTestId("task-panel").elements()).toHaveLength(0);
    expect(byTestId("toast").elements()).toHaveLength(0);
  });

  test("a tick and another task opened at once leave 1/2 on the first card", async () => {
    const { read, sent } = await drawn();
    const boards = () => sent("GET", /\/board$/).length;
    await card("Other task").click();
    await expect.element(byTestId("task-title")).toHaveTextContent("Other task");
    const before = boards();

    read.open();
    await expect.poll(says("Counting task")).toContain("1/2");
    await expect.element(byTestId("task-title")).toHaveTextContent("Other task");
    // The count came with the late read, which asks no board read of its own.
    await wait(200);
    expect(boards()).toBe(before);
  });
});
