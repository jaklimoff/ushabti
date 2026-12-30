import { expect, type APIResponse, type Page } from "@playwright/test";
import type { Client } from "pg";
import { agentApi, createProject, inDatabase, makeAgent, register, test, unique } from "./helpers";

/*
 * A comment and a report that cross on one task, on a real database. The
 * report hands over what people wrote since the last one, and the comment
 * route and the report both stamp their moment under the task's row. A
 * second connection holds that row while both requests queue behind it, in
 * one order and then the other; the comment must come with exactly one of
 * the two reports that follow.
 */

type Said = { id: string; body: string };
type Report = { said: Said[] };

async function setUp(page: Page) {
  await register(page, "Said Person");
  const projectId = await createProject(page, unique("Said"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Steered" },
  });
  expect(made.status()).toBe(201);
  const taskId = (await made.json()).task.id as string;
  const bot = agentApi(page.request, (await makeAgent(page, projectId, "Builder")).token);
  const claimed = await bot.post(`/api/tasks/${taskId}/run`, { goal: "Work" });
  expect(claimed.status()).toBe(201);
  const runId = (await claimed.json()).run.id as string;
  const report = () => bot.patch(`/api/runs/${runId}`, { step: "Working" });
  const comment = (body: string) =>
    page.request.post(`/api/tasks/${taskId}/comments`, { data: { body } });
  return { taskId, report, comment };
}

/** Waits until `atLeast` backends wait on the row this connection holds, or on a waiter of it. */
async function blockedBy(holder: Client, atLeast: number) {
  const { rows } = await holder.query<{ pid: number }>("select pg_backend_pid() as pid");
  await inDatabase(async (watch) => {
    await expect
      .poll(
        async () => {
          /* A second waiter on a row waits on the first, not on the holder. */
          const r = await watch.query<{ n: number }>(
            `with recursive waiting(pid) as (
               select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))
               union
               select a.pid from pg_stat_activity a, waiting w
                where w.pid = any(pg_blocking_pids(a.pid))
             )
             select count(*)::int as n from waiting`,
            [rows[0].pid],
          );
          return r.rows[0].n;
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(atLeast);
  });
}

/** Holds the task's row, sends each request once the ones before it wait, then lets go. */
async function crossed(taskId: string, sends: (() => Promise<APIResponse>)[]) {
  return inDatabase(async (c) => {
    await c.query("set lock_timeout = '10s'");
    await c.query("begin");
    const out: Promise<APIResponse>[] = [];
    try {
      await c.query("select 1 from tasks where id = $1 for no key update", [taskId]);
      for (const send of sends) {
        out.push(send());
        await blockedBy(c, out.length);
      }
      await c.query("commit");
      return await Promise.all(out);
    } finally {
      await c.query("rollback").catch(() => {});
      await Promise.allSettled(out);
    }
  });
}

const bodies = async (answer: APIResponse) => {
  expect(answer.status()).toBe(200);
  return ((await answer.json()) as Report).said.map((s) => s.body);
};

test("a comment that waits behind a report comes with the next report", async ({ page }) => {
  const s = await setUp(page);
  const [report, comment] = await crossed(s.taskId, [s.report, () => s.comment("Late word")]);
  expect(comment.status()).toBe(201);
  const crossing = await bodies(report);
  const next = await bodies(await s.report());
  expect([...crossing, ...next]).toEqual(["Late word"]);
});

test("a comment that a report waits behind comes with that report", async ({ page }) => {
  const s = await setUp(page);
  const [comment, report] = await crossed(s.taskId, [() => s.comment("Early word"), s.report]);
  expect(comment.status()).toBe(201);
  const crossing = await bodies(report);
  const next = await bodies(await s.report());
  expect([...crossing, ...next]).toEqual(["Early word"]);
});

test("comments and reports sent all at once give each comment exactly once", async ({ page }) => {
  const s = await setUp(page);
  const sent = Array.from({ length: 8 }, (_, i) => `Word ${i}`);
  const answers = await Promise.all(
    sent.flatMap((body) => [s.comment(body), s.report()]) as Promise<APIResponse>[],
  );
  const comments = answers.filter((_, i) => i % 2 === 0);
  const reports = answers.filter((_, i) => i % 2 === 1);
  expect(comments.map((c) => c.status())).toEqual(sent.map(() => 201));
  const given: string[] = [];
  for (const answer of reports) given.push(...(await bodies(answer)));
  given.push(...(await bodies(await s.report())));
  expect(given.sort()).toEqual([...sent].sort());
});
