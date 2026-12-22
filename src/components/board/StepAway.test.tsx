import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { newProject, renderWithBoard, withTask, type Sent } from "@/test/board";
import { fillBox, intoDescription, serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * Back, Forward and a press that opens another task take the panel's boxes
 * away with the focus still in them. A removed box raises no blur, and a
 * step inside the app raises no `pagehide`, so the words were lost. Now the
 * box is blurred first, and saves as its blur would.
 */

const TASK = /^\/api\/tasks\/[0-9a-f-]+$/;
const ITEM = /^\/api\/checklist\/[0-9a-f-]+$/;
const CHECKLIST = /^\/api\/tasks\/[0-9a-f-]+\/checklist$/;
const NEW_TASK = /^\/api\/projects\/[0-9a-f-]+\/tasks$/;
const byTestId = (id: string) => page.getByTestId(id);
const card = (title: string) => byTestId("card").filter({ hasText: title });
const title = () => byTestId("task-title");

/** Back, as the browser takes it: the address moves, then `popstate`. */
function stepTo(projectId: string, key: string) {
  history.pushState(null, "", `/p/${projectId}?task=${key}`);
  history.replaceState(null, "", `/p/${projectId}?task=${key}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

async function twoTasks(hold?: (sent: Sent) => Promise<void> | undefined) {
  const data = newProject();
  const first = withTask(data, "Typed on this one", { Status: "Todo" });
  const next = withTask(data, "Open this next", { Status: "Todo" });
  const server = serving(data);
  const drawn = await renderWithBoard(<BoardShell initialTask={first.key} />, data, server.answer, {
    hold,
  });
  await expect.element(title()).toHaveTextContent("Typed on this one");
  return { ...drawn, ...server, data, first, next };
}

describe("A step away keeps what the panel was typing", () => {
  test("Back saves the description", async () => {
    const { sent, data, first, next } = await twoTasks();
    await intoDescription();
    await fillBox("Typed and stepped away.");
    stepTo(data.project.id, next.key);
    await expect.element(title()).toHaveTextContent("Open this next");
    await expect.poll(() => sent("PATCH", TASK).length).toBe(1);
    const [save] = sent("PATCH", TASK);
    expect(save.path).toBe(`/api/tasks/${first.id}`);
    expect(save.body).toMatchObject({
      description: "Typed and stepped away.",
      baseDescription: "",
    });
  });

  test("a press on a card's parent line saves the description", async () => {
    const data = newProject();
    const parent = withTask(data, "The parent", { Status: "Todo" });
    const part = withTask(data, "The part", { Status: "Todo" });
    part.parentId = parent.id;
    const server = serving(data);
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={part.key} />,
      data,
      server.answer,
    );
    await expect.element(title()).toHaveTextContent("The part");
    await intoDescription();
    await fillBox("Typed, then the parent.");

    /* The line keeps the focus where it is, so the box is still focused
       when the panel changes task. */
    await card("The part").getByTestId("card-parent").click();
    await expect.element(title()).toHaveTextContent("The parent");
    await expect.poll(() => sent("PATCH", TASK).length).toBe(1);
    const [save] = sent("PATCH", TASK);
    expect(save.path).toBe(`/api/tasks/${part.id}`);
    expect(save.body).toMatchObject({ description: "Typed, then the parent." });
  });

  test("Escape and then Back saves nothing", async () => {
    const { sent, data, next } = await twoTasks();
    await intoDescription();
    await fillBox("Thrown away.");
    await userEvent.keyboard("{Escape}");
    await title().fill("A title thrown away");
    await userEvent.keyboard("{Escape}");
    stepTo(data.project.id, next.key);
    await expect.element(title()).toHaveTextContent("Open this next");
    await new Promise((r) => setTimeout(r, 100));
    expect(sent("PATCH", TASK)).toEqual([]);
  });

  test("Back saves an edited checklist item, and adds no new one", async () => {
    const { sent, data, first, next, item, ring } = await twoTasks();
    item(first, "First step");
    ring();
    await page.getByText("First step").click();
    await expect.poll(() => (document.activeElement as HTMLInputElement).value).toBe("First step");
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}Second step");
    stepTo(data.project.id, next.key);
    await expect.element(title()).toHaveTextContent("Open this next");
    await expect.poll(() => sent("PATCH", ITEM).length).toBe(1);
    expect(sent("PATCH", ITEM)[0].body).toEqual({ text: "Second step", baseText: "First step" });

    await page.getByRole("button", { name: "Add item" }).click();
    await userEvent.keyboard("Never added");
    stepTo(data.project.id, first.key);
    await expect.element(title()).toHaveTextContent("Typed on this one");
    await new Promise((r) => setTimeout(r, 100));
    expect(sent("POST", CHECKLIST)).toEqual([]);
  });
});

describe("An answer for a panel that moved on changes nothing", () => {
  test("a task made by leaving the composer does not replace the card that was pressed", async () => {
    let release = () => {};
    const made = new Promise<void>((r) => (release = r));
    const data = newProject();
    withTask(data, "Pressed after", { Status: "Todo" });
    const server = serving(data);
    const { sent } = await renderWithBoard(<BoardShell initialTask={null} />, data, server.answer, {
      hold: (s) => (s.method === "POST" && NEW_TASK.test(s.path) ? made : undefined),
    });

    await page.getByRole("button", { name: "Add a task to Todo" }).first().click();
    await page.getByPlaceholder("What needs doing?").fill("Made on the way out");
    // The press blurs the composer, which makes the task, and opens the card.
    await card("Pressed after").click();
    await expect.element(title()).toHaveTextContent("Pressed after");
    await expect.poll(() => sent("POST", NEW_TASK).length).toBe(1);

    release();
    await expect.element(card("Made on the way out")).toBeVisible();
    await new Promise((r) => setTimeout(r, 100));
    await expect.element(title()).toHaveTextContent("Pressed after");
  });

  test("a 404 for a closed panel leaves the next panel open", async () => {
    const data = newProject();
    const first = withTask(data, "Closed first", { Status: "Todo" });
    withTask(data, "Opened next", { Status: "Todo" });
    const server = serving(data);
    let release = () => {};
    const slow = new Promise<void>((r) => (release = r));
    let gone = false;
    const firstRead = (s: Sent) => s.method === "GET" && s.path === `/api/tasks/${first.id}`;
    await renderWithBoard(
      <BoardShell initialTask={null} />,
      data,
      (s) =>
        gone && firstRead(s) ? { status: 404, body: { error: "Not found" } } : server.answer(s),
      { hold: (s) => (firstRead(s) && !gone ? slow : undefined) },
    );

    await card("Closed first").click();
    await expect.element(title()).toHaveTextContent("Closed first");
    await page.getByRole("button", { name: "Close task" }).click();
    await expect.element(byTestId("task-panel")).not.toBeInTheDocument();
    await card("Opened next").click();
    await expect.element(title()).toHaveTextContent("Opened next");

    // The read of the closed panel answers now: the task is not there.
    gone = true;
    release();
    await new Promise((r) => setTimeout(r, 200));
    await expect.element(byTestId("task-panel")).toBeVisible();
    await expect.element(title()).toHaveTextContent("Opened next");
    await expect.element(page.getByText("This task could not be read")).not.toBeInTheDocument();
  });
});
