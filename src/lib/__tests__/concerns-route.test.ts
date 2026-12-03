import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/db");
const { agent, api, board, join, ok, person, project, task } = await import("@/test/route");

/*
 * The pointers and follows the funnel writes, through the real routes. The
 * rules themselves are in `concerns.test.ts`; this proves every writer of a
 * line reaches them inside its own transaction.
 */

type Caller = Awaited<ReturnType<typeof person>>;
type Prop = { id: string; name: string; type: string };

/** Each pointer on the task's lines: who, why, and the line's kind. */
async function pointers(taskId: string) {
  const rows = await db.execute(sql`
    select c.user_id as "userId", c.reason, a.kind, a.data
      from activity_concerns c join activity a on a.id = c.activity_id
     where a.task_id = ${taskId}
     order by a.created_at, c.user_id`);
  return rows.rows as { userId: string; reason: string; kind: string; data: unknown }[];
}

async function followers(taskId: string) {
  const rows = await db.execute(sql`
    select user_id as "userId", reason from task_followers where task_id = ${taskId}`);
  return Object.fromEntries(
    (rows.rows as { userId: string; reason: string }[]).map((r) => [r.userId, r.reason]),
  );
}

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

const comment = (who: Caller, taskId: string, body: string) =>
  ok<{ comment: { id: string } }>(api(who).post(`/api/tasks/${taskId}/comments`, { body }));

describe("Who a line concerns", () => {
  it("a comment that names a member writes a mention for them and makes them a follower", async () => {
    const { owner, p, rest } = await team(["Mona Owner", "Mia Named"]);
    const [mia] = rest;
    const t = await task(owner, p.id, "Talk about it");
    await comment(owner, t.id, "What do you think, @mia named?");
    expect(await pointers(t.id)).toMatchObject([
      { userId: mia.id, reason: "mention", kind: "comment" },
    ]);
    expect(await followers(t.id)).toEqual({ [owner.id]: "commented", [mia.id]: "mentioned" });
  });

  it("a comment on a followed task tells every follower but its author", async () => {
    const { owner, p, rest } = await team(["Fay Owner", "Fred One", "Fern Two"]);
    const [fred, fern] = rest;
    const t = await task(owner, p.id, "Followed");
    await comment(fred, t.id, "first");
    await comment(fern, t.id, "second");
    await comment(owner, t.id, "third");
    const last = (await pointers(t.id)).filter((x) => x.kind === "comment");
    // fern's comment told fred; owner's comment told fred and fern.
    expect(last.map((x) => [x.userId, x.reason]).sort()).toEqual(
      [
        [fred.id, "comment"],
        [fred.id, "comment"],
        [fern.id, "comment"],
      ].sort(),
    );
    expect(last.every((x) => x.userId !== owner.id)).toBe(true);
  });

  it("an edit that keeps an old name writes nothing, one that adds a name writes one", async () => {
    const { owner, p, rest } = await team(["Eve Owner", "Ed Old", "Ella New"]);
    const [ed, ella] = rest;
    const t = await task(owner, p.id, "Edit it");
    const { comment: c } = await comment(owner, t.id, "@Ed Old look");
    await ok(api(owner).patch(`/api/comments/${c.id}`, { body: "@Ed Old look again" }));
    expect((await pointers(t.id)).map((x) => x.userId)).toEqual([ed.id]);
    await ok(api(owner).patch(`/api/comments/${c.id}`, { body: "@Ed Old and @Ella New" }));
    const after = await pointers(t.id);
    expect(after.map((x) => [x.userId, x.reason])).toEqual([
      [ed.id, "mention"],
      [ella.id, "mention"],
    ]);
    // The edit told only the newly named, not the follower Ed.
    expect(after[1].data).toMatchObject({ action: "edited" });

    await ok(api(owner).patch(`/api/tasks/${t.id}`, { title: "Edit it @Ed Old" }));
    await ok(api(owner).patch(`/api/tasks/${t.id}`, { description: "Ask @Ella New" }));
    const titled = (await pointers(t.id)).filter((x) => x.kind !== "comment");
    expect(titled.map((x) => [x.kind, x.userId, x.reason])).toEqual([
      ["title", ed.id, "mention"],
      ["description", ella.id, "mention"],
    ]);
    await ok(api(owner).patch(`/api/tasks/${t.id}`, { title: "Edit it now, @Ed Old" }));
    expect((await pointers(t.id)).filter((x) => x.kind === "title")).toHaveLength(1);
  });

  it("setting any person property writes assigned, whatever it is called, at creation too", async () => {
    const { owner, p, rest } = await team(["Sam Owner", "Rae Reviewer", "Al Assignee"]);
    const [rae, al] = rest;
    await ok(
      api(owner).post(`/api/projects/${p.id}/properties`, { name: "Checker", type: "person" }),
    );
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const checker = props.find((x) => x.name === "Checker")!;

    const t = await task(owner, p.id, "Check it");
    await ok(api(owner).put(`/api/tasks/${t.id}/values/${checker.id}`, { value: rae.id }));
    expect(await pointers(t.id)).toMatchObject([
      { userId: rae.id, reason: "assigned", kind: "value" },
    ]);
    expect(await followers(t.id)).toEqual({ [rae.id]: "set" });

    // Taking the person off concerns nobody.
    await ok(api(owner).put(`/api/tasks/${t.id}/values/${checker.id}`, { value: null }));
    expect(await pointers(t.id)).toHaveLength(1);

    const made = await ok<{ task: { id: string } }>(
      api(owner).post(`/api/projects/${p.id}/tasks`, {
        title: "Born checked, @Rae Reviewer",
        values: { [checker.id]: al.id },
      }),
    );
    expect((await pointers(made.task.id)).map((x) => [x.kind, x.userId, x.reason]).sort()).toEqual(
      [
        ["created", al.id, "assigned"],
        ["created", rae.id, "mention"],
      ].sort(),
    );

    // A value somebody sets to themselves makes them follow and tells nobody.
    const own = await task(owner, p.id, "Mine");
    await ok(api(owner).put(`/api/tasks/${own.id}/values/${checker.id}`, { value: owner.id }));
    expect(await pointers(own.id)).toEqual([]);
    expect(await followers(own.id)).toEqual({ [owner.id]: "set" });
  });

  it("a run that starts to wait writes an ask for whom addresseesOf names", async () => {
    const { owner, p, rest } = await team(["Ann Owner", "Ian Assignee"]);
    const [ian] = rest;
    const bot = await agent(owner, p.id, "Asker");
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const t = await task(owner, p.id, "Ask about it");
    await ok(api(owner).put(`/api/tasks/${t.id}/values/${assignee.id}`, { value: ian.id }));
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Work" }),
    );
    // Ian turned ask mail off: the Inbox still knows the ask is his.
    await db.execute(sql`update users set ask_mail = false where id = ${ian.id}`);
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which?" }));
    await ok(bot.api.patch(`/api/runs/${run.id}`, { status: "waiting", step: "Which?" }));
    const asks = (await pointers(t.id)).filter((x) => x.reason === "ask");
    expect(asks).toMatchObject([{ userId: ian.id, kind: "run", data: { action: "waiting" } }]);
  });

  it("no pointer for the actor, an agent, or somebody who is not a member", async () => {
    const { owner, p } = await team(["Nia Owner"]);
    const stranger = await person("Stan Stranger");
    const bot = await agent(owner, p.id, "Helper");
    const t = await task(owner, p.id, "Alone");
    await comment(owner, t.id, "@Nia Owner @Helper @Stan Stranger");
    expect(await pointers(t.id)).toEqual([]);
    expect(Object.keys(await followers(t.id))).toEqual([owner.id]);
    // An agent's comment on a task the owner follows tells the owner, not the agent.
    await comment(bot, t.id, "done");
    expect(await pointers(t.id)).toMatchObject([{ userId: owner.id, reason: "comment" }]);
    expect(Object.keys(await followers(t.id))).toEqual([owner.id]);
    expect(stranger.id).toBeTruthy();
  });

  it("the longer name wins, an email names nobody, and a shared name names both", async () => {
    const { owner, p, rest } = await team(["Lu Owner", "Ada", "Ada Lovelace", "Kit", "Kit"]);
    const [ada, lovelace, kit1, kit2] = rest;
    const t = await task(owner, p.id, "Names");
    await comment(owner, t.id, "@Ada Lovelace, mail ada@Kit.com");
    expect((await pointers(t.id)).map((x) => x.userId)).toEqual([lovelace.id]);
    await comment(owner, t.id, "@kit and @Ada");
    const second = (await pointers(t.id)).slice(1).filter((x) => x.reason === "mention");
    expect(second.map((x) => x.userId).sort()).toEqual([ada.id, kit1.id, kit2.id].sort());
  });

  it("GET /activity answers as before, with no word of a pointer", async () => {
    const { owner, p, rest } = await team(["Gil Owner", "Gus Named"]);
    const t = await task(owner, p.id, "Feed");
    const since = (await ok(api(owner).get(`/api/projects/${p.id}/activity`))).now;
    await comment(owner, t.id, "@Gus Named hi");
    const { entries } = await ok<{ entries: Record<string, unknown>[] }>(
      api(owner).get(`/api/projects/${p.id}/activity?after=${encodeURIComponent(since)}`),
    );
    expect(entries).toHaveLength(1);
    expect(Object.keys(entries[0]).sort()).toEqual(
      ["actor", "createdAt", "data", "id", "kind", "taskId", "taskKey", "via"].sort(),
    );
    expect(Object.keys(entries[0].data as object)).toEqual(["commentId"]);
    expect(rest).toHaveLength(1);
  });

  it("a pointer goes with its line and a follow with its task; leaving keeps both", async () => {
    const { owner, p, rest } = await team(["Del Owner", "Dot Named"]);
    const [dot] = rest;
    const t = await task(owner, p.id, "Goes");
    await comment(owner, t.id, "@Dot Named");
    await ok(api(owner).del(`/api/projects/${p.id}/members/${dot.id}`));
    expect(await pointers(t.id)).toHaveLength(1);
    expect(await followers(t.id)).toHaveProperty(dot.id);
    await db.execute(sql`delete from tasks where id = ${t.id}`);
    const left = await db.execute(sql`
      select (select count(*) from task_followers where task_id = ${t.id})::int as f,
             (select count(*) from activity_concerns c
                where not exists (select 1 from activity a where a.id = c.activity_id))::int as c`);
    expect(left.rows[0]).toEqual({ f: 0, c: 0 });
  });
});

describe("An import", () => {
  it("writes no pointers, and the people it sets follow their tasks", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const grace = await person("Grace Hopper");
    await join(p.id, grace, "member");
    const sent = new FormData();
    sent.set(
      "file",
      new File([readFileSync("src/test/fixtures/trello-small.json", "utf8")], "trello.json"),
    );
    sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false }));
    expect((await api(owner).post(`/api/projects/${p.id}/import`, sent)).status).toBe(201);

    const read = (await board(owner, p.id)) as { tasks: { id: string; title: string }[] };
    const note = read.tasks.find((t) => t.title === "Write the launch note")!;
    expect(Object.values(await followers(note.id))).toEqual(["set"]);
    const pointed = await db.execute(sql`
      select count(*)::int as n from activity_concerns c join activity a on a.id = c.activity_id
       where a.project_id = ${p.id}`);
    expect(pointed.rows[0]).toEqual({ n: 0 });
  });
});

describe("The migration", () => {
  it("makes holders of a person value and authors of a comment followers, and writes no pointers", async () => {
    const { owner, p, rest } = await team(["Mo Owner", "Max Holder", "Meg Writer", "Mel Gone"]);
    const [max, meg, mel] = rest;
    const bot = await agent(owner, p.id, "Old Bot");
    const props = ((await board(owner, p.id)) as { properties: Prop[] }).properties;
    const assignee = props.find((x) => x.type === "person")!;
    const t = await task(owner, p.id, "Old work");
    await ok(api(owner).put(`/api/tasks/${t.id}/values/${assignee.id}`, { value: max.id }));
    await comment(meg, t.id, "an old comment");
    await comment(mel, t.id, "an old comment too");
    await comment(bot, t.id, "an agent's comment");
    await ok(api(owner).del(`/api/projects/${p.id}/members/${mel.id}`));

    // As the database stood before the migration: no follows, no pointers.
    await db.execute(sql`delete from task_followers`);
    await db.execute(sql`delete from activity_concerns`);
    const file = readFileSync("drizzle/0044_followers.sql", "utf8");
    const backfill = file
      .split("--> statement-breakpoint")
      .filter((s) => /INSERT INTO "task_followers"/.test(s));
    expect(backfill).toHaveLength(2);
    for (const statement of backfill) await db.execute(sql.raw(statement));

    expect(await followers(t.id)).toEqual({ [max.id]: "set", [meg.id]: "commented" });
    const pointed = await db.execute(sql`select count(*)::int as n from activity_concerns`);
    expect(pointed.rows[0]).toEqual({ n: 0 });
  });
});
