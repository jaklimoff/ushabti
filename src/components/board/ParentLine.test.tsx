import { expect, test } from "vitest";
import { page } from "vitest/browser";
import type { BoardData } from "@/lib/types";
import { detailOf, newProject, renderWithBoard, withTask, type Answer } from "@/test/board";
import { controlsInsideButtons } from "@/test/a11y";
import { BoardShell } from "./BoardApp";

/* An opened task is read on its own, so the panel has something to show. */
function serving(data: BoardData): Answer {
  return ({ method, path }) => {
    const asked = /^\/api\/tasks\/([0-9a-f-]+)$/.exec(path);
    if (method === "GET" && asked) {
      const task = data.tasks.find((t) => t.id === asked[1]);
      if (task) return { body: { task: detailOf(task) } };
    }
  };
}

function epicAndParts() {
  const data = newProject();
  const epic = withTask(data, "Import a project from GitHub", { Status: "Todo" });
  const part = withTask(data, "Read the sub-issues", { Status: "Backlog" });
  const loose = withTask(data, "A task of its own", { Status: "Backlog" });
  part.parentId = epic.id;
  return { data, epic, part, loose };
}

const card = (title: string) => page.getByTestId("card").filter({ hasText: title });

test("a part names its parent under the title, and a task with no parent names none", async () => {
  const { data, epic } = epicAndParts();
  await renderWithBoard(<BoardShell initialTask={null} />, data, serving(data));

  const line = card("Read the sub-issues").getByTestId("card-parent");
  await expect.element(line).toBeVisible();
  await expect.element(line).toHaveTextContent(`${epic.key}Import a project from GitHub`);
  await expect
    .element(line)
    .toHaveAccessibleName(`Open the parent, ${epic.key} Import a project from GitHub`);
  expect(line.element().tagName).toBe("BUTTON");

  /* Under the title, not above it. */
  const title = card("Read the sub-issues").getByTestId("card-title").element();
  expect(line.element().getBoundingClientRect().top).toBeGreaterThan(
    title.getBoundingClientRect().bottom - 1,
  );

  expect(card("A task of its own").getByTestId("card-parent").elements()).toHaveLength(0);
  /* The parent's own card keeps its count of parts, and names no parent. */
  expect(
    document.querySelector(
      `[data-testid="card"][data-task-id="${epic.id}"] [data-testid="card-parent"]`,
    ),
  ).toBeNull();
});

test("pressing the line opens the parent, and not the part", async () => {
  const { data, epic, part } = epicAndParts();
  await renderWithBoard(<BoardShell initialTask={null} />, data, serving(data));

  await card(part.title).getByTestId("card-parent").click();
  const panel = page.getByTestId("task-panel");
  await expect.element(panel).toBeVisible();
  await expect.element(panel.getByTestId("task-title")).toHaveTextContent(epic.title);
  expect(window.location.pathname + window.location.search).toContain(epic.key);
});

test("a parent that is archived still shows, and one that is deleted shows nothing", async () => {
  const { data, epic, part } = epicAndParts();
  data.tasks = data.tasks.filter((t) => t.id !== epic.id);
  data.archived.push({
    id: epic.id,
    number: epic.number,
    key: epic.key,
    title: epic.title,
    position: epic.position,
    archivedAt: "2026-11-01T00:00:00.000Z",
    shippedIn: null,
  });
  await renderWithBoard(<BoardShell initialTask={null} />, data, serving(data));
  await expect.element(card(part.title).getByTestId("card-parent")).toBeVisible();
});

test("a parent the board does not carry draws no line", async () => {
  const { data, part } = epicAndParts();
  part.parentId = "00000000-0000-4000-8000-00000000dead";
  await renderWithBoard(<BoardShell initialTask={null} />, data, serving(data));
  await expect.element(card(part.title)).toBeVisible();
  expect(card(part.title).getByTestId("card-parent").elements()).toHaveLength(0);
});

test("a card holds no button inside a button, and a reader reaches its check and its parent", async () => {
  const { data, epic, part } = epicAndParts();
  await renderWithBoard(<BoardShell initialTask={null} />, data, serving(data));

  const drawn = card(part.title);
  await expect.element(drawn).toBeVisible();
  for (const each of page.getByTestId("card").elements()) {
    expect(each.getAttribute("role")).toBe("group");
    expect(controlsInsideButtons(each)).toEqual([]);
  }
  await expect.element(drawn).toHaveAccessibleName(`${part.key} ${part.title}`);
  await expect.element(drawn.getByRole("button", { name: part.title })).toBeVisible();

  // The check is pressed by its role and name, and picks the card.
  await drawn.getByRole("button", { name: `Select ${part.key}` }).click();
  await expect.element(drawn).toHaveAttribute("data-picked", "true");
  await drawn.getByRole("button", { name: `Deselect ${part.key}` }).click();
  await expect.element(drawn).not.toHaveAttribute("data-picked");

  // So is the parent's chip, which opens the parent.
  await drawn.getByRole("button", { name: `Open the parent, ${epic.key} ${epic.title}` }).click();
  await expect.element(page.getByTestId("task-title")).toHaveTextContent(epic.title);
});
