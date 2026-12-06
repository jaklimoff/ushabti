import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/db");
const { listSources, tasks } = await import("@/db/schema");
const { agent, api, board, join, ok, person, project, task } = await import("@/test/route");

/*
 * What the list routes keep, read and refuse. A list is one person's, so
 * another person's id answers 404 and an agent's token is refused.
 */

type Option = { id: string; name: string };
type Property = { id: string; name: string; options: Option[] };
type Group = {
  projectId: string;
  key: string;
  count: number;
  rules: string[];
  rows: { id: string; key: string; chip: { text: string } | null }[];
};

async function shape(who: Parameters<typeof board>[0], projectId: string) {
  const b = await board(who, projectId);
  const property = (name: string) => (b.properties as Property[]).find((p) => p.name === name)!;
  const option = (prop: string, name: string) =>
    property(prop).options.find((o) => o.name === name)!.id;
  return { property, option };
}

/** A list is made with its first project; that source comes back beside it. */
async function newList(who: Parameters<typeof api>[0], projectId: string) {
  const { list } = await ok<{ list: { id: string; name: string } }>(
    api(who).post("/api/lists", { projectId }),
  );
  const [source] = await db.select().from(listSources).where(eq(listSources.listId, list.id));
  return { ...list, source };
}

async function addSource(who: Parameters<typeof api>[0], listId: string, projectId: string) {
  const { source } = await ok<{ source: { id: string } }>(
    api(who).post(`/api/lists/${listId}/sources`, { projectId }),
  );
  return source;
}

async function groupsOf(who: Parameters<typeof api>[0], listId: string): Promise<Group[]> {
  return (await ok<{ groups: Group[] }>(api(who).get(`/api/lists/${listId}`))).groups;
}

const keysIn = (groups: Group[]) => groups.flatMap((g) => g.rows.map((r) => r.key)).sort();

describe("A list", () => {
  it("is named after its project when nobody named it, and its name changes", async () => {
    const me = await person("List Maker");
    const p = await project(me, "Named After");
    const list = await newList(me, p.id);
    expect(list.name).toBe("Named After");
    await ok(api(me).patch(`/api/lists/${list.id}`, { name: "Mine to do" }));
    const { lists } = await ok<{ lists: { name: string }[] }>(api(me).get("/api/lists"));
    expect(lists.map((l) => l.name)).toEqual(["Mine to do"]);
  });

  it("holds the tasks that pass any one source, and no archived task", async () => {
    const me = await person("Two Boards");
    const one = await project(me);
    const two = await project(me);
    const a = await task(me, one.id, "Urgent in one");
    const b = await task(me, one.id, "Quiet in one");
    const c = await task(me, two.id, "Anything in two");
    const d = await task(me, two.id, "Archived in two");
    await ok(api(me).post(`/api/tasks/${d.id}/archive`));

    const { property, option } = await shape(me, one.id);
    await ok(
      api(me).put(`/api/tasks/${a.id}/values/${property("Priority").id}`, {
        value: option("Priority", "Urgent"),
      }),
    );

    const list = await newList(me, one.id);
    const first = list.source;
    await addSource(me, list.id, two.id);
    await ok(
      api(me).patch(`/api/lists/${list.id}/sources/${first.id}`, {
        filters: {
          rules: [
            {
              propertyId: property("Priority").id,
              op: "is",
              values: [option("Priority", "Urgent")],
            },
          ],
        },
      }),
    );

    const groups = await groupsOf(me, list.id);
    expect(keysIn(groups)).toEqual([a.key, c.key].sort());
    expect(keysIn(groups)).not.toContain(b.key);
    expect(keysIn(groups)).not.toContain(d.key);
    // Grouped in the person's order of their projects, the newest on top,
    // each with its rules in words.
    expect(groups.map((g) => g.projectId)).toEqual([two.id, one.id]);
    expect(groups[1].rules).toEqual(["Priority is Urgent"]);
    expect(groups[0].rules).toEqual(["Every task"]);
    expect(groups[1].rows[0].chip?.text).toBe("Urgent");
  });

  it("drops a rule about a deleted property or option, and the source still lists", async () => {
    const me = await person("Deleter");
    const p = await project(me);
    const t = await task(me, p.id, "Still here");
    const { property, option } = await shape(me, p.id);
    const list = await newList(me, p.id);
    const source = list.source;
    const priority = property("Priority");
    await ok(
      api(me).patch(`/api/lists/${list.id}/sources/${source.id}`, {
        filters: {
          rules: [{ propertyId: priority.id, op: "is", values: [option("Priority", "Urgent")] }],
        },
      }),
    );
    expect(keysIn(await groupsOf(me, list.id))).toEqual([]);

    await ok(api(me).del(`/api/properties/${priority.id}`));

    // The row still holds the rule; the read throws it away.
    const [row] = await db.select().from(listSources).where(eq(listSources.id, source.id));
    expect((row.filters as { rules: unknown[] }).rules).toHaveLength(1);
    const groups = await groupsOf(me, list.id);
    expect(keysIn(groups)).toEqual([t.key]);
    expect(groups[0].rules).toEqual(["Every task"]);
  });

  it("drops the deleted option from a rule on the write", async () => {
    const me = await person("Option Gone");
    const p = await project(me);
    const { property } = await shape(me, p.id);
    const list = await newList(me, p.id);
    const source = list.source;
    const { source: kept } = await ok<{ source: { filters: { rules: unknown[] } } }>(
      api(me).patch(`/api/lists/${list.id}/sources/${source.id}`, {
        filters: { rules: [{ propertyId: property("Priority").id, op: "is", values: ["gone"] }] },
      }),
    );
    expect(kept.filters.rules).toEqual([]);
  });

  it("brings nothing from a project the person left, and brings it back on rejoining", async () => {
    const owner = await person("Board Owner");
    const me = await person("Leaver");
    const p = await project(owner);
    await join(p.id, me, "member");
    const t = await task(owner, p.id, "Shared work");
    const list = await newList(me, p.id);
    expect(keysIn(await groupsOf(me, list.id))).toEqual([t.key]);

    await ok(api(owner).del(`/api/projects/${p.id}/members/${me.id}`));
    expect(await groupsOf(me, list.id)).toEqual([]);
    // Nothing deleted the source.
    expect(await db.select().from(listSources).where(eq(listSources.listId, list.id))).toHaveLength(
      1,
    );

    await join(p.id, me, "member");
    expect(keysIn(await groupsOf(me, list.id))).toEqual([t.key]);
  });

  it("is deleted without deleting a task", async () => {
    const me = await person("Tidy");
    const p = await project(me);
    const t = await task(me, p.id, "Outlives the list");
    const list = await newList(me, p.id);
    await ok(api(me).del(`/api/lists/${list.id}`));
    expect((await api(me).get(`/api/lists/${list.id}`)).status).toBe(404);
    expect(await db.select().from(tasks).where(eq(tasks.id, t.id))).toHaveLength(1);
  });

  it("answers 404 to another person, and refuses an agent", async () => {
    const me = await person("Owner Of List");
    const other = await person("Somebody Else");
    const p = await project(me);
    const list = await newList(me, p.id);
    const source = list.source;

    for (const res of [
      await api(other).get(`/api/lists/${list.id}`),
      await api(other).patch(`/api/lists/${list.id}`, { name: "Taken" }),
      await api(other).del(`/api/lists/${list.id}`),
      await api(other).post(`/api/lists/${list.id}/sources`, { projectId: p.id }),
      await api(other).patch(`/api/lists/${list.id}/sources/${source.id}`, { filters: {} }),
      await api(other).del(`/api/lists/${list.id}/sources/${source.id}`),
    ]) {
      expect(res.status).toBe(404);
    }

    const bot = await agent(me, p.id);
    for (const res of [
      await bot.api.get("/api/lists"),
      await bot.api.post("/api/lists", { projectId: p.id }),
      await bot.api.get(`/api/lists/${list.id}`),
      await bot.api.patch(`/api/lists/${list.id}`, { name: "Bot" }),
      await bot.api.del(`/api/lists/${list.id}`),
    ]) {
      expect(res.status).toBe(403);
    }
  });

  it("takes a source only from a project the person is on", async () => {
    const me = await person("Outsider");
    const stranger = await person("Stranger");
    const theirs = await project(stranger);
    const list = await newList(me, (await project(me)).id);
    const res = await api(me).post(`/api/lists/${list.id}/sources`, { projectId: theirs.id });
    expect(res.status).toBe(404);
    expect((await api(me).post("/api/lists", { projectId: theirs.id })).status).toBe(404);
  });

  it("is not made without a project, and writes nothing then", async () => {
    const me = await person("No Project");
    const before = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    expect((await api(me).post("/api/lists", {})).status).toBe(400);
    expect((await api(me).post("/api/lists", { name: "Mine" })).status).toBe(400);
    const after = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    expect(after.lists).toHaveLength(before.lists.length);
  });

  it("is made with its name and its first project in one request", async () => {
    const me = await person("One Request");
    const p = await project(me);
    const t = await task(me, p.id, "Read at once");
    const { list } = await ok<{ list: { id: string; name: string } }>(
      api(me).post("/api/lists", { name: "  Picked  ", projectId: p.id }),
    );
    expect(list.name).toBe("Picked");
    expect(keysIn(await groupsOf(me, list.id))).toEqual([t.key]);
  });

  it("keeps its last project, and lets one go while another stays", async () => {
    const me = await person("Last One");
    const one = await project(me);
    const two = await project(me);
    const list = await newList(me, one.id);
    const res = await api(me).del(`/api/lists/${list.id}/sources/${list.source.id}`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe(
      "A list needs a project. Delete the list to remove it.",
    );
    expect(await db.select().from(listSources).where(eq(listSources.listId, list.id))).toHaveLength(
      1,
    );

    const second = await addSource(me, list.id, two.id);
    await ok(api(me).del(`/api/lists/${list.id}/sources/${list.source.id}`));
    expect((await api(me).del(`/api/lists/${list.id}/sources/${second.id}`)).status).toBe(409);
  });

  it("stays when the project of its last source is deleted", async () => {
    const me = await person("Project Gone");
    const p = await project(me);
    const list = await newList(me, p.id);
    await ok(api(me).del(`/api/projects/${p.id}`));
    expect(await db.select().from(listSources).where(eq(listSources.listId, list.id))).toHaveLength(
      0,
    );
    expect(await groupsOf(me, list.id)).toEqual([]);
    const { lists } = await ok<{ lists: { id: string }[] }>(api(me).get("/api/lists"));
    expect(lists.map((l) => l.id)).toContain(list.id);
  });

  it("is made with every picked project and its rules in one request", async () => {
    const me = await person("All At Once");
    const one = await project(me, "First Picked");
    const two = await project(me, "Second Picked");
    const a = await task(me, one.id, "Urgent here");
    await task(me, one.id, "Quiet here");
    const c = await task(me, two.id, "All of two");
    const { property, option } = await shape(me, one.id);
    await ok(
      api(me).put(`/api/tasks/${a.id}/values/${property("Priority").id}`, {
        value: option("Priority", "Urgent"),
      }),
    );
    const urgent = {
      propertyId: property("Priority").id,
      op: "is",
      values: [option("Priority", "Urgent")],
    };
    const { list } = await ok<{ list: { id: string; name: string } }>(
      api(me).post("/api/lists", {
        name: "   ",
        sources: [
          { projectId: one.id, filters: { rules: [urgent] } },
          { projectId: two.id, filters: { rules: [] } },
        ],
      }),
    );
    // Named after its projects in the order picked, not the person's order.
    expect(list.name).toBe("First Picked · Second Picked");
    const sources = await db.select().from(listSources).where(eq(listSources.listId, list.id));
    expect(
      sources.sort((x, y) => (x.position < y.position ? -1 : 1)).map((s) => s.projectId),
    ).toEqual([one.id, two.id]);
    expect(keysIn(await groupsOf(me, list.id))).toEqual([a.key, c.key].sort());
  });

  it("cuts a name made of its projects to 80 characters", async () => {
    const me = await person("Long Names");
    const names = ["A".repeat(50), "B".repeat(50)];
    const one = await project(me, names[0]);
    const two = await project(me, names[1]);
    const { list } = await ok<{ list: { name: string } }>(
      api(me).post("/api/lists", {
        sources: [{ projectId: one.id }, { projectId: two.id }],
      }),
    );
    expect(list.name).toBe(`${names[0]} · ${names[1]}`.slice(0, 80));
  });

  it("writes nothing when one picked project is not the person's", async () => {
    const me = await person("Half Mine");
    const stranger = await person("Not Mine");
    const mine = await project(me);
    const theirs = await project(stranger);
    const before = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    const res = await api(me).post("/api/lists", {
      sources: [{ projectId: mine.id }, { projectId: theirs.id }],
    });
    expect(res.status).toBe(404);
    expect((await api(me).post("/api/lists", { sources: [] })).status).toBe(400);
    expect(
      (
        await api(me).post("/api/lists", {
          sources: [{ projectId: mine.id }, { projectId: mine.id }],
        })
      ).status,
    ).toBe(400);
    const after = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    expect(after.lists).toHaveLength(before.lists.length);
  });
});

describe("A list's projects", () => {
  it("are twenty at most when a list is made, and nothing is written past that", async () => {
    const me = await person("Twenty One");
    const many = await Promise.all(Array.from({ length: 21 }, () => project(me)));
    const before = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    const res = await api(me).post("/api/lists", {
      sources: many.map((p) => ({ projectId: p.id })),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "A list reads 20 projects at most.",
    );
    const after = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    expect(after.lists).toHaveLength(before.lists.length);
    await ok(
      api(me).post("/api/lists", { sources: many.slice(0, 20).map((p) => ({ projectId: p.id })) }),
    );
  });

  it("take no twenty-first once a list has twenty", async () => {
    const me = await person("Full List");
    const many = await Promise.all(Array.from({ length: 21 }, () => project(me)));
    const { list } = await ok<{ list: { id: string } }>(
      api(me).post("/api/lists", { sources: many.slice(0, 20).map((p) => ({ projectId: p.id })) }),
    );
    const res = await api(me).post(`/api/lists/${list.id}/sources`, { projectId: many[20].id });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      "A list reads 20 projects at most.",
    );
    expect(await db.select().from(listSources).where(eq(listSources.listId, list.id))).toHaveLength(
      20,
    );
  });

  it("take a project once, also from two tabs at once", async () => {
    const me = await person("Twice Added");
    const one = await project(me);
    const two = await project(me);
    const list = await newList(me, one.id);
    const res = await api(me).post(`/api/lists/${list.id}/sources`, { projectId: one.id });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("A project is on the list twice.");
    // PGlite is one connection, so this proves the answer, not the lock.
    const both = await Promise.all([
      api(me).post(`/api/lists/${list.id}/sources`, { projectId: two.id }),
      api(me).post(`/api/lists/${list.id}/sources`, { projectId: two.id }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    const rows = await db.select().from(listSources).where(eq(listSources.listId, list.id));
    expect(rows.map((r) => r.projectId).sort()).toEqual([one.id, two.id].sort());
  });
});

describe("A list's preview", () => {
  it("counts what the list would show under the rules, and writes nothing", async () => {
    const me = await person("Previewer");
    const p = await project(me);
    const a = await task(me, p.id, "Urgent one");
    await task(me, p.id, "Plain one");
    const gone = await task(me, p.id, "Archived one");
    await ok(api(me).post(`/api/tasks/${gone.id}/archive`));
    const { property, option } = await shape(me, p.id);
    await ok(
      api(me).put(`/api/tasks/${a.id}/values/${property("Priority").id}`, {
        value: option("Priority", "Urgent"),
      }),
    );
    const rule = (name: string) => ({
      propertyId: property("Priority").id,
      op: "is",
      values: [option("Priority", name)],
    });
    const before = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    const count = async (rules: unknown[]) =>
      (
        await ok<{ count: number; source: { key: string } }>(
          api(me).post("/api/lists/preview", { projectId: p.id, filters: { rules } }),
        )
      ).count;
    expect(await count([])).toBe(2);
    expect(await count([rule("Urgent")])).toBe(1);
    expect(await count([rule("Low")])).toBe(0);
    const after = await ok<{ lists: unknown[] }>(api(me).get("/api/lists"));
    expect(after.lists).toHaveLength(before.lists.length);

    // The count is the list page's own: a list made with the rule shows that many.
    const { list } = await ok<{ list: { id: string } }>(
      api(me).post("/api/lists", {
        sources: [{ projectId: p.id, filters: { rules: [rule("Urgent")] } }],
      }),
    );
    expect(keysIn(await groupsOf(me, list.id))).toEqual([a.key]);
  });

  it("answers only a person, and only on their own project", async () => {
    const me = await person("Preview Owner");
    const stranger = await person("Preview Stranger");
    const p = await project(me);
    const theirs = await project(stranger);
    expect((await api(me).post("/api/lists/preview", { projectId: theirs.id })).status).toBe(404);
    const bot = await agent(me, p.id);
    expect((await bot.api.post("/api/lists/preview", { projectId: p.id })).status).toBe(403);
  });
});
