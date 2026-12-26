import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

/**
 * A body with a missing or wrong field is refused with one sentence, and
 * nothing of it is written. These used to answer yes: a missing value read as
 * "clear", a bare list read as no rules, and the text "false" read as true.
 */
const { db } = await import("@/db");
const { activity, checklistItems, listSources, projects, properties, tasks, taskValues, views } =
  await import("@/db/schema");
const { api, board, join, ok, person, project, task } = await import("@/test/route");

type Prop = { id: string; name: string; type: string; options: { id: string; name: string }[] };

const VALUE = 'Say the value as "value". Send null to clear it.';
const SHAPE = 'Send filters as { "rules": [ … ] }. An empty list clears them.';

async function refused(answer: Promise<Response>): Promise<string> {
  const res = await answer;
  const { error } = (await res.json()) as { error: string };
  expect(res.status, error).toBe(400);
  return error;
}

async function setUp() {
  const owner = await person("Wrong Body Owner");
  const p = await project(owner);
  const me = api(owner);
  const read = await board(owner, p.id);
  const status = (read.properties as Prop[]).find((x) => x.name === "Status")!;
  const views_ = read.views as { id: string; isDefault: boolean }[];
  return { owner, p, me, status, views: views_ };
}

async function valueOf(taskId: string, propertyId: string) {
  const rows = await db.select().from(taskValues).where(eq(taskValues.taskId, taskId));
  return rows.find((r) => r.propertyId === propertyId)?.value;
}

async function linesOf(taskId: string) {
  return (await db.select().from(activity).where(eq(activity.taskId, taskId))).length;
}

async function viewRow(id: string) {
  const [row] = await db.select().from(views).where(eq(views.id, id));
  return row;
}

describe("A value write with no value", () => {
  it("is refused and the task keeps its value; null still clears it", async () => {
    const { owner, p, me, status } = await setUp();
    const made = await task(owner, p.id, "Keeps its status");
    const option = status.options[1].id;
    await ok(me.put(`/api/tasks/${made.id}/values/${status.id}`, { value: option }));
    const lines = await linesOf(made.id);

    expect(await refused(me.put(`/api/tasks/${made.id}/values/${status.id}`, {}))).toBe(VALUE);
    expect(
      await refused(me.put(`/api/tasks/${made.id}/values/${status.id}`, { optionId: option })),
    ).toBe(VALUE);
    expect(await valueOf(made.id, status.id)).toBe(option);
    expect(await linesOf(made.id)).toBe(lines);

    await ok(me.put(`/api/tasks/${made.id}/values/${status.id}`, { value: null }));
    expect(await valueOf(made.id, status.id)).toBeNull();
  });

  it("on many tasks is refused and every task keeps its value", async () => {
    const { owner, p, me, status } = await setUp();
    const one = await task(owner, p.id, "One");
    const two = await task(owner, p.id, "Two");
    const option = status.options[1].id;
    const taskIds = [one.id, two.id];
    await ok(
      me.post(`/api/projects/${p.id}/tasks/values`, {
        taskIds,
        propertyId: status.id,
        value: option,
      }),
    );

    expect(
      await refused(
        me.post(`/api/projects/${p.id}/tasks/values`, { taskIds, propertyId: status.id }),
      ),
    ).toBe(VALUE);
    expect(await valueOf(one.id, status.id)).toBe(option);
    expect(await valueOf(two.id, status.id)).toBe(option);

    await ok(
      me.post(`/api/projects/${p.id}/tasks/values`, {
        taskIds,
        propertyId: status.id,
        value: null,
      }),
    );
    expect(await valueOf(one.id, status.id)).toBeNull();
    expect(await valueOf(two.id, status.id)).toBeNull();
  });

  it("with a change keeps the sentence it had", async () => {
    const { owner, p, me } = await setUp();
    const { property } = await ok<{ property: { id: string } }>(
      me.post(`/api/projects/${p.id}/properties`, { name: "Tags", type: "multi_select" }),
    );
    const one = await task(owner, p.id, "One");
    expect(
      await refused(
        me.post(`/api/projects/${p.id}/tasks/values`, {
          taskIds: [one.id],
          propertyId: property.id,
          change: "add",
        }),
      ),
    ).toBe("Name the one Tags option to add or take off.");
  });
});

describe("A filter of another shape", () => {
  it("is refused on a view, which keeps its rules; an empty list clears them", async () => {
    const { me, status, views: vs } = await setUp();
    const viewId = vs[0].id;
    const filters = {
      rules: [{ propertyId: status.id, op: "is", values: [status.options[0].id] }],
    };
    await ok(me.patch(`/api/views/${viewId}`, { filters }));
    const before = await viewRow(viewId);
    expect((before.config as { filters: unknown }).filters).toEqual(filters);

    for (const bad of [filters.rules, null, "x", {}, { rules: "x" }]) {
      expect(await refused(me.patch(`/api/views/${viewId}`, { filters: bad }))).toBe(SHAPE);
    }
    expect(await viewRow(viewId)).toEqual(before);

    // One rule that cannot be read is still dropped, and the rest kept.
    await ok(
      me.patch(`/api/views/${viewId}`, {
        filters: { rules: [...filters.rules, { propertyId: "gone", op: "is" }] },
      }),
    );
    expect(((await viewRow(viewId)).config as { filters: unknown }).filters).toEqual(filters);

    await ok(me.patch(`/api/views/${viewId}`, { filters: { rules: [] } }));
    expect(((await viewRow(viewId)).config as { filters: unknown }).filters).toEqual({
      rules: [],
    });
  });

  it("is refused on a list's source, which keeps its rules", async () => {
    const { p, me, status } = await setUp();
    const { list } = await ok<{ list: { id: string } }>(me.post("/api/lists", { projectId: p.id }));
    const [source] = await db.select().from(listSources).where(eq(listSources.listId, list.id));
    const filters = {
      rules: [{ propertyId: status.id, op: "is", values: [status.options[0].id] }],
    };
    const path = `/api/lists/${list.id}/sources/${source.id}`;
    await ok(me.patch(path, { filters }));

    for (const body of [{}, { filters: null }, { filters: filters.rules }]) {
      expect(await refused(me.patch(path, body))).toBe(SHAPE);
    }
    const [after] = await db.select().from(listSources).where(eq(listSources.id, source.id));
    expect(after.filters).toEqual(filters);

    await ok(me.patch(path, { filters: { rules: [] } }));
    const [cleared] = await db.select().from(listSources).where(eq(listSources.id, source.id));
    expect(cleared.filters).toEqual({ rules: [] });
  });
});

describe("A switch sent as anything but true or false", () => {
  it("isDefault is refused and the main view stays where it was", async () => {
    const { p, me, views: vs } = await setUp();
    const { view } = await ok<{ view: { id: string } }>(
      me.post(`/api/projects/${p.id}/views`, { name: "Second", kind: "list" }),
    );
    const main = vs.find((v) => v.isDefault)!.id;
    for (const bad of ["false", "true", null, 0]) {
      expect(
        await refused(me.patch(`/api/views/${view.id}`, { name: "Renamed", isDefault: bad })),
      ).toBe("isDefault must be true or false.");
    }
    expect((await viewRow(main)).isDefault).toBe(true);
    const second = await viewRow(view.id);
    expect(second.isDefault).toBe(false);
    expect(second.name).toBe("Second");

    expect(await refused(me.patch(`/api/views/${main}`, { isDefault: false }))).toBe(
      "Make another view the main one instead. A project always has one.",
    );
  });

  it("isDefault from a member is still the 403 of an admin's act", async () => {
    const { p, views: vs } = await setUp();
    const member = await person("Wrong Body Member");
    await join(p.id, member, "member");
    const res = await api(member).patch(`/api/views/${vs[0].id}`, { isDefault: "false" });
    expect(res.status).toBe(403);
  });

  it("done is refused and the item stays as it was", async () => {
    const { owner, p, me } = await setUp();
    const made = await task(owner, p.id, "Has a list");
    const { item } = await ok<{ item: { id: string } }>(
      me.post(`/api/tasks/${made.id}/checklist`, { text: "Step" }),
    );
    const lines = await linesOf(made.id);
    for (const bad of ["false", 1, null]) {
      expect(await refused(me.patch(`/api/checklist/${item.id}`, { done: bad }))).toBe(
        "done must be true or false.",
      );
    }
    const [row] = await db.select().from(checklistItems).where(eq(checklistItems.id, item.id));
    expect(row.done).toBe(false);
    expect(await linesOf(made.id)).toBe(lines);
  });

  it("showOnCard is refused before the name is written", async () => {
    const { p, me } = await setUp();
    const { property } = await ok<{ property: { id: string } }>(
      me.post(`/api/projects/${p.id}/properties`, { name: "Due", type: "date" }),
    );
    const [projectBefore] = await db.select().from(projects).where(eq(projects.id, p.id));
    expect(
      await refused(
        me.patch(`/api/properties/${property.id}`, { name: "Renamed", showOnCard: "false" }),
      ),
    ).toBe("showOnCard must be true or false.");
    const [row] = await db.select().from(properties).where(eq(properties.id, property.id));
    expect(row.name).toBe("Due");
    const [projectAfter] = await db.select().from(projects).where(eq(projects.id, p.id));
    expect(projectAfter).toEqual(projectBefore);
  });

  it("atTop is refused and no task is made, with afterId too", async () => {
    const { owner, p, me } = await setUp();
    const first = await task(owner, p.id, "First");
    const count = async () =>
      (await db.select().from(tasks).where(eq(tasks.projectId, p.id))).length;
    const had = await count();
    expect(
      await refused(me.post(`/api/projects/${p.id}/tasks`, { title: "New", atTop: "false" })),
    ).toBe("atTop must be true or false.");
    expect(
      await refused(
        me.post(`/api/projects/${p.id}/tasks`, { title: "New", atTop: "x", afterId: first.id }),
      ),
    ).toBe("atTop must be true or false.");
    expect(await count()).toBe(had);

    await ok(me.post(`/api/projects/${p.id}/tasks`, { title: "On top", atTop: true }));
    expect(await count()).toBe(had + 1);
  });
});
