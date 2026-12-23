import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));
/* Next memoises React's `cache` for one render; outside one it memoises
   nothing. Here one call of `render` is one render, so the layout and the
   page share a `cache` as they do in Next. */
const scope = vi.hoisted(() => ({ memo: new Map<unknown, Map<unknown, unknown>>() }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache:
    <A, R>(fn: (arg: A) => R) =>
    (arg: A): R => {
      const seen = scope.memo.get(fn) ?? new Map<unknown, unknown>();
      scope.memo.set(fn, seen);
      if (!seen.has(arg)) seen.set(arg, fn(arg));
      return seen.get(arg) as R;
    },
}));

const { db } = await import("@/test/db");
const { and, eq } = await import("drizzle-orm");
const { projectMembers } = await import("@/db/schema");
const { api, board, join, ok, person, project, task } = await import("@/test/route");
const {
  homeBoards,
  listBoards,
  listProjects,
  listProjectsNow,
  listProjectsWithPulse,
  pulseBoards,
} = await import("@/lib/queries");
const { listedBy, namedIn, summariesOf } = await import("@/lib/lists-load");
const { loadCharts } = await import("@/lib/charts-load");
const { loadHome } = await import("@/lib/home-load");

/*
 * What one Home render costs: the layout's read of the projects and the
 * page's, with every statement caught on its way to the database.
 */

type Who = Awaited<ReturnType<typeof person>>;

/** The lists as Home read them on their own, from the light boards. */
async function listSummaries(userId: string, projects: Awaited<ReturnType<typeof listProjects>>) {
  const mine = await listedBy(userId);
  return summariesOf(userId, mine, projects, await listBoards(namedIn(mine, projects)));
}

const LIVE_TASKS = /^select .* from "tasks" where .*"tasks"\."archived_at" is null.* order by/s;
const LEASE_LOOK =
  /^select "id" from "agent_runs" where \("agent_runs"\."ended_at" is null .* limit/;

/** The page as it read before: the pulse and the lists each on their own. */
async function apart(userId: string, projects: Awaited<ReturnType<typeof listProjects>>) {
  const parts = pulseBoards(
    projects.map((p) => p.id),
    userId,
  );
  await Promise.all([
    parts.then((read) => listProjectsWithPulse(userId, projects, read)),
    listSummaries(userId, projects),
    parts.then((read) => loadCharts(userId, projects, async (row) => read.get(row.id))),
  ]);
}

type Page = (
  userId: string,
  projects: Awaited<ReturnType<typeof listProjects>>,
) => Promise<unknown>;

async function render(who: Who, page: Page = loadHome) {
  const client = (db as unknown as { $client: { query: (...a: unknown[]) => unknown } }).$client;
  const original = client.query.bind(client);
  const seen: string[] = [];
  const params: unknown[][] = [];
  const spy = vi.spyOn(client, "query").mockImplementation((...a: unknown[]) => {
    seen.push(a[0] as string);
    params.push((a[1] as unknown[]) ?? []);
    return original(...a);
  });
  scope.memo = new Map();
  try {
    const projects = await listProjects(who.id);
    const [, home] = await Promise.all([listProjectsNow(who.id), page(who.id, projects)]);
    return { home, seen, params };
  } finally {
    spy.mockRestore();
    scope.memo = new Map();
  }
}

/** What Home draws, against the pulse, the lists and the charts read apart. */
async function sameAsApart(who: Who) {
  const projects = await listProjects(who.id);
  const home = await loadHome(who.id, projects);
  const parts = await pulseBoards(
    projects.map((p) => p.id),
    who.id,
  );
  expect(home.rows).toEqual(await listProjectsWithPulse(who.id, projects));
  expect(home.lists).toEqual(await listSummaries(who.id, projects));
  expect(home.charts).toEqual(await loadCharts(who.id, projects, async (row) => parts.get(row.id)));
  return home;
}

type Prop = { id: string; name: string; type: string };
type View = { id: string; isDefault: boolean };

async function seeded(who: Who, count: number, listed: boolean) {
  const made = [];
  for (let i = 0; i < count; i++) {
    const p = await project(who);
    await task(who, p.id, "Something to do");
    made.push(p);
  }
  if (listed) {
    const { list } = await ok<{ list: { id: string } }>(
      api(who).post("/api/lists", { projectId: made[0].id }),
    );
    for (const p of made.slice(1)) {
      await ok(api(who).post(`/api/lists/${list.id}/sources`, { projectId: p.id }));
    }
  }
  return made;
}

describe("A Home render", () => {
  it("reads a listed project's live tasks once and sweeps the lease once, layout included", async () => {
    const me = await person("Home Once");
    await seeded(me, 2, true);
    const { seen } = await render(me);
    expect(seen.filter((s) => LIVE_TASKS.test(s))).toHaveLength(1);
    expect(seen.filter((s) => LEASE_LOOK.test(s))).toHaveLength(1);

    /* The two reads Home made before read the tasks twice. */
    const before = await render(me, apart);
    expect(before.seen.filter((s) => LIVE_TASKS.test(s))).toHaveLength(2);
    expect(seen.length).toBeLessThan(before.seen.length);
  });

  it("draws the pulse, the charts and the lists as the separate reads do", async () => {
    const me = await person("Home Same");
    await seeded(me, 2, true);
    const projects = await listProjects(me.id);
    const home = await loadHome(me.id, projects);
    const parts = await pulseBoards(
      projects.map((p) => p.id),
      me.id,
    );
    const charts = await loadCharts(me.id, projects, async (row) => parts.get(row.id));
    expect(home.rows).toEqual(await listProjectsWithPulse(me.id, projects));
    expect(home.lists).toEqual(await listSummaries(me.id, projects));
    expect(home.charts).toEqual(charts);
    expect(home.lists[0].rows.map((r) => r.title)).toEqual(["Something to do", "Something to do"]);
  });

  it("names who left on a pulse only in its grouping property, and on a list in every one", async () => {
    const me = await person("Home Left");
    const [p] = await seeded(me, 1, true);
    await ok(
      api(me).post(`/api/projects/${p.id}/properties`, { name: "Reviewer", type: "person" }),
    );
    const b = (await board(me, p.id)) as { properties: Prop[]; views: View[] };
    const prop = (name: string) => b.properties.find((x) => x.name === name)!;
    const main = b.views.find((v) => v.isDefault)!;
    await ok(api(me).patch(`/api/views/${main.id}`, { groupById: prop("Assignee").id }));
    const gone = await person("Named Only In Reviewer");
    await join(p.id, gone, "member");
    await ok(
      api(me).post(`/api/projects/${p.id}/tasks`, {
        title: "Reviewed by somebody who left",
        values: { [prop("Reviewer").id]: gone.id },
      }),
    );
    await db
      .delete(projectMembers)
      .where(and(eq(projectMembers.projectId, p.id), eq(projectMembers.userId, gone.id)));

    const home = await sameAsApart(me);
    expect(home.rows[0].pulse.columns!.map((c) => c.name)).not.toContain(
      "Named Only In Reviewer (left)",
    );
    const read = await homeBoards([p.id], me.id, [p.id]);
    expect(read.pulse.get(p.id)!.former).toEqual([]);
    expect(read.lists.get(p.id)!.former.map((f) => f.name)).toEqual(["Named Only In Reviewer"]);
  });

  it("reads titles and archived keys only for the project a list names", async () => {
    const me = await person("Home Some");
    const [listed, apartP] = await seeded(me, 2, false);
    await ok(api(me).post("/api/lists", { projectId: listed.id }));
    for (const p of [listed, apartP]) {
      const gone = await task(me, p.id, "Archived one");
      await ok(api(me).post(`/api/tasks/${gone.id}/archive`));
    }

    const home = await sameAsApart(me);
    expect(home.lists).toHaveLength(1);
    expect(home.lists[0].rows.map((r) => r.title)).toEqual(["Something to do"]);

    const read = await homeBoards([listed.id, apartP.id], me.id, [listed.id]);
    expect(read.pulse.get(listed.id)!.tasks.map((t) => t.title)).toEqual(["Something to do"]);
    expect(read.pulse.get(apartP.id)!.tasks.map((t) => t.title)).toEqual([""]);
    expect(read.lists.get(listed.id)!.archived.map((t) => t.key)).toHaveLength(1);
    expect(read.lists.has(apartP.id)).toBe(false);

    const { seen, params } = await render(me);
    const at = seen.flatMap((s, i) => (/"tasks"\."archived_at" is not null/.test(s) ? [i] : []));
    expect(at).toHaveLength(1);
    expect(params[at[0]]).toContain(listed.id);
    expect(params[at[0]]).not.toContain(apartP.id);
  });

  it("takes as many statements for five projects as for one, listed or not", async () => {
    for (const listed of [false, true]) {
      const one = await person("Home One");
      await seeded(one, 1, listed);
      const five = await person("Home Five");
      await seeded(five, 5, listed);
      expect((await render(five)).seen.length).toBe((await render(one)).seen.length);
    }
  });
});
