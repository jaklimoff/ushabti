import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

/*
 * The hourly sweep over real rows, in PGlite, with a fake store. The lock
 * that makes a second replica skip is `file-sweep-lock.test.ts`.
 */
const store = vi.hoisted(() => ({
  removed: [] as string[],
  /** What the row said at the moment its object was asked to go. */
  markedFirst: [] as boolean[],
  refuse: new Set<string>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
vi.mock("@/lib/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/events")>()),
  publish: vi.fn(async () => {}),
}));
vi.mock("@/lib/storage", async () => {
  const { db } = await import("@/test/db");
  const { attachments } = await import("@/db/schema");
  return {
    removeObject: async (key: string) => {
      const [row] = await db
        .select({ removedAt: attachments.removedAt })
        .from(attachments)
        .where(eq(attachments.key, key));
      store.markedFirst.push(Boolean(row?.removedAt));
      if (store.refuse.has(key)) throw new Error("The store said no.");
      store.removed.push(key);
    },
  };
});

const { db } = await import("@/test/db");
const {
  activity,
  activityConcerns,
  attachments,
  comments,
  descriptionVersions,
  taskFollowers,
  tasks,
} = await import("@/db/schema");
const { api, join, ok, person, project, task } = await import("@/test/route");
const { sweepFiles } = await import("@/lib/file-sweep");

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-08T12:00:00Z");

beforeEach(() => {
  for (const [k, v] of Object.entries({ S3_BUCKET: "b", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" }))
    vi.stubEnv(k, v);
  store.removed = [];
  store.markedFirst = [];
  store.refuse = new Set();
});
afterEach(() => vi.unstubAllEnvs());

async function file(projectId: string, taskId: string, name: string, mime: string) {
  const id = crypto.randomUUID();
  const key = `projects/${projectId}/${id}`;
  await db.insert(attachments).values({
    id,
    projectId,
    taskId,
    key,
    name,
    mime,
    size: 1024,
    readyAt: new Date(NOW.getTime() - 60 * DAY),
  });
  return { id, key };
}

async function archivedDaysAgo(taskId: string, days: number | null) {
  await db
    .update(tasks)
    .set({ archivedAt: days === null ? null : new Date(NOW.getTime() - days * DAY) })
    .where(eq(tasks.id, taskId));
}

async function removedAt(id: string) {
  const [row] = await db
    .select({ removedAt: attachments.removedAt })
    .from(attachments)
    .where(eq(attachments.id, id));
  return row.removedAt;
}

describe("the file sweep", () => {
  it("marks the due files, then removes their objects, with one system line each and no Inbox", async () => {
    const ada = await person("Ada Lovelace");
    const grace = await person("Grace Hopper");
    const p = await project(ada);
    await join(p.id, grace, "member");
    await ok(api(ada).patch(`/api/projects/${p.id}`, { fileRetention: { video: 1, image: 3 } }));

    const t = await task(ada, p.id, "Had a recording");
    const video = await file(p.id, t.id, "bug-repro.mov", "video/quicktime");
    const image = await file(p.id, t.id, "shot.png", "image/png");
    const pdf = await file(p.id, t.id, "notes.pdf", "application/pdf");
    const body = `@Grace Hopper see ![bug-repro.mov](/api/attachments/${video.id})`;
    await ok(api(ada).patch(`/api/tasks/${t.id}`, { description: body }));
    await ok(api(ada).post(`/api/tasks/${t.id}/comments`, { body }));
    await ok(api(ada).post(`/api/tasks/${t.id}/archive`));
    await archivedDaysAgo(t.id, 2);

    // Grace follows the task, so a line that rang anybody would ring her.
    const following = await db
      .select({ userId: taskFollowers.userId })
      .from(taskFollowers)
      .where(eq(taskFollowers.taskId, t.id));
    expect(following.map((f) => f.userId)).toContain(grace.id);

    const before = {
      versions: await db.select().from(descriptionVersions),
      comments: await db.select().from(comments),
    };

    expect(await sweepFiles(NOW)).toEqual({ swept: true, removed: 1 });

    // The video's day is up; the image has a day to go; other files are kept.
    expect(await removedAt(video.id)).toEqual(NOW);
    expect(await removedAt(image.id)).toBeNull();
    expect(await removedAt(pdf.id)).toBeNull();
    expect(store.removed).toEqual([video.key]);
    expect(store.markedFirst).toEqual([true]);

    const lines = await db
      .select()
      .from(activity)
      .where(and(eq(activity.taskId, t.id), eq(activity.kind, "attachment")));
    expect(lines).toHaveLength(1);
    expect(lines[0].actorId).toBeNull();
    expect(lines[0].data).toMatchObject({
      action: "removed",
      attachmentId: video.id,
      name: "bug-repro.mov",
      swept: true,
      // The days since the archive, as the quiet line says, not the rule's one.
      days: 2,
    });
    expect(
      await db.select().from(activityConcerns).where(eq(activityConcerns.activityId, lines[0].id)),
    ).toEqual([]);

    // The words that name the file stay as they were.
    const [after] = await db.select().from(tasks).where(eq(tasks.id, t.id));
    expect(after.description).toBe(body);
    expect(await db.select().from(descriptionVersions)).toEqual(before.versions);
    expect(await db.select().from(comments)).toEqual(before.comments);

    // A second pass finds nothing more to do and writes nothing more.
    expect(await sweepFiles(NOW)).toEqual({ swept: true, removed: 0 });
    expect(store.removed).toEqual([video.key]);
  });

  it("leaves the files of a task that was put back, or is in the drawer", async () => {
    const ada = await person("Ada Lovelace");
    const p = await project(ada);
    await ok(api(ada).patch(`/api/projects/${p.id}`, { fileRetention: { video: 1 } }));

    const back = await task(ada, p.id, "Put back");
    const kept = await file(p.id, back.id, "a.mp4", "video/mp4");
    await archivedDaysAgo(back.id, null);

    const deleted = await task(ada, p.id, "Deleted");
    const inDrawer = await file(p.id, deleted.id, "b.mp4", "video/mp4");
    await archivedDaysAgo(deleted.id, 10);
    await db.update(tasks).set({ deletedAt: NOW }).where(eq(tasks.id, deleted.id));

    const fresh = await task(ada, p.id, "Archived today");
    const young = await file(p.id, fresh.id, "c.mp4", "video/mp4");
    await archivedDaysAgo(fresh.id, 0.5);

    await sweepFiles(NOW);
    expect(await removedAt(kept.id)).toBeNull();
    expect(await removedAt(inDrawer.id)).toBeNull();
    expect(await removedAt(young.id)).toBeNull();
  });

  it("an object that will not go is logged and left, and its row stays marked", async () => {
    const ada = await person("Ada Lovelace");
    const p = await project(ada);
    await ok(api(ada).patch(`/api/projects/${p.id}`, { fileRetention: { video: 1 } }));
    const t = await task(ada, p.id, "Stubborn");
    const video = await file(p.id, t.id, "stuck.webm", "video/webm");
    await archivedDaysAgo(t.id, 3);
    store.refuse.add(video.key);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await sweepFiles(NOW)).toMatchObject({ swept: true });
    expect(await removedAt(video.id)).toEqual(NOW);
    expect(store.markedFirst).toContain(true);
    const said = err.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    expect(said).toContainEqual(expect.objectContaining({ at: "bucket-remove", key: video.key }));
    err.mockRestore();
  });

  it("does nothing with attachments off", async () => {
    vi.stubEnv("S3_BUCKET", "");
    expect(await sweepFiles(NOW)).toEqual({ swept: false, removed: 0 });
  });
});
