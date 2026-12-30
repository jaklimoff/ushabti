import { afterEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/test/db");
const { sql } = await import("drizzle-orm");
const { loadBoard, loadTaskDetail } = await import("@/lib/queries");
const { readInbox } = await import("@/lib/inbox-read");
const { api, ok, person, project, task } = await import("@/test/route");

/*
 * A read that waits for another costs a round trip. So these tests watch when
 * each statement is sent and when it is answered: two that are both out at
 * one moment share a trip.
 */

type Sent = { sql: string; from: number; to: number };

/** Every statement sent while `run` runs, with the steps it was out between. */
async function sentBy(run: () => Promise<unknown>) {
  const seen: Sent[] = [];
  let step = 0;
  const original = PGlite.prototype.query;
  const spy = vi.spyOn(PGlite.prototype, "query").mockImplementation(async function (
    this: PGlite,
    ...args: Parameters<PGlite["query"]>
  ) {
    const one = { sql: String(args[0]), from: step++, to: Infinity };
    seen.push(one);
    try {
      return await original.apply(this, args);
    } finally {
      one.to = step++;
    }
  } as PGlite["query"]);
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return seen;
}

/** The one statement that matches. */
function only(seen: Sent[], pattern: RegExp): Sent {
  const found = seen.filter((s) => pattern.test(s.sql));
  expect(found, String(pattern)).toHaveLength(1);
  return found[0];
}

const together = (a: Sent, b: Sent) => a.from < b.to && b.from < a.to;

const PROPERTIES = /from "properties" where/;

afterEach(() => vi.restoreAllMocks());

describe("Round trips", { timeout: 60_000 }, () => {
  it("a board reads its project row beside its members, properties and tasks", async () => {
    const owner = await person("Trip Owner");
    const p = await project(owner);
    await task(owner, p.id, "One");
    const seen = await sentBy(() => loadBoard(p.id, "owner", owner.id));
    const row = only(seen, /from "projects" where "projects"\."id" = \$1 limit/);
    expect(together(row, only(seen, PROPERTIES))).toBe(true);
    expect(together(row, only(seen, /from "project_members" inner join "users"/))).toBe(true);
    expect(together(row, only(seen, /from "views" where/))).toBe(true);
  });

  it("a board of a project that is gone still fails, and the route says 404", async () => {
    const owner = await person("Gone Owner");
    const none = "00000000-0000-4000-8000-000000000000";
    await expect(loadBoard(none, "owner", owner.id)).rejects.toThrow(`No project ${none}.`);
    expect((await api(owner).get(`/api/projects/${none}/board`)).status).toBe(404);
  });

  it("a task reads its properties beside its comments", async () => {
    const owner = await person("Detail Owner");
    const p = await project(owner);
    const t = await task(owner, p.id, "One");
    const seen = await sentBy(() => loadTaskDetail(t.id));
    expect(together(only(seen, PROPERTIES), only(seen, /from "comments"/))).toBe(true);
  });

  it("the task route asks who follows while it reads the task", async () => {
    const owner = await person("Follow Owner");
    const p = await project(owner);
    const t = await task(owner, p.id, "One");
    const seen = await sentBy(() => ok(api(owner).get(`/api/tasks/${t.id}`)));
    const follows = only(seen, /from "task_followers"/);
    const row = only(seen, /from "tasks" inner join "projects" .*left join "users"/);
    expect(together(follows, row)).toBe(true);
    expect(follows.from).toBeLessThan(only(seen, /from "comments"/).from);
  });

  it("the Inbox reads its cursor once, and hands it over to the millisecond", async () => {
    const owner = await person("Cursor Owner");
    await db.execute(
      sql`update users set inbox_seen_at = '2026-12-01T10:20:30.123987Z' where id = ${owner.id}`,
    );
    let seenAt: string | null = null;
    const seen = await sentBy(async () => {
      seenAt = (await readInbox({ id: owner.id, name: owner.name })).seenAt;
    });
    only(seen, /inbox_seen_at/);
    expect(seenAt).toBe("2026-12-01T10:20:30.123Z");
  });
});
