import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { agent, api, board, ok, person, project, task } = await import("@/test/route");

type Board = {
  properties: { id: string; name: string; options: { id: string; name: string }[] }[];
  views: { id: string }[];
  tasks: { id: string; values: Record<string, unknown> }[];
};

async function setUp() {
  const owner = await person("Odd Values Owner");
  const p = await project(owner);
  return { owner, project: p, me: api(owner) };
}

async function refused(answer: Promise<Response>): Promise<string> {
  const res = await answer;
  const { error } = (await res.json()) as { error: string };
  expect(res.status, error).toBe(400);
  return error;
}

describe("Odd values in a request answer 400, not 500", () => {
  it("an activity read with limit=10.5 answers 200", async () => {
    const { project: p, me } = await setUp();
    const after = new Date(Date.now() - 60_000).toISOString();
    const res = await me.get(`/api/projects/${p.id}/activity?after=${after}&limit=10.5`);
    expect(res.status).toBe(200);
  });

  it("a moment in the year 275760 answers 400, on the feed and on the Inbox", async () => {
    const { project: p, owner, me } = await setUp();
    const t = await task(owner, p.id, "Somewhere");
    const far = encodeURIComponent("+275760-09-13T00:00:00.000Z");
    await refused(me.get(`/api/projects/${p.id}/activity?after=${far}`));
    await refused(me.get(`/api/inbox?before=${far}&beforeTask=${t.id}`));
    await refused(me.get(`/api/projects/${p.id}/activity?after=0000-12-31T00:00:00Z`));
    expect((await me.get(`/api/projects/${p.id}/activity?after=9999-12-31T00:00:00Z`)).status).toBe(
      200,
    );
  });

  it("the list preview refuses oversized filters as the list create does", async () => {
    const { project: p, me } = await setUp();
    const rules = Array.from({ length: 51 }, () => ({ propertyId: "x", op: "is", values: [] }));
    const made = await refused(
      me.post("/api/lists", { sources: [{ projectId: p.id, filters: { rules } }] }),
    );
    const previewed = await refused(
      me.post("/api/lists/preview", { projectId: p.id, filters: { rules } }),
    );
    expect(previewed).toBe(made);
  });

  it('a number property set to " ", true or [] answers 400', async () => {
    const { owner, project: p, me } = await setUp();
    const { property } = await ok<{ property: { id: string } }>(
      me.post(`/api/projects/${p.id}/properties`, { name: "Points", type: "number" }),
    );
    const t = await task(owner, p.id, "Counted");
    const put = (value: unknown) => me.put(`/api/tasks/${t.id}/values/${property.id}`, { value });
    for (const value of [" ", true, false, [], ["3"]]) {
      expect(await refused(put(value))).toBe("Points needs a number.");
    }
    await ok(put("3"));
    await ok(put(4.5));
  });

  it("shipping and deleting an option by an upper-case id does all of it", async () => {
    const { owner, project: p, me } = await setUp();
    await ok(
      me.post(`/api/projects/${p.id}/properties`, {
        name: "Version",
        type: "select",
        options: ["v1", "v2", "v3"],
      }),
    );
    let read = (await board(owner, p.id)) as Board;
    const version = read.properties.find((x) => x.name === "Version")!;
    const [v1, v2, v3] = version.options.map((o) => o.id);
    await ok(me.patch(`/api/properties/${version.id}`, { dated: true }));
    await ok(me.patch(`/api/options/${v1}`, { targetAt: "2026-10-14" }));
    const shipped = await task(owner, p.id, "In v1");
    const dropped = await task(owner, p.id, "In v3");
    await ok(me.put(`/api/tasks/${shipped.id}/values/${version.id}`, { value: v1 }));
    await ok(me.put(`/api/tasks/${dropped.id}/values/${version.id}`, { value: v3 }));

    await ok(me.post(`/api/options/${v1.toUpperCase()}/ship`, { rest: "next" }));
    await ok(me.del(`/api/options/${v3.toUpperCase()}`));

    read = (await board(owner, p.id)) as Board;
    const valueOf = (id: string) => read.tasks.find((t) => t.id === id)?.values[version.id];
    expect(valueOf(shipped.id)).toBe(v2);
    expect(valueOf(dropped.id) ?? null).toBeNull();
  });

  it("a webhook with an unknown kind answers 400", async () => {
    const { project: p, me } = await setUp();
    const error = await refused(
      me.post(`/api/projects/${p.id}/webhooks`, {
        url: "https://example.com/hook",
        kinds: ["banana"],
      }),
    );
    expect(error).toMatch(/"banana" is not a kind/);
    await refused(
      me.post(`/api/projects/${p.id}/webhooks`, {
        url: "https://example.com/hook",
        kinds: "comment",
      }),
    );
  });

  it("an afterId that names nothing answers 400 for an option, a view and a project", async () => {
    const { owner, project: p, me } = await setUp();
    const read = (await board(owner, p.id)) as Board;
    const nothing = "00000000-0000-4000-8000-000000000000";
    const withOptions = read.properties.find((x) => x.options.length > 1)!;
    const [first, second] = withOptions.options;
    await refused(me.patch(`/api/options/${second.id}`, { afterId: nothing }));
    await ok(me.patch(`/api/options/${second.id}`, { afterId: null }));
    await ok(me.patch(`/api/options/${first.id}`, { afterId: second.id.toUpperCase() }));

    const { view } = await ok<{ view: { id: string } }>(
      me.post(`/api/projects/${p.id}/views`, { name: "Second", groupById: withOptions.id }),
    );
    await refused(me.patch(`/api/views/${view.id}`, { afterId: nothing }));
    await ok(me.patch(`/api/views/${view.id}`, { afterId: null }));

    await project(owner);
    await refused(me.patch(`/api/projects/${p.id}/position`, { afterId: nothing }));
    await ok(me.patch(`/api/projects/${p.id}/position`, { afterId: null }));
  });

  it("a run report with stepIndex 1e12 answers 400", async () => {
    const { owner, project: p } = await setUp();
    const t = await task(owner, p.id, "Run on");
    const bot = await agent(owner, p.id);
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${t.id}/run`, { goal: "Work", steps: ["one", "two"] }),
    );
    await refused(bot.api.patch(`/api/runs/${run.id}`, { stepIndex: 1e12 }));
    await refused(bot.api.patch(`/api/runs/${run.id}`, { stepIndex: 51 }));
    await ok(bot.api.patch(`/api/runs/${run.id}`, { stepIndex: 2 }));
  });

  it("a long text with an emoji across the limit is saved whole up to it", async () => {
    const { owner, project: p, me } = await setUp();
    const { property } = await ok<{ property: { id: string } }>(
      me.post(`/api/projects/${p.id}/properties`, { name: "Notes", type: "text" }),
    );
    const t = await task(owner, p.id, "Noted");
    /* 1,999 letters and then an emoji, whose two halves sit at 1,999 and 2,000. */
    const value = `${"a".repeat(1999)}😀 and more`;
    await ok(me.put(`/api/tasks/${t.id}/values/${property.id}`, { value }));
    const read = (await board(owner, p.id)) as Board;
    expect(read.tasks.find((x) => x.id === t.id)?.values[property.id]).toBe("a".repeat(1999));
  });

  it("an id in a path works in either case", async () => {
    const { owner, project: p } = await setUp();
    const t = await task(owner, p.id, "Shouted");
    const bot = await agent(owner, p.id);
    /* A token names its project in lower case; the path says it in upper. */
    expect((await bot.api.get(`/api/projects/${p.id.toUpperCase()}/board`)).status).toBe(200);
    expect((await api(owner).get(`/api/tasks/${t.id.toUpperCase()}`)).status).toBe(200);
  });
});
