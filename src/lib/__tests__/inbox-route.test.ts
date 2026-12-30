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
type Choice = { kinds: string[]; project: string | null; who: string };
type Page = {
  waiting: Row[];
  rows: Row[];
  seenAt: string | null;
  earlier: boolean;
  choice: Choice;
  projects: { id: string; name: string }[];
};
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

    const asked = await inbox(ike);
    expect(asked.rows).toEqual([]);
    let [row] = asked.waiting;
    expect(row).toMatchObject({
      said: "asks you",
      excerpt: "Which way?",
      more: 2,
      actor: { name: "Asker", kind: "agent", gone: false },
    });
    expect(row.waitingSince).not.toBeNull();

    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "running", step: "On it" }));
    const answered = await inbox(ike);
    expect(answered.waiting).toEqual([]);
    [row] = answered.rows;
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

describe("The questions that wait", () => {
  /* A reader in two projects, and an agent in each that can ask them. */
  async function asking() {
    const { owner, p, rest } = await team(["Olu Owner", "Wen Waited"]);
    const [wen] = rest;
    const other = await project(owner, "Docs");
    await join(other.id, wen, "member");
    const place = async (projectId: string) => {
      const props = ((await board(owner, projectId)) as { properties: Prop[] }).properties;
      const assignee = props.find((x) => x.type === "person")!;
      const bot = await agent(owner, projectId, "Asker");
      return async (title: string) => {
        const t = await task(owner, projectId, title);
        await ok(api(owner).put(`/api/tasks/${t.id}/values/${assignee.id}`, { value: wen.id }));
        const { run } = await ok<{ run: { id: string } }>(
          bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Work" }),
        );
        await ok(
          bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: `${title}, which?` }),
        );
        const answered = () =>
          ok(bot.api.patch(`/api/runs/${run.id}`, { status: "running", step: "On it" }));
        return { id: t.id as string, answered };
      };
    };
    return { owner, wen, p, other, ask: await place(p.id), askInDocs: await place(other.id) };
  }
  const ids = (rows: Row[]) => rows.map((r) => r.taskId);

  it("stand in a group, the longest wait first, and in the list once answered", async () => {
    const { owner, wen, p, ask, askInDocs } = await asking();
    const older = await ask("Older");
    const newer = await askInDocs("Newer");
    // A later comment on the older one changes no order in the group.
    await comment(owner, older.id, "Something after");
    const plain = await task(owner, p.id, "Plain");
    await comment(owner, plain.id, "@Wen Waited look");

    const page = await inbox(wen);
    expect(ids(page.waiting)).toEqual([older.id, newer.id]);
    expect(page.waiting[0]).toMatchObject({ said: "asks you", excerpt: "Older, which?" });
    expect(ids(page.rows)).toEqual([plain.id]);

    await older.answered();
    const after = await inbox(wen);
    expect(ids(after.waiting)).toEqual([newer.id]);
    expect(ids(after.rows)).toEqual([plain.id, older.id]);
    expect(after.rows[1]).toMatchObject({ said: "commented", waitingSince: null });
  });

  it("stand there whatever the choice hides", async () => {
    const { owner, wen, p, other, ask } = await asking();
    const asked = await ask("Hidden by the choice");
    const plain = await task(owner, p.id, "Plain");
    await comment(owner, plain.id, "@Wen Waited look");
    for (const choice of [
      { kinds: ["mention"], project: null, who: "all" },
      { kinds: [], project: other.id, who: "all" },
      { kinds: [], project: null, who: "human" },
      { kinds: ["assigned"], project: p.id, who: "all" },
    ]) {
      const page = await ok<Page>(api(wen).put("/api/inbox/choice", choice));
      expect(ids(page.waiting), JSON.stringify(choice)).toEqual([asked.id]);
      expect(ids(page.rows), JSON.stringify(choice)).not.toContain(asked.id);
    }
  });

  it("are passed by a look at the group, so the sidebar counts zero", async () => {
    const { wen, ask } = await asking();
    await ask("Only this");
    expect((await count(wen)).count).toBe(1);
    const page = await inbox(wen);
    expect(page.rows).toEqual([]);
    await ok(api(wen).post("/api/inbox/seen", { at: page.waiting[0].at }));
    expect((await count(wen)).count).toBe(0);
    expect(ids((await inbox(wen)).waiting)).toHaveLength(1);
  });

  it("are nobody else's, and go with the project", async () => {
    const { owner, wen, p, ask } = await asking();
    await ask("For Wen");
    const pat = await person("Pat Bystander");
    await join(p.id, pat, "member");
    expect((await inbox(pat)).waiting).toEqual([]);
    expect(owner.id).toBeTruthy();
    await db.execute(
      sql`delete from project_members where project_id = ${p.id} and user_id = ${wen.id}`,
    );
    expect((await inbox(wen)).waiting).toEqual([]);
  });

  it("are on top past fifty newer tasks, and on no page of the list", async () => {
    const { owner, wen, p, ask } = await asking();
    const asked = await ask("Long ago");
    for (let i = 0; i < INBOX_PAGE + 1; i += 1) {
      const t = await task(owner, p.id, `Task ${i}`);
      await comment(owner, t.id, `@Wen Waited ${i}`);
    }
    const first = await inbox(wen);
    expect(ids(first.waiting)).toEqual([asked.id]);
    expect(first.rows).toHaveLength(INBOX_PAGE);
    const last = first.rows[first.rows.length - 1];
    const next = await inbox(
      wen,
      `?before=${encodeURIComponent(last.at)}&beforeTask=${encodeURIComponent(last.taskId)}`,
    );
    expect(next.rows).toHaveLength(1);
    expect(ids(next.rows)).not.toContain(asked.id);
    expect(next.earlier).toBe(false);
  });
});

describe("The Inbox's choice", () => {
  const choose = (who: Caller, choice: unknown) =>
    ok<Page>(api(who).put("/api/inbox/choice", choice));

  /* One project with a mention, a person value and a comment by a person, a
     question by an agent that waits no more, and a second project with a mention. */
  async function spread() {
    const { owner, p, rest } = await team(["Una Owner", "Val Reader"]);
    const [val] = rest;
    const other = await project(owner, "Docs");
    await join(other.id, val, "member");
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const mentioned = await task(owner, p.id, "Mentioned");
    await comment(owner, mentioned.id, "@Val Reader look");
    const set = await task(owner, p.id, "Set");
    await ok(api(owner).put(`/api/tasks/${set.id}/values/${assignee.id}`, { value: val.id }));
    const followed = await task(owner, p.id, "Followed");
    await comment(owner, followed.id, "@Val Reader first");
    await comment(owner, followed.id, "Then a plain comment");
    const bot = await agent(owner, p.id, "Asker");
    const asked = await task(owner, p.id, "Asked");
    await ok(api(owner).put(`/api/tasks/${asked.id}/values/${assignee.id}`, { value: val.id }));
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${asked.id}/run`, { goal: "Work" }),
    );
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which?" }));
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "done" }));
    const elsewhere = await task(owner, other.id, "Elsewhere");
    await comment(owner, elsewhere.id, "@Val Reader over here");
    return { owner, val, p, other, ids: { mentioned, set, followed, asked, elsewhere } };
  }

  const keys = (page: Page) => page.rows.map((r) => r.taskId).sort();

  it("shows every kind with none pressed, and only the pressed kinds after", async () => {
    const { val, ids } = await spread();
    const all = await inbox(val);
    expect(all.choice).toEqual({ kinds: [], project: null, who: "all" });
    expect(all.rows).toHaveLength(5);

    const page = await choose(val, { kinds: ["assigned", "mention"], project: null, who: "all" });
    // Kinds come back in the chips' order.
    expect(page.choice.kinds).toEqual(["mention", "assigned"]);
    // Followed has a mention and a later comment: only the mention passes,
    // and its row counts only that line.
    expect(keys(page)).toEqual(
      [ids.mentioned.id, ids.set.id, ids.followed.id, ids.asked.id, ids.elsewhere.id].sort(),
    );
    const followed = page.rows.find((r) => r.taskId === ids.followed.id)!;
    expect(followed).toMatchObject({ said: "mentioned you", more: 0 });
    // Asked carries a person value and an ask: only the value passes.
    expect(page.rows.find((r) => r.taskId === ids.asked.id)).toMatchObject({
      said: "set Assignee to you",
      more: 0,
    });

    const asks = await choose(val, { kinds: ["ask"], project: null, who: "all" });
    expect(keys(asks)).toEqual([ids.asked.id]);
    // It survives a read on its own, as a second browser would read it.
    expect((await inbox(val)).choice.kinds).toEqual(["ask"]);
  });

  it("narrows by project and by who acted, together with the kinds", async () => {
    const { val, p, other, ids } = await spread();
    expect(keys(await choose(val, { kinds: [], project: other.id, who: "all" }))).toEqual([
      ids.elsewhere.id,
    ]);
    const agents = await choose(val, { kinds: [], project: null, who: "agent" });
    expect(keys(agents)).toEqual([ids.asked.id]);
    expect(agents.rows[0]).toMatchObject({ said: "asked you", more: 0 });
    const people = await choose(val, { kinds: ["comment"], project: p.id, who: "human" });
    expect(keys(people)).toEqual([ids.followed.id]);
    expect(people.rows[0]).toMatchObject({ said: "commented", more: 0 });
    expect(
      keys(await choose(val, { kinds: ["comment"], project: other.id, who: "human" })),
    ).toEqual([]);
  });

  it("counts only what the choice shows in the sidebar", async () => {
    const { val, other } = await spread();
    expect(await count(val)).toEqual({ count: 5, any: true });
    await choose(val, { kinds: ["mention"], project: null, who: "all" });
    expect(await count(val)).toEqual({ count: 3, any: true });
    await choose(val, { kinds: ["mention"], project: other.id, who: "all" });
    expect(await count(val)).toEqual({ count: 1, any: true });
    // A choice that shows nothing still has an Inbox.
    await choose(val, { kinds: ["ask"], project: other.id, who: "all" });
    expect(await count(val)).toEqual({ count: 0, any: true });
  });

  /* The count as it was read before USH-598: the cursor in an aggregate
     FILTER over every pointer. Kept here only to hold the new one to it. */
  async function oldCount(userId: string, choice: Choice) {
    const parts = [sql`true`];
    if (choice.kinds.length) {
      parts.push(
        sql`c.reason in (${sql.join(
          choice.kinds.map((k) => sql`${k}`),
          sql`, `,
        )})`,
      );
    }
    if (choice.project) parts.push(sql`a.project_id = ${choice.project}::uuid`);
    if (choice.who !== "all") {
      parts.push(sql`(select kind from users wu where wu.id = a.actor_id) = ${choice.who}`);
    }
    const result = await db.execute(sql`
      select count(distinct a.task_id) filter (
               where a.created_at > coalesce(
                 (select inbox_seen_at from users where id = ${userId}), '-infinity'::timestamptz)
                 and ${sql.join(parts, sql` and `)}
             )::int as n,
             count(*) > 0 as "any"
      from activity_concerns c
      join activity a on a.id = c.activity_id
      join project_members m on m.project_id = a.project_id and m.user_id = ${userId}
      join tasks t on t.id = a.task_id and t.deleted_at is null
      where c.user_id = ${userId}`);
    const [row] = result.rows as { n: number | string; any: boolean }[];
    return { count: Number(row.n), any: Boolean(row.any) };
  }

  it("reads the cursor with the choice and counts in one more statement", async () => {
    const { val } = await spread();
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const { inboxCount } = await import("@/lib/inbox-read");
    const real = db.execute.bind(db);
    const counted = async () => {
      const seen: string[] = [];
      const watch = vi.spyOn(db, "execute").mockImplementation(((query: never) => {
        seen.push(new PgDialect().sqlToQuery(query).sql.replace(/\s+/g, " "));
        return real(query);
      }) as never);
      try {
        return { answer: await inboxCount(val.id), seen };
      } finally {
        watch.mockRestore();
      }
    };
    // No cursor yet: every pointer is new, so the count walks them.
    const first = await counted();
    expect(first.answer).toEqual({ count: 5, any: true });
    expect(first.seen).toHaveLength(2);
    expect(first.seen[0]).toMatch(/inbox_seen_at/);
    expect(first.seen[1]).toMatch(/where c\.user_id = \$\d+ and /);
    expect(first.seen[1]).not.toMatch(/inbox_seen_at/);

    // With a cursor: the lines after it, project by project.
    const rows = (await inbox(val)).rows;
    await db.execute(
      sql`update users set inbox_seen_at = ${rows[2].at}::timestamptz where id = ${val.id}`,
    );
    const later = await counted();
    expect(later.answer).toEqual({ count: 2, any: true });
    expect(later.seen).toHaveLength(2);
    const flat = later.seen[1];
    expect(flat).toMatch(
      /from project_members m cross join lateral \( select .* from activity a where a\.project_id = m\.project_id and a\.created_at > \$\d+::timestamptz offset 0\) a/,
    );
    expect(flat).not.toMatch(/inbox_seen_at/);
    expect(flat).toMatch(/exists \(select 1 from activity_concerns c/);
    expect(flat).not.toMatch(/count\(\*\)/);
  });

  it("counts and pages as it did before, for every choice and cursor", async () => {
    const { owner, val, p, other, ids } = await spread();
    // A deleted task keeps pointers the Inbox must not count.
    await ok(api(owner).del(`/api/tasks/${ids.set.id}`));
    // Each part of the choice alone, and a few together: the whole product
    // is too slow for a unit test and adds no case the parts do not cover.
    const all = { kinds: [], project: null, who: "all" };
    const choices: Choice[] = [
      all,
      ...["mention", "comment", "ask", "assigned"].map((k) => ({ ...all, kinds: [k] })),
      { ...all, kinds: ["mention", "ask"] },
      { ...all, project: p.id },
      { ...all, project: other.id },
      { ...all, who: "human" },
      { ...all, who: "agent" },
      { kinds: ["mention"], project: other.id, who: "human" },
      { kinds: ["comment", "ask"], project: p.id, who: "agent" },
    ];
    const rows = (await inbox(val)).rows;
    const moments = [
      null,
      rows[Math.floor(rows.length / 2)].at,
      new Date(Date.now() + 60_000).toISOString(),
    ];
    for (const at of moments) {
      await db.execute(
        sql`update users set inbox_seen_at = ${at}::timestamptz where id = ${val.id}`,
      );
      for (const choice of choices) {
        const page = await choose(val, choice);
        const now = await count(val);
        expect(now, JSON.stringify({ at, choice })).toEqual(await oldCount(val.id, page.choice));
        const fresh = page.rows.filter((r) => !page.seenAt || r.at > page.seenAt).length;
        expect(now.count, JSON.stringify({ at, choice })).toBe(fresh);
      }
    }
    // With no pointer left at all, both say there is nothing.
    await db.execute(
      sql`delete from project_members where user_id = ${val.id} and project_id = ${other.id}`,
    );
    await db.execute(
      sql`delete from project_members where user_id = ${val.id} and project_id = ${p.id}`,
    );
    expect(await count(val)).toEqual({ count: 0, any: false });
    expect(await oldCount(val.id, { kinds: [], project: null, who: "all" })).toEqual({
      count: 0,
      any: false,
    });
  }, 20_000);

  it("drops a kind it does not know and a project the person left, on the write and the read", async () => {
    const { owner, val, p, other } = await spread();
    const written = await choose(val, {
      kinds: ["mention", "mention", "likes"],
      project: other.id,
      who: "robots",
    });
    expect(written.choice).toEqual({ kinds: ["mention"], project: other.id, who: "all" });
    expect(written.projects.map((x) => x.id)).toEqual(expect.arrayContaining([p.id, other.id]));

    // Stored words the code no longer knows, as an older release left them.
    await db.execute(
      sql`update users set inbox_choice = ${JSON.stringify({
        kinds: ["likes", "comment"],
        project: other.id,
        who: "agent",
      })}::jsonb where id = ${val.id}`,
    );
    expect((await inbox(val)).choice).toEqual({
      kinds: ["comment"],
      project: other.id,
      who: "agent",
    });

    await db.execute(
      sql`delete from project_members where project_id = ${other.id} and user_id = ${val.id}`,
    );
    const read = await inbox(val);
    expect(read.choice).toEqual({ kinds: ["comment"], project: null, who: "agent" });
    expect(read.projects.map((x) => x.id)).toEqual([p.id]);
    // The count reads it the same way: the project is dropped, not matched.
    await choose(val, { kinds: [], project: null, who: "all" });
    await db.execute(
      sql`update users set inbox_choice = ${JSON.stringify({ project: other.id })}::jsonb
          where id = ${val.id}`,
    );
    expect(await count(val)).toEqual({ count: 4, any: true });
    // A project the person is not in is refused on the write too.
    expect((await choose(val, { project: other.id })).choice.project).toBeNull();
    expect(owner.id).toBeTruthy();
  });

  it("moves the cursor past what the choice hides, so widening brings nothing back as new", async () => {
    const { owner, val, other, ids } = await spread();
    await choose(val, { kinds: ["ask"], project: null, who: "all" });
    const narrowed = await inbox(val);
    expect(keys(narrowed)).toEqual([ids.asked.id]);
    // The newest line, in Docs, is hidden; the page drew only the ask.
    await ok(api(val).post("/api/inbox/seen", { at: narrowed.rows[0].at }));
    expect(await count(val)).toEqual({ count: 0, any: true });
    const wide = await choose(val, { kinds: [], project: null, who: "all" });
    expect(wide.rows.every((r) => r.at <= wide.seenAt!)).toBe(true);
    expect(await count(val)).toEqual({ count: 0, any: true });

    // A line the choice shows that came after the page's read stays new,
    // and a hidden line older than it is not skipped past it.
    await choose(val, { kinds: ["comment"], project: null, who: "all" });
    const drawn = await inbox(val);
    await comment(owner, ids.elsewhere.id, "@Val Reader hidden");
    await comment(owner, ids.followed.id, "Shown and new");
    await ok(api(val).post("/api/inbox/seen", { at: drawn.rows[0].at }));
    expect(await count(val)).toEqual({ count: 1, any: true });
    expect(other.id).toBeTruthy();
  });

  it("moves the cursor past hidden lines when the choice shows nothing at all", async () => {
    const { val, other } = await spread();
    await choose(val, { kinds: ["ask"], project: other.id, who: "all" });
    expect((await inbox(val)).rows).toEqual([]);
    await ok(api(val).post("/api/inbox/seen", { at: "1970-01-01T00:00:00.000Z" }));
    await choose(val, { kinds: [], project: null, who: "all" });
    expect(await count(val)).toEqual({ count: 0, any: true });
  });

  it("refuses an agent's token", async () => {
    const { owner, p } = await team(["Wes Owner"]);
    const bot = await agent(owner, p.id, "Chooser");
    expect((await bot.api.put("/api/inbox/choice", { kinds: ["mention"] })).status).toBe(403);
    expect((await api(null).put("/api/inbox/choice", {})).status).toBe(401);
  });
});
