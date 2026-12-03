import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => import("@/test/headers"));

/*
 * Five writes that read and then wrote, each with a second write landing in
 * between. PGlite is one connection, so a write that would wait for a lock
 * on the server runs at the hook instead: the hook stands for the write that
 * got there first. Each hook fires once.
 */
const hook = vi.hoisted(() => ({
  /** After a route has found which project a task or a comment is in. */
  afterProject: null as null | (() => Promise<void>),
  /** Inside the project lock, before the work under it. */
  inLock: null as null | (() => Promise<void>),
  /** Before the tasks a write is about to change are held. */
  beforeHold: null as null | (() => Promise<void>),
  /** Inside the sweep, just before it deletes the tasks. */
  beforeTaskDelete: null as null | ((tx: unknown) => Promise<void>),
  /** Makes the next run of first options fail. */
  failRanks: false,
  locks: [] as string[],
  removed: [] as string[],
}));

function once<K extends "afterProject" | "inLock" | "beforeHold">(key: K) {
  const run = hook[key];
  hook[key] = null;
  return run ? run() : Promise.resolve();
}

vi.mock("@/db", async () => {
  const real = await import("@/test/db");
  const { tasks } = await import("@/db/schema");
  type Tx = typeof real.db;
  /* The sweep's delete of the tasks waits for the hook, so a write lands
     between the rows it took and the statement that takes them away. */
  const watched = (tx: Tx) =>
    new Proxy(tx, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key !== "delete") return typeof value === "function" ? value.bind(target) : value;
        return (table: unknown) => {
          const builder = target.delete(table as never);
          const before = hook.beforeTaskDelete;
          if (table !== tasks || !before) return builder;
          hook.beforeTaskDelete = null;
          return {
            where: (w: never) => ({
              returning: (r: never) => before(target).then(() => builder.where(w).returning(r)),
            }),
          };
        };
      },
    });
  const db = new Proxy(real.db, {
    get(target, key) {
      if (key === "transaction") {
        return (run: (tx: Tx) => Promise<unknown>, config?: unknown) =>
          target.transaction((tx) => run(watched(tx as unknown as Tx)), config as never);
      }
      return Reflect.get(target, key);
    },
  });
  return { ...real, db };
});

vi.mock("@/lib/storage", () => ({
  removeObject: async (key: string) => void hook.removed.push(key),
}));

vi.mock("@/lib/queries", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/queries")>();
  return {
    ...real,
    taskProjectId: async (id: string) => {
      const read = await real.taskProjectId(id);
      await once("afterProject");
      return read;
    },
    taskProjectIdEvenDeleted: async (id: string) => {
      const read = await real.taskProjectIdEvenDeleted(id);
      await once("afterProject");
      return read;
    },
    withProjectLock: <T>(projectId: string, work: (tx: import("@/lib/queries").Tx) => Promise<T>) =>
      real.withProjectLock(projectId, async (tx) => {
        hook.locks.push(projectId);
        await once("inLock");
        return work(tx);
      }),
  };
});

vi.mock("@/lib/hidden", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/hidden")>();
  return {
    ...real,
    lockTasks: async (tx: Parameters<typeof real.lockTasks>[0], ids: string[]) => {
      await once("beforeHold");
      return real.lockTasks(tx, ids);
    },
  };
});

vi.mock("@/lib/rank", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/rank")>();
  return {
    ...real,
    rankSequence: (count: number) => {
      if (hook.failRanks) {
        hook.failRanks = false;
        throw new Error("the options could not be written");
      }
      return real.rankSequence(count);
    },
  };
});

const { db } = await import("@/db");
const { activity, attachments, comments, projects, tasks, taskValues } =
  await import("@/db/schema");
const { sweepDeleted } = await import("@/lib/queries");
const { api, board, ok, person, project, task } = await import("@/test/route");

type Option = { id: string; name: string };
type Property = { id: string; name: string; type: string; options: Option[] };
type Board = { properties: Property[]; cardView: { rows: Record<string, { place: string }> } };

async function setUp() {
  const owner = await person("Race Owner");
  const p = await project(owner);
  const read = async () => (await board(owner, p.id)) as Board;
  return { owner, p, me: api(owner), read };
}

async function lines(projectId: string, kind: string) {
  return db
    .select({ taskId: activity.taskId, data: activity.data })
    .from(activity)
    .where(and(eq(activity.projectId, projectId), eq(activity.kind, kind)));
}

/** A deleted task past its window, with one file on it. */
async function expiredWithFile(owner: Awaited<ReturnType<typeof person>>, projectId: string) {
  const { id } = await task(owner, projectId, "Gone for a month");
  await ok(api(owner).del(`/api/tasks/${id}`));
  await db.execute(sql`update tasks set deleted_at = now() - interval '31 days' where id = ${id}`);
  const key = `projects/${projectId}/${id}/notes.txt`;
  await db.insert(attachments).values({
    projectId,
    taskId: id,
    key,
    name: "notes.txt",
    mime: "text/plain",
    size: 5,
  });
  return { id, key };
}

describe("A restore that races the sweep", () => {
  it("finds the task gone when the sweep took it first, and writes no line", async () => {
    const { owner, p, me } = await setUp();
    const { id, key } = await expiredWithFile(owner, p.id);
    hook.afterProject = async () => {
      expect(await sweepDeleted(p.id)).toBe(1);
    };

    const res = await me.post(`/api/tasks/${id}/restore`);

    expect(hook.afterProject).toBeNull();
    expect(res.status).toBe(404);
    expect(await db.select().from(tasks).where(eq(tasks.id, id))).toEqual([]);
    expect(await db.select().from(attachments).where(eq(attachments.key, key))).toEqual([]);
    const restored = (await lines(p.id, "deleted")).filter(
      (l) => (l.data as { action?: string }).action === "restored",
    );
    expect(restored).toEqual([]);
  });

  it("takes the files with the very tasks it took, never a task without them", async () => {
    const { owner, p } = await setUp();
    const { id, key } = await expiredWithFile(owner, p.id);
    hook.removed = [];
    for (const [k, v] of Object.entries({ S3_BUCKET: "b", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" }))
      vi.stubEnv(k, v);
    /* On the server a put back waits for the row the sweep holds. Here it
       writes in that moment anyway: the sweep must still take the task with
       its files, rather than keep the task and lose them. */
    hook.beforeTaskDelete = async (tx) => {
      await (tx as typeof db).update(tasks).set({ deletedAt: null }).where(eq(tasks.id, id));
    };

    expect(await sweepDeleted(p.id)).toBe(1);
    await new Promise((done) => setTimeout(done, 20));

    expect(hook.beforeTaskDelete).toBeNull();
    expect(await db.select().from(tasks).where(eq(tasks.id, id))).toEqual([]);
    expect(await db.select().from(attachments).where(eq(attachments.key, key))).toEqual([]);
    expect(hook.removed).toEqual([key]);
    vi.unstubAllEnvs();
  });

  it("keeps the task and its files when the put back came first", async () => {
    const { owner, p, me } = await setUp();
    const { id, key } = await expiredWithFile(owner, p.id);

    await ok(me.post(`/api/tasks/${id}/restore`));
    expect(await sweepDeleted(p.id)).toBe(0);

    expect(await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id))).toEqual([{ id }]);
    expect(
      await db.select({ key: attachments.key }).from(attachments).where(eq(attachments.key, key)),
    ).toEqual([{ key }]);
  });
});

describe("A column archive", () => {
  it("archives only what is still live and still in the column once the rows are held", async () => {
    const { owner, p, me, read } = await setUp();
    const status = (await read()).properties.find((x) => x.name === "Status")!;
    const [doing, other] = status.options;
    const stays = await task(owner, p.id, "Stays in the column");
    const leaves = await task(owner, p.id, "Dragged out");
    const deleted = await task(owner, p.id, "Deleted in the moment");
    for (const t of [stays, leaves, deleted]) {
      await ok(me.put(`/api/tasks/${t.id}/values/${status.id}`, { value: doing.id }));
    }

    hook.beforeHold = async () => {
      await db
        .update(taskValues)
        .set({ value: other.id })
        .where(and(eq(taskValues.taskId, leaves.id), eq(taskValues.propertyId, status.id)));
      await db.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, deleted.id));
    };
    const said = await ok(
      me.post(`/api/projects/${p.id}/archive`, { propertyId: status.id, value: doing.id }),
    );

    expect(hook.beforeHold).toBeNull();
    expect(said.archived).toBe(1);
    const rows = await db
      .select({ id: tasks.id, archivedAt: tasks.archivedAt })
      .from(tasks)
      .where(eq(tasks.projectId, p.id));
    const archived = rows.filter((r) => r.archivedAt).map((r) => r.id);
    expect(archived).toEqual([stays.id]);
    expect((await lines(p.id, "archive")).map((l) => l.taskId)).toEqual([stays.id]);
  });

  it("leaves a named task that was deleted in the moment alone", async () => {
    const { owner, p, me } = await setUp();
    const keep = await task(owner, p.id, "Archived");
    const gone = await task(owner, p.id, "Deleted first");
    hook.beforeHold = async () => {
      await db.update(tasks).set({ deletedAt: new Date() }).where(eq(tasks.id, gone.id));
    };

    const said = await ok(
      me.post(`/api/projects/${p.id}/archive`, { taskIds: [keep.id, gone.id] }),
    );

    expect(said.archived).toBe(1);
    expect((await lines(p.id, "archive")).map((l) => l.taskId)).toEqual([keep.id]);
    const [row] = await db.select({ a: tasks.archivedAt }).from(tasks).where(eq(tasks.id, gone.id));
    expect(row.a).toBeNull();
  });
});

describe("Two deletes of one comment", () => {
  it("write one line, and the second answers as a missing comment", async () => {
    const { owner, p, me } = await setUp();
    const t = await task(owner, p.id, "Talked about");
    const { comment } = await ok<{ comment: { id: string } }>(
      me.post(`/api/tasks/${t.id}/comments`, { body: "Said twice" }),
    );

    let first: Response | null = null;
    hook.afterProject = async () => {
      first = await me.del(`/api/comments/${comment.id}`);
    };
    const second = await me.del(`/api/comments/${comment.id}`);

    expect(hook.afterProject).toBeNull();
    expect(first!.status).toBe(200);
    expect(second.status).toBe(404);
    expect(await db.select().from(comments).where(eq(comments.id, comment.id))).toEqual([]);
    const deletedLines = (await lines(p.id, "comment")).filter(
      (l) => (l.data as { action?: string }).action === "deleted",
    );
    expect(deletedLines).toHaveLength(1);
  });
});

describe("The card view", () => {
  it("keeps both of two card toggles that land at once", async () => {
    const { p, me, read } = await setUp();
    const props = (await read()).properties;
    const priority = props.find((x) => x.name === "Priority")!;
    const before = (await read()).cardView.rows;
    const other = props.find((x) => x.id !== priority.id && before[x.id]?.place !== "off")!;
    expect(before[priority.id].place).not.toBe("off");
    expect(before[other.id]?.place).not.toBe("off");

    hook.locks = [];
    /* The other toggle held the lock first and wrote its card view. */
    hook.inLock = async () => {
      const [row] = await db
        .select({ cardView: projects.cardView })
        .from(projects)
        .where(eq(projects.id, p.id));
      const view = row.cardView as { rows: Record<string, object> } | null;
      const rows = { ...(view?.rows ?? before), [other.id]: { place: "off", mode: "text" } };
      await db
        .update(projects)
        .set({ cardView: { ...(view ?? {}), rows } as never })
        .where(eq(projects.id, p.id));
    };
    await ok(me.patch(`/api/properties/${priority.id}`, { showOnCard: false }));

    expect(hook.inLock).toBeNull();
    expect(hook.locks).toContain(p.id);
    const after = (await read()).cardView.rows;
    expect(after[priority.id].place).toBe("off");
    expect(after[other.id].place).toBe("off");
  });

  it("writes PATCH /card-view under the project lock", async () => {
    const { p, me, read } = await setUp();
    const priority = (await read()).properties.find((x) => x.name === "Priority")!;
    const view = (await read()).cardView;

    hook.locks = [];
    await ok(
      me.patch(`/api/projects/${p.id}/card-view`, {
        cardView: {
          ...view,
          rows: { ...view.rows, [priority.id]: { place: "off", mode: "text" } },
        },
      }),
    );

    expect(hook.locks).toEqual([p.id]);
    expect((await read()).cardView.rows[priority.id].place).toBe("off");
  });
});

describe("A new property with its first options", () => {
  it("is not written at all when its options fail", async () => {
    const { p, me, read } = await setUp();
    hook.failRanks = true;

    const res = await me.post(`/api/projects/${p.id}/properties`, {
      name: "Half made",
      type: "select",
      options: ["One", "Two"],
    });

    expect(hook.failRanks).toBe(false);
    expect(res.status).toBe(500);
    expect((await read()).properties.find((x) => x.name === "Half made")).toBeUndefined();
  });

  it("is written with them when they go in", async () => {
    const { p, me, read } = await setUp();
    await ok(
      me.post(`/api/projects/${p.id}/properties`, {
        name: "Whole",
        type: "select",
        options: ["One", "Two"],
      }),
    );
    const made = (await read()).properties.find((x) => x.name === "Whole")!;
    expect(made.options.map((o) => o.name)).toEqual(["One", "Two"]);
  });
});
