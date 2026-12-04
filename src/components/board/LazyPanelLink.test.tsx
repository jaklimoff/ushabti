import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { detailOf, newProject, renderWithBoard, withTask, type Answer } from "@/test/board";
import { BoardShell } from "./BoardApp";
import { loaded } from "./warm";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a link that names a task opens its panel before the panel was fetched", async () => {
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.stubGlobal("cancelIdleCallback", () => {});
  const data = newProject();
  const task = withTask(data, "Write the copy");
  const answer: Answer = ({ method, path }) =>
    method === "GET" && path === `/api/tasks/${task.id}`
      ? { body: { task: detailOf(task) } }
      : undefined;
  expect(loaded.taskPanel).toBeUndefined();
  await renderWithBoard(<BoardShell initialTask={task.key} />, data, answer, { cold: true });
  await expect.element(page.getByTestId("task-panel")).toBeVisible();
  await expect
    .element(page.getByTestId("task-panel").getByTestId("task-title"))
    .toHaveTextContent("Write the copy");
});
