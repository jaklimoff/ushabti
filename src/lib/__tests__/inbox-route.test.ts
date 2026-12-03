import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/db");
const { agent, api, board, join, ok, person, project, task } = await import("@/test/route");
const { INBOX_PAGE } = await import("@/lib/inbox");

/*
 * The Inbox through its routes: one row per task, the sentences, the ask
 * that leads its row while it waits, the cursor and the count, and who may
 * call them.
 */

type Caller = Awaited<ReturnType<typeof person>>;
type Row = {
  taskId: string;
  key: string;
  said: string;
  excerpt: string | null;
  more: number;
  why: string | null;
  waitingSince: string | null;
  archived: boolean;
  at: string;
  actor: { name: string; kind: string; gone: boolean } | null;
};
type Page = { rows: Row[]; seenAt: string | null; earlier: boolean };
type Prop = { id: string; name: string; type: string };

const inbox = (who: Caller, query = "") => ok<Page>(api(who).get(`/api/inbox${query}`));
const count = async (who: Caller) =>
  (await ok<{ inbox: { count: number; any: boolean } }>(api(who).get("/api/home/projects"))).inbox;
const comment = (who: Caller, taskId: string, body: string) =>
  ok(api(who).post(`/api/tasks/${taskId}/comments`, { body }));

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

describe("The Inbox", () => {
  it("says each kind of line in its own sentence, one row a task", async () => {
    const { owner, p, rest } = await team(["Ora Owner", "Ivy Reader"]);
    const [ivy] = rest;
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;

    const mention = await task(owner, p.id, "Mentioned");
    await comment(owner, mention.id, "Hello **@Ivy Reader**, look at `this`");
    const desc = await task(owner, p.id, "Described");
    await ok(
      api(owner).patch(`/api/tasks/${desc.id}`, { description: "# Plan\n\n- ask @Ivy Reader" }),
    );
    const titled = await task(owner, p.id, "Titled");
    await ok(api(owner).patch(`/api/tasks/${titled.id}`, { title: "Titled for @Ivy Reader" }));
    const set = await task(owner, p.id, "Set");
    await ok(api(owner).put(`/api/tasks/${set.id}/values/${assignee.id}`, { value: ivy.id }));
    await comment(owner, set.id, "Started on it");

    const { rows } = await inbox(ivy);
    const byTask = new Map(rows.map((r) => [r.taskId, r]));
    expect(byTask.get(mention.id)).toMatchObject({
      said: "mentioned you",
      excerpt: "Hello @Ivy Reader, look at this",
      more: 0,
    });
    expect(byTask.get(desc.id)).toMatchObject({
      said: "mentioned you in the description",
      excerpt: "ask @Ivy Reader",
    });
    expect(byTask.get(titled.id)).toMatchObject({ said: "mentioned you in the title" });
    expect(byTask.get(set.id)).toMatchObject({
      said: "commented",
      excerpt: "Started on it",
      more: 1,
      why: `You are ${assignee.name}`,
    });
    expect(rows[0].taskId).toBe(set.id);
    expect(rows.map((r) => r.at)).toEqual([...rows.map((r) => r.at)].sort().reverse());
  });

  it("set Property to you names the property as it is now", async () => {
    const { owner, p, rest } = await team(["Pam Owner", "Pia Reader"]);
    const [pia] = rest;
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const t = await task(owner, p.id, "Set");
    await ok(api(owner).put(`/api/tasks/${t.id}/values/${assignee.id}`, { value: pia.id }));
    await ok(api(owner).patch(`/api/properties/${assignee.id}`, { name: "Doer" }));
    const [row] = (await inbox(pia)).rows;
    expect(row).toMatchObject({ said: "set Doer to you", why: null });
  });

  it("a waiting ask leads its row in the waiting state, and is ordinary once answered", async () => {
    const { owner, p, rest } = await team(["Ama Owner", "Ike Asked"]);
    const [ike] = rest;
    const bot = await agent(owner, p.id, "Asker");
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const t = await task(owner, p.id, "Ask about it");
    await ok(api(owner).put(`/api/tasks/${t.id}/values/${assignee.id}`, { value: ike.id }));
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Work" }),
    );
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which way?" }));
    await comment(owner, t.id, "Something after the ask");

    let [row] = (await inbox(ike)).rows;
    expect(row).toMatchObject({
      said: "asks you",
      excerpt: "Which way?",
      more: 2,
      actor: { name: "Asker", kind: "agent", gone: false },
    });
    expect(row.waitingSince).not.toBeNull();

    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "running", step: "On it" }));
    [row] = (await inbox(ike)).rows;
    expect(row).toMatchObject({ said: "commented", waitingSince: null, more: 2 });
  });

  it("an answered ask with nothing after reads asked you", async () => {
    const { owner, p, rest } = await team(["Abe Owner", "Ian Asked"]);
    const [ian] = rest;
    const bot = await agent(owner, p.id, "Asker");
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const t = await task(owner, p.id, "Ask");
    await ok(api(ian).put(`/api/tasks/${t.id}/values/${assignee.id}`, { value: ian.id }));
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Work" }),
    );
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Left?" }));
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "done" }));
    const [row] = (await inbox(ian)).rows;
    expect(row).toMatchObject({ said: "asked you", excerpt: "Left?", waitingSince: null });
  });

  it("moves the cursor forward only, and the count follows it", async () => {
    const { owner, p, rest } = await team(["Cal Owner", "Cy Reader"]);
    const [cy] = rest;
    expect(await count(cy)).toEqual({ count: 0, any: false });
    const a = await task(owner, p.id, "One");
    const b = await task(owner, p.id, "Two");
    await comment(owner, a.id, "@Cy Reader one");
    await comment(owner, b.id, "@Cy Reader two");
    await comment(owner, b.id, "@Cy Reader again");
    expect(await count(cy)).toEqual({ count: 2, any: true });

    const page = await inbox(cy);
    expect(page.seenAt).toBeNull();
    const newest = page.rows[0].at;
    await ok(api(cy).post("/api/inbox/seen", { at: newest }));
    expect(await count(cy)).toEqual({ count: 0, any: true });
    // An older moment never moves it back.
    await ok(api(cy).post("/api/inbox/seen", { at: page.rows[1].at }));
    expect((await inbox(cy)).seenAt).toBe(newest);
    // A moment past the newest line is held at that line.
    await ok(api(cy).post("/api/inbox/seen", { at: "2999-01-01T00:00:00.000Z" }));
    expect((await inbox(cy)).seenAt).toBe(newest);

    await comment(owner, a.id, "@Cy Reader three");
    expect((await count(cy)).count).toBe(1);
  });

  it("moves the cursor onto a line stamped ahead of the database's clock", async () => {
    const { owner, p, rest } = await team(["Kai Owner", "Kim Reader"]);
    const [kim] = rest;
    const t = await task(owner, p.id, "Ahead");
    await comment(owner, t.id, "@Kim Reader from a fast clock");
    // The app's clock runs ahead of the database's: the line is stamped later than now().
    await db.execute(
      sql`update activity set created_at = now() + interval '5 seconds' where task_id = ${t.id}`,
    );
    const [row] = (await inbox(kim)).rows;
    await ok(api(kim).post("/api/inbox/seen", { at: row.at }));
    expect((await inbox(kim)).seenAt).toBe(row.at);
    expect(await count(kim)).toEqual({ count: 0, any: true });
  });

  it("writes no cursor for somebody nothing concerns", async () => {
    const { owner } = await team(["Nell Owner"]);
    await ok(api(owner).post("/api/inbox/seen", { at: new Date().toISOString() }));
    expect((await inbox(owner)).seenAt).toBeNull();
  });

  it("a project the reader left shows nothing, and shows again when they rejoin", async () => {
    const { owner, p, rest } = await team(["Lee Owner", "Lou Leaver"]);
    const [lou] = rest;
    const t = await task(owner, p.id, "Left");
    await comment(owner, t.id, "@Lou Leaver hi");
    expect((await inbox(lou)).rows).toHaveLength(1);
    await db.execute(
      sql`delete from project_members where project_id = ${p.id} and user_id = ${lou.id}`,
    );
    expect((await inbox(lou)).rows).toEqual([]);
    expect(await count(lou)).toEqual({ count: 0, any: false });
    await join(p.id, lou, "member");
    expect((await inbox(lou)).rows).toHaveLength(1);
  });

  it("an archived task stays and says so; somebody who left is still named", async () => {
    const { owner, p, rest } = await team(["Ari Owner", "Ada Reader", "Gus Gone"]);
    const [ada, gus] = rest;
    const t = await task(gus, p.id, "Old");
    await comment(gus, t.id, "@Ada Reader see");
    await db.execute(sql`update tasks set archived_at = now() where id = ${t.id}`);
    await db.execute(
      sql`delete from project_members where project_id = ${p.id} and user_id = ${gus.id}`,
    );
    const [row] = (await inbox(ada)).rows;
    expect(row).toMatchObject({ archived: true, actor: { name: "Gus Gone", gone: true } });
    expect(owner.id).toBeTruthy();
  });

  it("brings 50 rows, and Show earlier the next ones", async () => {
    const { owner, p, rest } = await team(["Max Owner", "Mo Many"]);
    const [mo] = rest;
    const ids: string[] = [];
    for (let i = 0; i < INBOX_PAGE + 3; i += 1) {
      const t = await task(owner, p.id, `Task ${i}`);
      await comment(owner, t.id, `@Mo Many ${i}`);
      ids.push(t.id);
    }
    const first = await inbox(mo);
    expect(first.rows).toHaveLength(INBOX_PAGE);
    expect(first.earlier).toBe(true);
    const last = first.rows[first.rows.length - 1];
    const next = await inbox(
      mo,
      `?before=${encodeURIComponent(last.at)}&beforeTask=${encodeURIComponent(last.taskId)}`,
    );
    expect(next.rows).toHaveLength(3);
    expect(next.earlier).toBe(false);
    const all = [...first.rows, ...next.rows].map((r) => r.taskId);
    expect(new Set(all).size).toBe(ids.length);
    expect((await api(mo).get("/api/inbox?before=nope")).status).toBe(400);
  });

  it("refuses an agent's token on the read and the cursor write", async () => {
    const { owner, p } = await team(["Rex Owner"]);
    const bot = await agent(owner, p.id, "Reader");
    expect((await bot.api.get("/api/inbox")).status).toBe(403);
    expect((await bot.api.post("/api/inbox/seen", { at: new Date().toISOString() })).status).toBe(
      403,
    );
    expect((await api(null).get("/api/inbox")).status).toBe(401);
  });
});
