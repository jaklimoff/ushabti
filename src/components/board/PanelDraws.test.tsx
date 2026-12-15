import { beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { newProject, renderWithBoard, withPerson, withTask } from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * The open panel draws again for its own task, and not for somebody looking
 * at another one or for a value written on another one. A comment is counted
 * by the Markdown it draws its words with, which it asks for on every draw.
 */

const draws = vi.hoisted(() => ({ comments: 0 }));
vi.mock("./Markdown", async (original) => {
  const real = await original<typeof import("./Markdown")>();
  return {
    ...real,
    Markdown: (props: Parameters<typeof real.Markdown>[0]) => {
      if (props.testId === "comment-markdown") draws.comments++;
      return real.Markdown(props);
    },
  };
});

beforeEach(() => {
  draws.comments = 0;
});

const byTestId = (id: string) => page.getByTestId(id);
const rendered = () =>
  byTestId("comment-markdown")
    .elements()
    .filter((el) => el.getAttribute("data-rendered") === "true").length;

/** A long-ish thread on the open task, another task, and a colleague. */
async function opened() {
  const data = newProject();
  const ada = withPerson(data, "Ada Lovelace");
  const open = withTask(data, "The open one", { Status: "Todo" });
  const other = withTask(data, "Somewhere else", { Status: "Todo" });
  const later = withTask(data, "Not here yet", { Status: "Todo" });
  data.tasks = data.tasks.filter((t) => t !== later);
  const server = serving(data);
  for (let i = 1; i <= 5; i++) server.comment(open, `Note ${i} about ${other.key}.`);
  server.comment(open, `Waits on ${later.key}.`);
  const board = await renderWithBoard(<BoardShell initialTask={open.key} />, data, server.answer);
  await expect.poll(rendered).toBe(6);
  /* Let the last draws of the first read settle before counting. */
  await new Promise((r) => setTimeout(r, 100));
  draws.comments = 0;
  return { ...board, data, ada, open, other, later, server };
}

const settle = () => new Promise((r) => setTimeout(r, 150));

test("another tab opening a different task draws no comment", async () => {
  const { ada, open, other, hear } = await opened();

  hear({ clientId: "tab-1", userId: ada.id, taskId: other.id, field: null });
  hear({ clientId: "tab-1", userId: ada.id, taskId: other.id, field: "title" });
  hear({ clientId: "tab-1", userId: ada.id, taskId: other.id, field: null });
  await settle();
  expect(draws.comments).toBe(0);
  expect(byTestId("panel-present-face").elements()).toHaveLength(0);

  // A face that comes to this task shows, as it always did.
  hear({ clientId: "tab-1", userId: ada.id, taskId: open.id, field: null });
  await expect.poll(() => byTestId("panel-present-face").elements().length).toBe(1);

  // Saying it again, as a tab does every 25 seconds, moves nobody.
  await settle();
  draws.comments = 0;
  hear({ clientId: "tab-1", userId: ada.id, taskId: open.id, field: null });
  hear({ clientId: "tab-1", userId: ada.id, taskId: open.id, field: null });
  await settle();
  expect(draws.comments).toBe(0);
  expect(byTestId("panel-present-face").elements()).toHaveLength(1);

  // Typing in the description of this task still says so.
  hear({ clientId: "tab-1", userId: ada.id, taskId: open.id, field: "description" });
  await expect
    .element(page.getByText("Ada Lovelace is editing the description"))
    .toBeInTheDocument();
});

test("a value written on another task draws no comment", async () => {
  const { data, other, server, ring } = await opened();

  // Status is the columns, so the card's colour and its chip stay as they were.
  const status = data.properties.find((p) => p.name === "Status")!;
  const doing = status.options.find((o) => o.name === "In Progress")!.id;
  const there = server.server.tasks.find((t) => t.id === other.id)!;
  there.values = { ...there.values, [status.id]: doing };
  ring(other.id);
  await expect
    .poll(() => byTestId("column").filter({ hasText: "In Progress" }).element().textContent)
    .toContain("Somewhere else");
  await settle();
  expect(draws.comments).toBe(0);
});

test("renaming another task draws again only the comments that name it", async () => {
  const { other, later, server, ring } = await opened();
  server.server.tasks.push(later);
  ring();
  const last = () => byTestId("comment-markdown").elements().at(-1)!;
  await expect.poll(() => last().querySelector("[data-key-title]")?.textContent).toBe(later.title);
  await settle();
  draws.comments = 0;

  const there = server.server.tasks.find((t) => t.id === other.id)!;
  there.title = "Somewhere else, renamed";
  ring(other.id);
  await expect
    .poll(() => byTestId("comment-markdown").elements()[0].textContent)
    .toContain("Somewhere else, renamed");
  await settle();
  // Five name it; the sixth names another task and is not drawn again.
  expect(draws.comments).toBe(5);
  expect(last().textContent).toContain("Not here yet");
});

test("a key whose task arrives later becomes a link", async () => {
  const { later, server, ring } = await opened();
  const last = () => byTestId("comment-markdown").elements().at(-1)!;
  expect(last().querySelectorAll("a[data-task-key]")).toHaveLength(0);

  server.server.tasks.push(later);
  ring();
  await expect.poll(() => last().querySelectorAll("a[data-task-key]").length).toBe(1);
  const chip = last().querySelector("a[data-task-key]")!;
  expect(chip.querySelector("[data-key-code]")!.textContent).toBe(later.key);
  expect(chip.querySelector("[data-key-title]")!.textContent).toBe(later.title);
});
