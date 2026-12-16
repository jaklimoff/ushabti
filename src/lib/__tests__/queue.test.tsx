import { describe, expect, test } from "vitest";
import { viewQueue } from "@/lib/queue";
import {
  ME,
  newProject,
  optionOf,
  propertyOf,
  withAgent,
  withPerson,
  withRun,
  withTask,
} from "@/test/board";
import type { BoardData, PropertyDTO } from "@/lib/types";

function withReviewer(data: BoardData): PropertyDTO {
  const reviewer: PropertyDTO = {
    id: crypto.randomUUID(),
    name: "Reviewer",
    type: "person",
    position: `a${String(data.properties.length).padStart(7, "0")}`,
    config: {},
    options: [],
  };
  data.properties.push(reviewer);
  return reviewer;
}

describe("viewQueue", () => {
  test("names each user the person values hold once, and nobody as an empty list", () => {
    const data = newProject();
    withReviewer(data);
    const ada = withPerson(data, "Ada");
    const both = withTask(data, "Both", { Assignee: ada.id, Reviewer: ada.id });
    const two = withTask(data, "Two", { Assignee: ada.id, Reviewer: ME.id });
    const nobody = withTask(data, "Nobody");

    const rows = viewQueue(data, data.views[0].id, ME.id)!.tasks;
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row(both.id).assigneeIds).toEqual([ada.id]);
    expect(row(two.id).assigneeIds).toEqual([ada.id, ME.id]);
    expect(row(nobody.id).assigneeIds).toEqual([]);
  });

  test("carries the open run, a waiting one too, and null when none is open", () => {
    const data = newProject();
    const agent = withAgent(data, "Builder");
    const waiting = withTask(data, "Waiting");
    const free = withTask(data, "Free");
    const run = withRun(data, waiting, agent, { status: "waiting" });
    free.updatedAt = "2026-12-01T10:00:00.000Z";

    const rows = viewQueue(data, data.views[0].id, ME.id)!.tasks;
    expect(rows).toEqual([
      {
        id: waiting.id,
        key: waiting.key,
        assigneeIds: [],
        run: { id: run.id, agentId: agent.id, status: "waiting" },
        updatedAt: waiting.updatedAt,
      },
      {
        id: free.id,
        key: free.key,
        assigneeIds: [],
        run: null,
        updatedAt: "2026-12-01T10:00:00.000Z",
      },
    ]);
  });

  test("shows the tasks the view's rules pass, in the view's order", () => {
    const data = newProject();
    const priority = propertyOf(data, "Priority");
    const low = withTask(data, "Low", { Priority: "Low" });
    withTask(data, "Medium", { Priority: "Medium" });
    const urgent = withTask(data, "Urgent", { Priority: "Urgent" });
    const high = withTask(data, "High", { Priority: "High" });
    const view = data.views[0];
    view.filters = {
      rules: [
        {
          propertyId: priority.id,
          op: "is",
          values: [
            optionOf(data, "Priority", "Low"),
            optionOf(data, "Priority", "High"),
            optionOf(data, "Priority", "Urgent"),
          ],
        },
      ],
    };

    expect(viewQueue(data, view.id, ME.id)!.tasks.map((r) => r.key)).toEqual([
      low.key,
      urgent.key,
      high.key,
    ]);

    view.sort = { columnId: priority.id, direction: "asc" };
    expect(viewQueue(data, view.id, ME.id)!.tasks.map((r) => r.key)).toEqual([
      urgent.key,
      high.key,
      low.key,
    ]);
  });
});
