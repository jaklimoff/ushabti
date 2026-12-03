import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
const rung = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/events", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/events")>();
  return {
    ...real,
    publish: async (event: unknown) => {
      rung.push(event);
      await real.publish(event as never);
    },
  };
});

const { db } = await import("@/db");
const { agent, api, board, join, ok, person, project, task } = await import("@/test/route");

/*
 * Follow and Unfollow by hand, through their routes: what reaches the person
 * after each, the reason a hand follow reads, and who may call them.
 */

type Caller = Awaited<ReturnType<typeof person>>;
type Prop = { id: string; name: string; type: string };
type Row = { taskId: string; said: string; why: string | null; following: boolean };

const inbox = async (who: Caller) => (await ok<{ rows: Row[] }>(api(who).get("/api/inbox"))).rows;
const comment = (who: Caller, taskId: string, body: string) =>
  ok(api(who).post(`/api/tasks/${taskId}/comments`, { body }));
const follow = (who: Caller, taskId: string) =>
  ok<{ following: boolean }>(api(who).post(`/api/tasks/${taskId}/follow`, {}));
const unfollow = (who: Caller, taskId: string) =>
  ok<{ following: boolean }>(api(who).del(`/api/tasks/${taskId}/follow`));
const following = async (who: Caller, taskId: string) =>
  (await ok<{ task: { following: boolean } }>(api(who).get(`/api/tasks/${taskId}`))).task.following;

/** The pointers on the task's lines that concern one person, oldest first. */
async function reached(taskId: string, userId: string) {
  const rows = await db.execute(sql`
    select c.reason from activity_concerns c join activity a on a.id = c.activity_id
     where a.task_id = ${taskId} and c.user_id = ${userId}
     order by a.created_at`);
  return (rows.rows as { reason: string }[]).map((r) => r.reason);
}

const lines = async (taskId: string) => {
  const rows = await db.execute(
    sql`select count(*)::int as n from activity where task_id = ${taskId}`,
  );
  return Number((rows.rows[0] as { n: number }).n);
};

async function team(names: string[]) {
  const owner = await person(names[0]);
  const p = await project(owner);
  const rest: Caller[] = [];
  for (const name of names.slice(1)) {
    const who = await person(name);
    await join(p.id, who, "member");
    rest.push(who);
  }
  return { owner, p, rest };
}

describe("Follow and Unfollow", () => {
  it("is read with the task, and each press says what is true", async () => {
    const { owner, p, rest } = await team(["Fay Owner", "Fin Reader"]);
    const [fin] = rest;
    const t = await task(owner, p.id, "Watched");
    expect(await following(fin, t.id)).toBe(false);
    expect(await follow(fin, t.id)).toEqual({ following: true });
    expect(await follow(fin, t.id)).toEqual({ following: true });
    expect(await following(fin, t.id)).toBe(true);
    expect(await unfollow(fin, t.id)).toEqual({ following: false });
    expect(await unfollow(fin, t.id)).toEqual({ following: false });
    expect(await following(fin, t.id)).toBe(false);
  });

  it("after Unfollow a comment no longer reaches the person, and the rows already there stay", async () => {
    const { owner, p, rest } = await team(["Uma Owner", "Ugo Reader"]);
    const [ugo] = rest;
    const t = await task(owner, p.id, "Busy");
    await comment(ugo, t.id, "I am in");
    await comment(owner, t.id, "First reply");
    expect(await reached(t.id, ugo.id)).toEqual(["comment"]);

    await unfollow(ugo, t.id);
    await comment(owner, t.id, "Second reply");
    expect(await reached(t.id, ugo.id)).toEqual(["comment"]);
    expect((await inbox(ugo)).map((r) => r.taskId)).toEqual([t.id]);
  });

  it("after Unfollow a mention, a person value and an ask still reach, and follow again", async () => {
    const { owner, p, rest } = await team(["Mae Owner", "Mo Reader"]);
    const [mo] = rest;
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;

    const named = await task(owner, p.id, "Named");
    await follow(mo, named.id);
    await unfollow(mo, named.id);
    await comment(owner, named.id, "Over to @Mo Reader");
    expect(await reached(named.id, mo.id)).toEqual(["mention"]);
    expect(await following(mo, named.id)).toBe(true);

    const set = await task(owner, p.id, "Set");
    await follow(mo, set.id);
    await unfollow(mo, set.id);
    await ok(api(owner).put(`/api/tasks/${set.id}/values/${assignee.id}`, { value: mo.id }));
    expect(await reached(set.id, mo.id)).toEqual(["assigned"]);
    expect(await following(mo, set.id)).toBe(true);

    /* An ask reaches the holder of the person value even after Unfollow. */
    await unfollow(mo, set.id);
    const bot = await agent(owner, p.id, "Asker");
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${set.id}/run`, { goal: "Work" }),
    );
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which way?" }));
    expect(await reached(set.id, mo.id)).toEqual(["assigned", "ask"]);

    /* Their own comment follows again. */
    const own = await task(owner, p.id, "Own");
    await follow(mo, own.id);
    await unfollow(mo, own.id);
    await comment(mo, own.id, "Mine");
    expect(await following(mo, own.id)).toBe(true);
    await comment(owner, own.id, "Reply");
    expect(await reached(own.id, mo.id)).toEqual(["comment"]);
  });

  it("a hand follow reads You follow this, and starts at that moment", async () => {
    const { owner, p, rest } = await team(["Hal Owner", "Hy Reader"]);
    const [hy] = rest;
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const t = await task(owner, p.id, "Followed by hand");
    await comment(owner, t.id, "Before the follow");
    await follow(hy, t.id);
    expect(await inbox(hy)).toEqual([]);
    await comment(owner, t.id, "After the follow");
    expect(await reached(t.id, hy.id)).toEqual(["comment"]);
    const [row] = await inbox(hy);
    expect(row).toMatchObject({ said: "commented", why: "You follow this", following: true });

    /* A person value they hold names itself first. */
    const other = await task(owner, p.id, "Held");
    await ok(api(owner).put(`/api/tasks/${other.id}/values/${assignee.id}`, { value: hy.id }));
    await follow(hy, other.id);
    await comment(owner, other.id, "On the held one");
    const held = (await inbox(hy)).find((r) => r.taskId === other.id)!;
    expect(held.why).toBe(`You are ${assignee.name}`);
  });

  it("is a person's: an agent's token is refused, and a personal token passes", async () => {
    const { owner, p } = await team(["Rex Owner"]);
    const t = await task(owner, p.id, "Guarded");
    const bot = await agent(owner, p.id, "Follower");
    expect((await bot.api.post(`/api/tasks/${t.id}/follow`, {})).status).toBe(403);
    expect((await bot.api.del(`/api/tasks/${t.id}/follow`)).status).toBe(403);
    expect((await api(null).post(`/api/tasks/${t.id}/follow`, {})).status).toBe(401);
    expect(
      (await ok<{ task: { following: boolean } }>(bot.api.get(`/api/tasks/${t.id}`))).task
        .following,
    ).toBe(false);

    const made = await ok<{ secret: string }>(
      api(owner).post("/api/auth/tokens", { name: "Script", days: 90 }),
    );
    const mine = api({ ...owner, headers: { authorization: `Bearer ${made.secret}` } });
    expect(await ok(mine.post(`/api/tasks/${t.id}/follow`, {}))).toEqual({ following: true });
    expect(await ok(mine.del(`/api/tasks/${t.id}/follow`))).toEqual({ following: false });
  });

  it("writes no line of the feed and rings no stream", async () => {
    const { owner, p, rest } = await team(["Sid Owner", "Sal Reader"]);
    const [sal] = rest;
    const t = await task(owner, p.id, "Quiet");
    const before = await lines(t.id);
    rung.length = 0;
    await follow(sal, t.id);
    await unfollow(sal, t.id);
    expect(await lines(t.id)).toBe(before);
    expect(rung).toEqual([]);
    /* The same watch hears a write the team shares. */
    await comment(owner, t.id, "Loud");
    expect(rung.length).toBeGreaterThan(0);
  });

  it("answers 404 for a task that is not there", async () => {
    const { owner } = await team(["Nia Owner"]);
    const res = await api(owner).post(`/api/tasks/00000000-0000-4000-8000-000000000000/follow`, {});
    expect(res.status).toBe(404);
  });
});
