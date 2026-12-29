import { expect, describe, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { api, board, ok, person, project, task } = await import("@/test/route");
const { PARENT_KEY } = await import("@/lib/filters");

/*
 * A page with no board names the tasks its rules point at from what the
 * server sends for those rules: a live one, an archived one, and never a
 * deleted one, which is the only task a chip may call deleted.
 */

type Named = { id: string; key: string; title: string; archivedAt: string | null };

async function seeded() {
  const me = await person("Rule Namer");
  const p = await project(me);
  const live = await task(me, p.id, "Live one");
  const archived = await task(me, p.id, "Archived one");
  const deleted = await task(me, p.id, "Deleted one");
  const plain = await task(me, p.id, "Nobody points here");
  await ok(api(me).post(`/api/tasks/${archived.id}/archive`));
  await ok(api(me).del(`/api/tasks/${deleted.id}`));
  const { property } = await ok<{ property: { id: string } }>(
    api(me).post(`/api/projects/${p.id}/properties`, { name: "Duplicate of", type: "relation" }),
  );
  const filters = {
    rules: [
      { propertyId: property.id, op: "is", values: [archived.id, deleted.id] },
      { propertyId: PARENT_KEY, op: "is_not", values: [live.id] },
    ],
  };
  return { me, p, live, archived, deleted, plain, filters };
}

const keys = (tasks: Named[]) => tasks.map((t) => t.key).sort();

describe("The tasks a rule points at", () => {
  it("come with Settings, live and archived, and no other task", async () => {
    const { me, p, live, archived, filters } = await seeded();
    const read = async () =>
      (await ok<{ ruleTasks: Named[] }>(api(me).get(`/api/projects/${p.id}/settings`))).ruleTasks;
    expect(await read()).toEqual([]);

    const { views } = await board(me, p.id);
    await ok(api(me).patch(`/api/views/${views[0].id}`, { filters }));
    const named = await read();
    expect(keys(named)).toEqual([live.key, archived.key].sort());
    expect(named.find((t) => t.id === archived.id)).toMatchObject({
      title: "Archived one",
      archivedAt: expect.any(String),
    });
  });

  it("come with a list's source, live and archived, and no other task", async () => {
    const { me, p, live, archived, filters } = await seeded();
    const { source } = await ok<{ source: { ruleTasks: Named[] } }>(
      api(me).post("/api/lists/preview", { projectId: p.id, filters }),
    );
    expect(keys(source.ruleTasks)).toEqual([live.key, archived.key].sort());
  });
});

describe("GET /api/projects/{id}/tasks/names", () => {
  it("names every task that is not deleted, to a member only", async () => {
    const { me, p, live, archived, plain } = await seeded();
    const path = `/api/projects/${p.id}/tasks/names`;
    const { tasks } = await ok<{ tasks: Named[] }>(api(me).get(path));
    expect(keys(tasks)).toEqual([live.key, archived.key, plain.key].sort());
    expect(tasks[0]).not.toHaveProperty("description");
    expect((await api(await person("Stranger")).get(path)).status).toBe(404);
  });
});
