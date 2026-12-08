import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

/*
 * A retention change that would remove files: the count the question names,
 * and Yes, apply, which removes them before it answers. The page that asks is
 * `ProjectPanel.test.tsx`; the hourly pass is `file-sweep.test.ts`.
 */
const store = vi.hoisted(() => ({ removed: [] as string[] }));

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
vi.mock("@/lib/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/events")>()),
  publish: vi.fn(async () => {}),
}));
vi.mock("@/lib/storage", () => ({
  removeObject: async (key: string) => void store.removed.push(key),
}));

const { db } = await import("@/test/db");
const { attachments, tasks } = await import("@/db/schema");
const { api, join, ok, person, project, task } = await import("@/test/route");

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  for (const [k, v] of Object.entries({ S3_BUCKET: "b", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" }))
    vi.stubEnv(k, v);
  store.removed = [];
});
afterEach(() => vi.unstubAllEnvs());

async function file(projectId: string, taskId: string, mime: string, size: number) {
  const id = crypto.randomUUID();
  const key = `projects/${projectId}/${id}`;
  await db.insert(attachments).values({
    id,
    projectId,
    taskId,
    key,
    name: `${id}.bin`,
    mime,
    size,
    readyAt: new Date(Date.now() - 90 * DAY),
  });
  return { id, key };
}

async function archivedDaysAgo(taskId: string, days: number) {
  await db
    .update(tasks)
    .set({ archivedAt: new Date(Date.now() - days * DAY) })
    .where(eq(tasks.id, taskId));
}

async function removedAt(id: string) {
  const [row] = await db
    .select({ removedAt: attachments.removedAt })
    .from(attachments)
    .where(eq(attachments.id, id));
  return row.removedAt;
}

/** Two archived tasks: one 20 days ago with two videos, one 10 days ago with one. */
async function seeded() {
  const ada = await person("Ada Lovelace");
  const p = await project(ada);
  const old = await task(ada, p.id, "Old recording");
  const recent = await task(ada, p.id, "Recent recording");
  const open = await task(ada, p.id, "Still open");
  const files = {
    a: await file(p.id, old.id, "video/mp4", 300),
    b: await file(p.id, old.id, "video/quicktime", 200),
    c: await file(p.id, recent.id, "video/mp4", 100),
    shot: await file(p.id, old.id, "image/png", 50),
    live: await file(p.id, open.id, "video/mp4", 999),
  };
  await archivedDaysAgo(old.id, 20);
  await archivedDaysAgo(recent.id, 10);
  return { ada, p, files };
}

const due = (id: string, query: string) => `/api/projects/${id}/files/due?${query}`;

describe("What a retention change removes now", () => {
  it("counts the files, their bytes and their tasks by the sweep's own rule", async () => {
    const { ada, p } = await seeded();
    // Videos at the default 30 days: nothing is due yet.
    expect(await ok(api(ada).get(due(p.id, "video=30")))).toEqual({
      files: 0,
      bytes: 0,
      tasks: 0,
    });
    expect(await ok(api(ada).get(due(p.id, "video=15")))).toEqual({
      files: 2,
      bytes: 500,
      tasks: 1,
    });
    // The open task's video is never counted, and the image keeps.
    expect(await ok(api(ada).get(due(p.id, "video=5")))).toEqual({
      files: 3,
      bytes: 600,
      tasks: 2,
    });
    expect(await ok(api(ada).get(due(p.id, "video=5&image=1")))).toEqual({
      files: 4,
      bytes: 650,
      tasks: 2,
    });
  });

  it("is the owner's or an admin's, and refuses a rule it cannot read", async () => {
    const { ada, p } = await seeded();
    const linus = await person("Linus");
    await join(p.id, linus, "member");
    expect((await api(linus).get(due(p.id, "video=5"))).status).toBe(403);
    expect((await api(ada).get(due(p.id, "video=0"))).status).toBe(400);
    expect((await api(ada).get(due(p.id, "audio=3"))).status).toBe(400);
  });

  it("the count writes nothing and removes nothing", async () => {
    const { ada, p, files } = await seeded();
    await ok(api(ada).get(due(p.id, "video=5")));
    expect(await removedAt(files.a.id)).toBeNull();
    expect(store.removed).toEqual([]);
  });
});

describe("Yes, apply", () => {
  it("saves the rule and removes the due files before it answers", async () => {
    const { ada, p, files } = await seeded();
    const res = await ok(
      api(ada).patch(`/api/projects/${p.id}`, { fileRetention: { video: 15 }, apply: true }),
    );
    expect(res).toEqual({ ok: true, removed: 2 });
    expect(await removedAt(files.a.id)).not.toBeNull();
    expect(await removedAt(files.b.id)).not.toBeNull();
    expect(await removedAt(files.c.id)).toBeNull();
    expect(await removedAt(files.live.id)).toBeNull();
    expect(store.removed.sort()).toEqual([files.a.key, files.b.key].sort());
  });

  it("a save with no yes leaves the files to the hourly pass", async () => {
    const { ada, p, files } = await seeded();
    await ok(api(ada).patch(`/api/projects/${p.id}`, { fileRetention: { video: 15 } }));
    expect(await removedAt(files.a.id)).toBeNull();
    expect(store.removed).toEqual([]);
  });
});
