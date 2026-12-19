import { describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AgentRunRowDTO, TaskDTO } from "@/lib/types";
import {
  detailOf,
  minutesAgo,
  newProject,
  renderWithBoard,
  runOn,
  withAgent,
  withTask,
  type Sent,
} from "@/test/board";
import { serving } from "@/test/panel";
import { BoardShell } from "./BoardApp";

/*
 * The panel stays mounted when another task opens, so what a part holds of
 * one task must not reach the next: a checklist draft, an item being edited,
 * a past run.
 */

const byTestId = (id: string) => page.getByTestId(id);
const card = (title: string) => byTestId("card").filter({ hasText: title });
const panel = () => byTestId("task-panel");
const title = () => byTestId("task-title");

/** A step of the history to another task, as Back takes it: nothing in the
    panel is blurred first, as a press on a card would blur it. */
function stepTo(projectId: string, key: string) {
  const was = location.href;
  history.replaceState(null, "", `/p/${projectId}?task=${key}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
  history.replaceState(null, "", was);
}

describe("Another task opens on its own parts", () => {
  test("a checklist draft stays on the task it was typed on", async () => {
    const data = newProject();
    withTask(data, "Draft on this one", { Status: "Todo" });
    const next = withTask(data, "Open this next", { Status: "Todo" });
    const server = serving(data);
    const { sent } = await renderWithBoard(
      <BoardShell initialTask={next.key} />,
      data,
      server.answer,
    );
    await card("Draft on this one").click();
    await expect.element(title()).toHaveTextContent("Draft on this one");

    await panel().getByRole("button", { name: "Add item" }).click();
    const box = panel().getByRole("textbox", { name: "New checklist item", exact: true });
    await expect.element(box).toHaveFocus();
    await userEvent.keyboard("Half typed");

    /* Back opens another task with the box still focused, so nothing
       blurred it first. A press on a card blurs it, and a blur saves the
       item on the task it was typed on. */
    stepTo(data.project.id, next.key);
    await expect.element(title()).toHaveTextContent("Open this next");
    await expect.element(box).not.toBeInTheDocument();
    await expect.element(panel().getByRole("button", { name: "Add item" })).toBeVisible();
    await userEvent.keyboard("{Enter}");

    // Nothing was posted, to either task.
    await new Promise((r) => setTimeout(r, 100));
    expect(sent().filter((s) => s.path.endsWith("/checklist"))).toEqual([]);
  });

  test("an item being edited is closed, and so is its presence", async () => {
    const data = newProject();
    const first = withTask(data, "Edited here", { Status: "Todo" });
    const after = withTask(data, "Opened after", { Status: "Todo" });
    const server = serving(data);
    const said: Sent[] = [];
    const item = server.item(first, "Tests pass");
    await renderWithBoard(<BoardShell initialTask={first.key} />, data, server.answer, {
      hold: (s) => {
        if (s.path.endsWith("/presence")) said.push(s);
        return undefined;
      },
    });

    await panel().getByRole("button", { name: "Tests pass", exact: true }).click();
    await expect
      .element(panel().getByRole("textbox", { name: "Checklist item", exact: true }))
      .toHaveFocus();
    const field = (s: Sent) => (s.body as { field?: string | null }).field;
    await expect.poll(() => said.at(-1) && field(said.at(-1)!)).toBe(`checklist:${item.id}`);

    stepTo(data.project.id, after.key);
    await expect.element(title()).toHaveTextContent("Opened after");
    await expect
      .element(panel().getByRole("textbox", { name: "Checklist item", exact: true }))
      .not.toBeInTheDocument();
    // The tab no longer says it edits the item of the task before.
    await expect.poll(() => field(said.at(-1)!)).not.toBe(`checklist:${item.id}`);

    // Back on the first task the item reads as words, not as an open box.
    stepTo(data.project.id, first.key);
    await expect.element(title()).toHaveTextContent("Edited here");
    await expect
      .element(panel().getByRole("button", { name: "Tests pass", exact: true }))
      .toBeVisible();
    await expect
      .element(panel().getByRole("textbox", { name: "Checklist item", exact: true }))
      .not.toBeInTheDocument();
    expect(field(said.at(-1)!)).not.toBe(`checklist:${item.id}`);
  });

  test("past runs of one task never appear in the panel of another", async () => {
    const data = newProject();
    const first = withTask(data, "Worked on first", { Status: "Todo" });
    const second = withTask(data, "Worked on second", { Status: "Todo" });
    const agent = withAgent(data, "Historian");
    const over = (task: TaskDTO, goal: string): AgentRunRowDTO => ({
      ...runOn(task, agent, { goal }),
      status: "done",
      endedAt: minutesAgo(5),
    });
    const runs = {
      [first.id]: over(first, "First goal"),
      [second.id]: over(second, "Second goal"),
    };
    const server = serving(data);
    await renderWithBoard(<BoardShell initialTask={first.key} />, data, (s) => {
      const m = /^\/api\/tasks\/([0-9a-f-]+)$/.exec(s.path);
      const task = m && s.method === "GET" && data.tasks.find((t) => t.id === m[1]);
      if (task)
        return { body: { task: detailOf(task, { pastRuns: [runs[task.id]], pastRunsTotal: 1 }) } };
      const r = /^\/api\/runs\/([0-9a-f-]+)$/.exec(s.path);
      const run = r && Object.values(runs).find((x) => x.id === r[1]);
      if (run) return { body: { run: { ...run, steps: [], log: [], logMore: false } } };
      return server.answer(s);
    });

    await byTestId("agent-tab").click();
    await byTestId("past-run").first().click();
    await expect.element(byTestId("past-run-open")).toBeVisible();

    stepTo(data.project.id, second.key);
    await expect.element(title()).toHaveTextContent("Worked on second");
    await byTestId("agent-tab").click();
    await expect.element(byTestId("past-run").first()).toMatchTextContent("Second goal");
    expect(byTestId("past-run").elements()).toHaveLength(1);
    await expect.element(panel().getByText("First goal")).not.toBeInTheDocument();
    await expect.element(byTestId("past-run-open")).not.toBeInTheDocument();

    // The first task opens again with its run closed, as a new panel would.
    stepTo(data.project.id, first.key);
    await expect.element(title()).toHaveTextContent("Worked on first");
    await byTestId("agent-tab").click();
    await expect.element(byTestId("past-run").first()).toMatchTextContent("First goal");
    await expect.element(byTestId("past-run-open")).not.toBeInTheDocument();
  });
});
