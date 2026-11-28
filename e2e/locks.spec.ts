import { expect, test, type APIResponse, type Page } from "@playwright/test";
import type { Client } from "pg";
import { createProject, inDatabase, register, unique } from "./helpers";

/*
 * A row lock of the strong kind conflicts with the key share a foreign key
 * check takes. A move held the project and waited for a task, while a value
 * write held the task and waited for the project to log its feed line, and
 * Postgres killed one of them. Each case here holds one row on a second
 * connection, lets the app block on it, and then has that connection write a
 * row whose foreign key points at what the app holds. Both must go through.
 */

type Setup = { projectId: string; taskId: string; userId: string; assigneeId: string };

async function setUp(page: Page): Promise<Setup> {
  await register(page, "Lock Person");
  const projectId = await createProject(page, unique("Locks"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Held" },
  });
  expect(made.status()).toBe(201);
  const taskId = (await made.json()).task.id as string;
  return inDatabase(async (c) => {
    const owner = await c.query<{ id: string }>(
      "select owner_id as id from projects where id = $1",
      [projectId],
    );
    const person = await c.query<{ id: string }>(
      "select id from properties where project_id = $1 and type = 'person' limit 1",
      [projectId],
    );
    return { projectId, taskId, userId: owner.rows[0].id, assigneeId: person.rows[0].id };
  });
}

/**
 * Waits until `atLeast` other backends wait on this connection: on a lock it
 * holds, or on a backend that waits on it in turn, since a request queued
 * behind the project lock waits on the request that holds it.
 */
async function blockedBy(holder: Client, atLeast = 1) {
  const { rows } = await holder.query<{ pid: number }>("select pg_backend_pid() as pid");
  const pid = rows[0].pid;
  await inDatabase(async (watch) => {
    await expect
      .poll(
        async () => {
          const r = await watch.query<{ n: number }>(
            `with recursive waiting(pid) as (
               select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))
               union
               select a.pid from pg_stat_activity a, waiting w
                where w.pid = any(pg_blocking_pids(a.pid))
             )
             select count(*)::int as n from waiting`,
            [pid],
          );
          return r.rows[0].n;
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(atLeast);
  });
}

/**
 * Holds a row with `lock`, sends each request in turn, each once the ones
 * before it wait, and then runs `write` on the same connection and commits.
 * Every lock ends in the `finally`, whatever happened.
 */
async function race(
  lock: [string, unknown[]],
  send: (() => Promise<APIResponse>) | (() => Promise<APIResponse>)[],
  write?: [string, unknown[]],
): Promise<{ answer: APIResponse; answers: APIResponse[]; wrote: number }> {
  const sends = Array.isArray(send) ? send : [send];
  return inDatabase(async (c) => {
    await c.query("set lock_timeout = '5s'");
    await c.query("begin");
    const out: Promise<APIResponse>[] = [];
    try {
      await c.query(lock[0], lock[1]);
      for (const next of sends) {
        out.push(next());
        await blockedBy(c, out.length);
      }
      const wrote = write ? ((await c.query(write[0], write[1])).rowCount ?? 0) : 0;
      await c.query("commit");
      const answers = await Promise.all(out);
      return { answer: answers[0], answers, wrote };
    } finally {
      await c.query("rollback").catch(() => {});
      await Promise.allSettled(out);
    }
  });
}

async function viewsOf(projectId: string) {
  return inDatabase(async (c) => {
    const r = await c.query<{ id: string; is_default: boolean; config: unknown }>(
      "select id, is_default, config from views where project_id = $1",
      [projectId],
    );
    return r.rows;
  });
}

async function makeView(page: Page, projectId: string, name: string): Promise<string> {
  const made = await page.request.post(`/api/projects/${projectId}/views`, {
    data: { name, kind: "list" },
  });
  expect(made.status()).toBe(201);
  return (await made.json()).view.id as string;
}

test("a card moved while its row is held goes through while a feed line is written", async ({
  page,
}) => {
  const s = await setUp(page);
  const { answer, wrote } = await race(
    ["select 1 from tasks where id = $1 for no key update", [s.taskId]],
    () => page.request.post(`/api/tasks/${s.taskId}/move`, { data: {} }),
    [
      "insert into activity (project_id, task_id, kind) values ($1, $2, 'comment')",
      [s.projectId, s.taskId],
    ],
  );
  expect(answer.status()).toBe(200);
  expect(wrote).toBe(1);
});

test("a value written while its row is held goes through while a comment is written", async ({
  page,
}) => {
  const s = await setUp(page);
  const url = `/api/tasks/${s.taskId}/values/${s.assigneeId}`;
  const first = await page.request.put(url, { data: { value: s.userId } });
  expect(first.status()).toBe(200);
  const { answer, wrote } = await race(
    [
      "select 1 from task_values where task_id = $1 and property_id = $2 for no key update",
      [s.taskId, s.assigneeId],
    ],
    // A write of the value the task already holds is skipped and never waits.
    () => page.request.put(url, { data: { value: null } }),
    [
      "insert into comments (task_id, author_id, body) values ($1, $2, 'Meanwhile')",
      [s.taskId, s.userId],
    ],
  );
  expect(answer.status()).toBe(200);
  expect(wrote).toBe(1);
});

test("a project dragged on Home goes through while its person writes a comment", async ({
  page,
}) => {
  const s = await setUp(page);
  const { answer, wrote } = await race(
    [
      "select 1 from project_members where project_id = $1 and user_id = $2 for no key update",
      [s.projectId, s.userId],
    ],
    () => page.request.patch(`/api/projects/${s.projectId}/position`, { data: { afterId: null } }),
    [
      "insert into comments (task_id, author_id, body) values ($1, $2, 'Meanwhile')",
      [s.taskId, s.userId],
    ],
  );
  expect(answer.status()).toBe(200);
  expect(wrote).toBe(1);
});

test("two views made the main one at once leave the project with one main view", async ({
  page,
}) => {
  const s = await setUp(page);
  const [main] = (await viewsOf(s.projectId)).filter((v) => v.is_default);
  const a = await makeView(page, s.projectId, "First");
  const b = await makeView(page, s.projectId, "Second");
  const { answers } = await race(
    ["select 1 from views where id = $1 for no key update", [main.id]],
    [
      () => page.request.patch(`/api/views/${a}`, { data: { isDefault: true } }),
      () => page.request.patch(`/api/views/${b}`, { data: { isDefault: true } }),
    ],
  );
  expect(answers.map((r) => r.status())).toEqual([200, 200]);
  const mains = (await viewsOf(s.projectId)).filter((v) => v.is_default).map((v) => v.id);
  expect(mains).toHaveLength(1);
  expect([a, b]).toContain(mains[0]);
});

test("a sort saved while a rule is promoted on the same view keeps both", async ({ page }) => {
  const s = await setUp(page);
  const v = await makeView(page, s.projectId, "Shared");
  const rule = { propertyId: s.assigneeId, op: "is", values: [s.userId] };
  const lens = await page.request.put(`/api/views/${v}/lens`, {
    data: { filters: { rules: [rule] } },
  });
  expect(lens.status()).toBe(200);
  const sort = { columnId: "_title", direction: "asc" };
  const { answers } = await race(
    ["select 1 from views where id = $1 for no key update", [v]],
    [
      () => page.request.patch(`/api/views/${v}`, { data: { sort } }),
      () => page.request.post(`/api/views/${v}/lens/promote`),
    ],
  );
  expect(answers.map((r) => r.status())).toEqual([200, 200]);
  const [row] = (await viewsOf(s.projectId)).filter((x) => x.id === v);
  const config = row.config as { filters?: { rules?: unknown[] }; sort?: unknown };
  expect(config.sort).toEqual(sort);
  expect(config.filters?.rules).toEqual([expect.objectContaining(rule)]);
});
