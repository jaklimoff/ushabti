import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
/* Every event the stream publishes, so a test can say a write rang nothing. */
const published: { projectId?: string }[] = [];
vi.mock("@/lib/events", async (load) => {
  const real = await load<typeof import("@/lib/events")>();
  return {
    ...real,
    publish: async (event: Parameters<typeof real.publish>[0]) => {
      published.push(event as { projectId?: string });
      await real.publish(event);
    },
  };
});

const { db } = await import("@/db");
const { activity, tasks } = await import("@/db/schema");
const { api, board, ok, person, project, task } = await import("@/test/route");

/*
 * Writing the value a task already holds changes nothing, so it writes
 * nothing, logs nothing and rings nothing. Agents set a status again to be
 * sure, and the Set… bar sets a value some picks already carry.
 */

type Property = { id: string; name: string; type: string; options: { id: string }[] };

async function setUp() {
  const me = await person();
  const p = await project(me);
  const r = api(me);
  await ok(r.post(`/api/projects/${p.id}/properties`, { name: "Note", type: "text" }));
  const props = (await board(me, p.id)).properties as Property[];
  const of = (name: string) => props.find((x) => x.name === name)!;
  return { me, p, r, status: of("Status"), note: of("Note") };
}

async function linesOf(ids: string[]) {
  return db
    .select({ taskId: activity.taskId })
    .from(activity)
    .where(and(inArray(activity.taskId, ids), eq(activity.kind, "value")));
}

async function updatedAtOf(id: string) {
  const [row] = await db.select({ updatedAt: tasks.updatedAt }).from(tasks).where(eq(tasks.id, id));
  return row.updatedAt.getTime();
}

beforeEach(() => {
  published.length = 0;
});

describe("PUT /api/tasks/{id}/values/{propertyId} of the held value", () => {
  it("adds no line, leaves updatedAt, publishes nothing and answers changed: false", async () => {
    const { me, p, r, status } = await setUp();
    const t = await task(me, p.id, "Held");
    const option = status.options[1].id;
    const first = await ok(r.put(`/api/tasks/${t.id}/values/${status.id}`, { value: option }));
    expect(first).toMatchObject({ value: option, dropped: [], changed: true });
    const lines = (await linesOf([t.id])).length;
    const stamp = await updatedAtOf(t.id);
    published.length = 0;

    const again = await ok(r.put(`/api/tasks/${t.id}/values/${status.id}`, { value: option }));
    expect(again).toEqual({ value: option, dropped: [], changed: false });
    expect((await linesOf([t.id])).length).toBe(lines);
    expect(await updatedAtOf(t.id)).toBe(stamp);
    expect(published.filter((e) => e.projectId === p.id)).toEqual([]);
  });

  it("counts an empty string over no value as the same", async () => {
    const { me, p, r, note } = await setUp();
    const t = await task(me, p.id, "Empty");
    const stamp = await updatedAtOf(t.id);
    const lines = (await linesOf([t.id])).length;
    published.length = 0;

    const put = await ok(r.put(`/api/tasks/${t.id}/values/${note.id}`, { value: "" }));
    expect(put.changed).toBe(false);
    expect(put.dropped).toEqual([]);
    expect((await linesOf([t.id])).length).toBe(lines);
    expect(await updatedAtOf(t.id)).toBe(stamp);
    expect(published.filter((e) => e.projectId === p.id)).toEqual([]);
  });
});

describe("POST /api/projects/{id}/tasks/values over tasks that hold the value", () => {
  it("writes and logs only the others, and set counts them", async () => {
    const { me, p, r, status } = await setUp();
    const a = await task(me, p.id, "A");
    const b = await task(me, p.id, "B");
    const c = await task(me, p.id, "C");
    const option = status.options[1].id;
    await ok(r.put(`/api/tasks/${a.id}/values/${status.id}`, { value: option }));
    await ok(r.put(`/api/tasks/${b.id}/values/${status.id}`, { value: option }));
    const before = await linesOf([a.id, b.id, c.id]);
    const stampA = await updatedAtOf(a.id);

    const set = await ok(
      r.post(`/api/projects/${p.id}/tasks/values`, {
        taskIds: [a.id, b.id, c.id],
        propertyId: status.id,
        value: option,
      }),
    );
    expect(set.set).toBe(1);
    const after = await linesOf([a.id, b.id, c.id]);
    expect(after.length - before.length).toBe(1);
    expect(after.filter((l) => l.taskId === c.id).length).toBe(1);
    expect(await updatedAtOf(a.id)).toBe(stampA);
  });

  it("with every task holding the value, writes nothing and publishes nothing", async () => {
    const { me, p, r, status } = await setUp();
    const a = await task(me, p.id, "A");
    const option = status.options[1].id;
    await ok(r.put(`/api/tasks/${a.id}/values/${status.id}`, { value: option }));
    published.length = 0;

    const set = await ok(
      r.post(`/api/projects/${p.id}/tasks/values`, {
        taskIds: [a.id],
        propertyId: status.id,
        value: option,
      }),
    );
    expect(set.set).toBe(0);
    expect(published.filter((e) => e.projectId === p.id)).toEqual([]);
  });
});
