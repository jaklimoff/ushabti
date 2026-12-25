import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { agent, api, board, ok, person, project } = await import("@/test/route");

/*
 * The server's half of a view that changes kind, and of a view's own card
 * view. Each test was a test of `e2e/list.spec.ts` or `e2e/card-view.spec.ts`,
 * and carries its name. What the screen draws of them is in `List.test.tsx`
 * and `CardViewPanel.test.tsx`.
 */

type View = { id: string; name: string; kind: string; groupById: string | null };
type Property = { id: string; name: string };

async function setUp() {
  const owner = await person("Views Owner");
  const p = await project(owner);
  const me = api(owner);
  // A second select and a board of it, which a new project no longer has.
  const { property: phase } = await ok<{ property: Property }>(
    me.post(`/api/projects/${p.id}/properties`, {
      name: "Phase",
      type: "select",
      options: ["PoC", "MVP", "GA"],
    }),
  );
  await ok(
    me.post(`/api/projects/${p.id}/views`, { name: "Phases", kind: "board", groupById: phase.id }),
  );
  const read = await board(owner, p.id);
  const view = (name: string) => (read.views as View[]).find((v) => v.name === name)!;
  const property = (name: string) => (read.properties as Property[]).find((x) => x.name === name)!;
  return { owner, project: p, me, view, property };
}

describe("A list view", () => {
  it("keeps its columns when it becomes a board and comes back", async () => {
    const { owner, project: p, me, view } = await setUp();
    const phases = view("Phases");

    await ok(me.patch(`/api/views/${phases.id}`, { kind: "list" }));
    const asList = (await board(owner, p.id)).views.find((v: View) => v.id === phases.id);
    expect(asList.kind).toBe("list");
    // A list never reads it, and still keeps it.
    expect(asList.groupById).toBe(phases.groupById);

    await ok(me.patch(`/api/views/${phases.id}`, { kind: "board" }));
    const back = (await board(owner, p.id)).views.find((v: View) => v.id === phases.id);
    expect(back.groupById).toBe(phases.groupById);
  });

  it("can be made on a project with nothing to group by", async () => {
    const { owner, project: p, me, view, property } = await setUp();

    // Take away every property a board could use for its columns, as the spec
    // did: the other boards go, the main view becomes a list, and the three go.
    await ok(me.del(`/api/views/${view("Phases").id}`));
    await ok(me.del(`/api/views/${view("List").id}`));
    await ok(me.patch(`/api/views/${view("Board").id}`, { kind: "list" }));
    for (const name of ["Status", "Assignee", "Phase"]) {
      await ok(me.del(`/api/properties/${property(name).id}`));
    }

    // A list needs no property to group by.
    const { view: made } = await ok<{ view: View }>(
      me.post(`/api/projects/${p.id}/views`, {
        name: "Second list",
        kind: "list",
        groupById: null,
      }),
    );
    expect(made).toMatchObject({ name: "Second list", kind: "list" });
    const names = (await board(owner, p.id)).views.map((v: View) => v.name);
    expect(names).toContain("Second list");
  });

  it("does not pin the property it once grouped by", async () => {
    const { me, view, property } = await setUp();
    const phase = property("Phase");

    // A board refuses it: the view would have nothing to make columns from.
    const refused = await me.del(`/api/properties/${phase.id}`);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toContain("Phases");

    // A list remembers the property but never reads one, and a remembered word
    // must not hold a property nobody is using.
    await ok(me.patch(`/api/views/${view("Phases").id}`, { kind: "list" }));
    await ok(me.del(`/api/properties/${phase.id}`));
  });
});

describe("Parts under their parent", () => {
  it("is a view setting a person turns on and off, and an agent does not", async () => {
    const { owner, project: p, me, view } = await setUp();
    const list = view("List");
    const nested = async () =>
      (await board(owner, p.id)).views.find((v: View) => v.id === list.id).nested;
    expect(await nested()).toBe(false);

    await ok(me.patch(`/api/views/${list.id}`, { nested: true }));
    expect(await nested()).toBe(true);

    // How the team's list reads is the people's call, as the starting fold is.
    const bot = await agent(owner, p.id, "Nester");
    const refused = await api(bot).patch(`/api/views/${list.id}`, { nested: false });
    expect(refused.status).toBe(403);
    expect(await nested()).toBe(true);

    // Anything but a plain true reads as off.
    await ok(me.patch(`/api/views/${list.id}`, { nested: "yes" }));
    expect(await nested()).toBe(false);
  });
});

describe("A view's own card view", () => {
  /* The route's half of "a view's menu arranges a card view for that view only". */
  it("a copy must say where its rows sit; a body without them is refused", async () => {
    const { me, view } = await setUp();
    const answer = await me.patch(`/api/views/${view("Phases").id}/card-view`, { cardView: {} });
    expect(answer.status).toBe(400);
  });

  /* The kept half of e2e/card-panel.spec.ts, "a list opens its Columns, and
     a board its card", which read the list again after a reload. What the
     drawer sends is `ColumnsPanel.test.tsx`. */
  it("keeps a list's column taken off and a look picked, and leaves the project's card alone", async () => {
    const { owner, project: p, me } = await setUp();
    const made = await ok<{ view: View }>(
      me.post(`/api/projects/${p.id}/views`, { name: "Rows", kind: "list" }),
    );
    type Rows = Record<string, { place: string; mode: string }>;
    const before = await board(owner, p.id);
    const props = before.properties as Property[];
    const priority = props.find((x) => x.name === "Priority")!;
    const status = props.find((x) => x.name === "Status")!;
    const rows: Rows = structuredClone(before.cardView.rows);
    rows[priority.id] = { ...rows[priority.id], place: "off" };
    rows[status.id] = { ...rows[status.id], mode: "fill" };
    await ok(me.patch(`/api/views/${made.view.id}/card-view`, { cardView: { rows } }));

    const after = await board(owner, p.id);
    const list = (after.views as (View & { cardView: { rows: Rows } | null })[]).find(
      (v) => v.id === made.view.id,
    )!;
    expect(list.cardView!.rows[priority.id].place).toBe("off");
    expect(list.cardView!.rows[status.id].mode).toBe("fill");
    expect((after.cardView.rows as Rows)[priority.id]).toEqual(before.cardView.rows[priority.id]);
  });
});

describe("A timeline view", () => {
  async function dated() {
    const set = await setUp();
    const date = async (name: string) =>
      (
        await ok<{ property: Property }>(
          set.me.post(`/api/projects/${set.project.id}/properties`, { name, type: "date" }),
        )
      ).property;
    return { ...set, start: await date("Start"), due: await date("Due") };
  }

  it("keeps its two dates in its config, with no migration", async () => {
    const { owner, project: p, me, start, due } = await dated();
    const { view: made } = await ok<{ view: View & { dates: unknown } }>(
      me.post(`/api/projects/${p.id}/views`, {
        name: "When",
        kind: "timeline",
        dates: { startBy: start.id, endBy: due.id },
      }),
    );
    expect(made).toMatchObject({ kind: "timeline", groupById: null });
    expect(made.dates).toEqual({ startBy: start.id, endBy: due.id });

    // Starts on may be nothing.
    await ok(me.patch(`/api/views/${made.id}`, { dates: { startBy: null, endBy: due.id } }));
    const read = (await board(owner, p.id)).views.find((v: View) => v.id === made.id);
    expect(read.dates).toEqual({ startBy: null, endBy: due.id });
  });

  it("is refused with no date to end on, or a property that is not a date", async () => {
    const { me, project: p, property } = await dated();
    const none = await me.post(`/api/projects/${p.id}/views`, { name: "T", kind: "timeline" });
    expect(none.status).toBe(400);
    const select = await me.post(`/api/projects/${p.id}/views`, {
      name: "T",
      kind: "timeline",
      dates: { endBy: property("Status").id },
    });
    expect(select.status).toBe(400);
  });

  it("reads a deleted property as none, and the delete is not refused", async () => {
    const { owner, project: p, me, start, due } = await dated();
    const { view: made } = await ok<{ view: View }>(
      me.post(`/api/projects/${p.id}/views`, {
        name: "When",
        kind: "timeline",
        dates: { startBy: start.id, endBy: due.id },
      }),
    );
    await ok(me.del(`/api/properties/${due.id}`));
    const read = (await board(owner, p.id)).views.find((v: View) => v.id === made.id);
    expect(read.dates).toEqual({ startBy: start.id, endBy: null });
  });
});
