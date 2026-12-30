import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("./counted-db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { api, board, join, ok, person, project } = await import("@/test/route");
const { statements } = await import("./counted-db");
const { readTrello } = await import("@/lib/import/trello");
const { applyImport } = await import("@/lib/import/apply");
const { db } = await import("@/db");
const { propertyOptions, taskLinks } = await import("@/db/schema");
const { eq, sql } = await import("drizzle-orm");

/*
 * What an import writes. Each test here was a test of `e2e/import.spec.ts`
 * and carries its name. One Trello file through the page stayed there; the
 * page on a phone is `ImportPanel.test.tsx`.
 */

const FIXTURE = "src/test/fixtures/trello-small.json";

/** The file and the answer, as the page posts them. */
function form(mapping: Record<string, unknown> = {}) {
  const sent = new FormData();
  sent.set("file", new File([readFileSync(FIXTURE, "utf8")], "trello.json"));
  sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false, ...mapping }));
  return sent;
}

type Property = { id: string; name: string; options: { id: string; name: string }[] };
type Task = { id: string; title: string; values: Record<string, unknown> };
type Board = { properties: Property[]; tasks: Task[] };

describe("Bringing a board in from Trello", () => {
  it("a card brings its labels, its due date, its checklist and its comments", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);

    expect((await me.post(`/api/projects/${p.id}/import`, form())).status).toBe(201);

    const read = (await board(owner, p.id)) as Board;
    const property = (name: string) => read.properties.find((x) => x.name === name)!;
    const shipped = read.tasks.find((t) => t.title === "Ship the changelog")!;

    const labels = property("Labels");
    expect(
      (shipped.values[labels.id] as string[]).map(
        (id) => labels.options.find((o) => o.id === id)?.name,
      ),
    ).toEqual(["Release"]);
    expect(shipped.values[property("Due").id]).toBe("2026-03-04");

    const { task } = await ok(me.get(`/api/tasks/${shipped.id}`));
    const items = (task.checklist as { text: string }[]).map((i) => i.text);
    expect(items).toContain("Before: Draft it");
    expect(items).toContain("After: Post it");

    const talk = read.tasks.find((t) => t.title === "Talk to the team")!;
    const { task: talked } = await ok(me.get(`/api/tasks/${talk.id}`));
    const said = (talked.comments as { body: string }[]).map((c) => c.body).join("\n");
    expect(said).toContain("I will book the room.");
    expect(said).toContain("Let us do this after the release.");
  });

  it("an import brings no value its task does not show", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);

    /* Due shows only on a task In Progress, so the due date of a card that
       lands in Done must not arrive. */
    await ok(me.post(`/api/projects/${p.id}/properties`, { name: "Due", type: "date" }));
    const before = (await board(owner, p.id)) as Board;
    const due = before.properties.find((x) => x.name === "Due")!;
    const status = before.properties.find((x) => x.name === "Status")!;
    const doing = status.options.find((o) => o.name === "In Progress")!;
    await ok(
      me.patch(`/api/properties/${due.id}`, {
        when: { propertyId: status.id, optionIds: [doing.id] },
      }),
    );

    expect((await me.post(`/api/projects/${p.id}/import`, form())).status).toBe(201);

    const after = (await board(owner, p.id)) as Board;
    const shipped = after.tasks.find((t) => t.title === "Ship the changelog")!;
    expect(shipped.values[status.id]).toBeTruthy();
    expect(shipped.values[status.id]).not.toBe(doing.id);
    expect(shipped.values).not.toHaveProperty(due.id);
  });
});

describe("A board from another source", () => {
  /* A source nobody reads yet, so the write is asked with a board as a reader
     would hand it. */

  function elsewhere(cards: { id: string; name: string; listId: string | null }[]) {
    const read = readTrello(readFileSync(FIXTURE, "utf8"));
    if (!read.ok) throw new Error(read.said);
    const base = read.board.cards[0];
    return {
      ...read.board,
      source: { ...read.board.source, word: "elsewhere", name: "Elsewhere" },
      cards: cards.map((c) => ({
        ...base,
        ...c,
        closed: false,
        labelIds: [],
        memberIds: [],
        checklist: [],
        comments: [],
      })),
    };
  }

  it("takes a card whose id another source already gave", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);
    expect((await me.post(`/api/projects/${p.id}/import`, form())).status).toBe(201);
    const trelloRead = readTrello(readFileSync(FIXTURE, "utf8"));
    if (!trelloRead.ok) throw new Error(trelloRead.said);
    const taken = trelloRead.board.cards[0];

    const made = await applyImport({
      projectId: p.id,
      actorId: owner.id,
      board: elsewhere([{ id: taken.id, name: "Same id, other board", listId: null }]),
      ask: {},
    });
    expect(made).toMatchObject({ tasks: 1, already: 0 });

    /* And the Trello file is still held once. */
    const again = await ok(me.post(`/api/projects/${p.id}/import`, form()));
    expect(again.made.tasks).toBe(0);
  });

  it("brings a card with no column in with the group property empty", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const lists = readTrello(readFileSync(FIXTURE, "utf8"));
    if (!lists.ok) throw new Error(lists.said);
    const list = lists.board.lists[0];

    const made = await applyImport({
      projectId: p.id,
      actorId: owner.id,
      board: elsewhere([
        { id: "item-1", name: "Nowhere yet", listId: null },
        { id: "item-2", name: "In a list", listId: list.id },
      ]),
      ask: {},
    });
    expect(made.tasks).toBe(2);

    const read = (await board(owner, p.id)) as Board;
    const status = read.properties.find((x) => x.name === "Status")!;
    expect(read.tasks.find((t) => t.title === "Nowhere yet")!.values).not.toHaveProperty(status.id);
    expect(read.tasks.find((t) => t.title === "In a list")!.values[status.id]).toBeTruthy();
  });
});

describe("A large import", () => {
  /* Every card set on one member, so every task writes a follow. */
  function assigned(count: number) {
    const read = readTrello(readFileSync(FIXTURE, "utf8"));
    if (!read.ok) throw new Error(read.said);
    const base = read.board.cards[0];
    return {
      ...read.board,
      members: [{ id: "grace", name: "Grace Hopper" }],
      cards: Array.from({ length: count }, (_, i) => ({
        ...base,
        id: `card-${i}`,
        shortLink: `c${i}`,
        name: `Card ${i}`,
        pos: i,
        closed: false,
        parentId: null,
        labelIds: [],
        memberIds: ["grace"],
        checklist: [],
        comments: [],
      })),
    };
  }

  async function cost(count: number) {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const grace = await person("Grace Hopper");
    await join(p.id, grace, "member");
    statements.reset();
    const made = await applyImport({
      projectId: p.id,
      actorId: owner.id,
      board: assigned(count),
      ask: {},
    });
    expect(made.tasks).toBe(count);
    const followed = await db.execute(sql`
      select count(*)::int as n from task_followers f join tasks t on t.id = f.task_id
       where t.project_id = ${p.id} and f.user_id = ${grace.id} and f.reason = 'set'`);
    expect(followed.rows[0]).toEqual({ n: count });
    return {
      all: statements.all,
      tasks: statements.of("insert tasks"),
      values: statements.of("insert task_values"),
      lines: statements.of("insert activity"),
      follows: statements.of("insert task_followers"),
    };
  }

  it("runs as many statements for a few assigned tasks as for many, beyond the batches", async () => {
    // A task holds two values here, its column and its assignee.
    const few = await cost(20);
    expect(await cost(240)).toEqual(few);
    expect(few).toMatchObject({ tasks: 1, values: 1, lines: 1, follows: 1 });

    /* 2,000 tasks go in batches of 500: four of tasks, eight of values, five
       of their 2,001 lines, four of follows, and four reads each of the
       people they hold and of their followers. Before, the follows alone
       took a read and an insert a task. */
    const many = await cost(2_000);
    expect(many).toMatchObject({ tasks: 4, values: 8, lines: 5, follows: 4 });
    expect(many.all).toBe(few.all + 3 + 7 + 4 + 3 + 3 + 3);
  });
});

describe("A file of no kind the import knows", () => {
  it("is refused with a sentence that names the kinds it takes", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const sent = new FormData();
    sent.set("file", new File([JSON.stringify({ hello: "world" })], "other.json"));
    const res = await api(owner).post(`/api/projects/${p.id}/import/preview`, sent);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(
      "That file is not an export the import knows. It takes a board exported from Trello or GitHub.",
    );
  });
});

describe("Bringing a project in from GitHub", () => {
  const GITHUB = "src/test/fixtures/github-small.json";

  function github(file = readFileSync(GITHUB, "utf8")) {
    const sent = new FormData();
    sent.set("file", new File([file], "project.json"));
    sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false }));
    return sent;
  }

  it("an item brings its status, its labels and its link, and only once", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);

    const made = await ok(me.post(`/api/projects/${p.id}/import`, github()));
    expect(made.made.tasks).toBe(4);

    const read = (await board(owner, p.id)) as Board;
    const property = (name: string) => read.properties.find((x) => x.name === name)!;
    const status = property("Status");
    const link = property("Link");
    const labels = property("Labels");
    const name = (prop: Property, id: unknown) => prop.options.find((o) => o.id === id)?.name;

    const pr = read.tasks.find((t) => t.title === "Speed up the board")!;
    expect(name(status, pr.values[status.id])).toBe("Done");
    expect((pr.values[labels.id] as string[]).map((id) => name(labels, id))).toEqual([
      "perf",
      "bug",
    ]);
    expect(pr.values[link.id]).toEqual(["https://github.com/acme/web/pull/15"]);

    const draft = read.tasks.find((t) => t.title === "Write the launch note")!;
    expect(name(status, draft.values[status.id])).toBe("Todo");
    expect(draft.values).not.toHaveProperty(link.id);

    const loose = read.tasks.find((t) => t.title === "Plan the next release")!;
    expect(loose.values).not.toHaveProperty(status.id);

    /* The same file, and the same issue held by another project. */
    expect((await ok(me.post(`/api/projects/${p.id}/import`, github()))).made.tasks).toBe(0);
    const other = JSON.parse(readFileSync(GITHUB, "utf8")) as { items: { id: string }[] };
    for (const item of other.items) item.id = `${item.id}-elsewhere`;
    const shared = await ok(me.post(`/api/projects/${p.id}/import`, github(JSON.stringify(other))));
    /* Only the draft is new: it lives in one project and is its own item. */
    expect(shared.made.tasks).toBe(1);
  });
});

describe("Bringing a GitHub project in with its sub-issues", () => {
  const PROJECT = "src/lib/import/__tests__/fixtures/github-project.json";

  function upload(mapping: Record<string, unknown> = {}) {
    const sent = new FormData();
    sent.set("file", new File([readFileSync(PROJECT, "utf8")], "project.json"));
    sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false, ...mapping }));
    return sent;
  }

  type Parted = Task & { parts: { done: number; total: number } | null; parentId: string | null };

  it("puts every sub-issue under its parent, once, with Priority as a select", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);

    const made = await ok(me.post(`/api/projects/${p.id}/import`, upload()));
    expect(made.made.tasks).toBe(72);

    const read = (await board(owner, p.id)) as Omit<Board, "tasks"> & { tasks: Parted[] };
    const status = read.properties.find((x) => x.name === "Status")!;
    expect(status.options.map((o) => o.name)).toEqual(
      expect.arrayContaining(["Todo", "In Progress", "Done"]),
    );
    /* A new project already has a Priority, so the import finds it and adds
       its options after the ones it has, in GitHub's order. */
    const priority = read.properties.find((x) => x.name === "Priority")!;
    expect(priority.options.map((o) => o.name).slice(-3)).toEqual(["P0", "P1", "P2"]);
    expect(read.properties.filter((x) => x.name === "Priority")).toHaveLength(1);
    const epic = read.tasks.find((t) => t.title === "Epic 1")!;
    expect(priority.options.find((o) => o.id === epic.values[priority.id])?.name).toBe("P1");
    expect(epic.parts).toEqual({ done: 0, total: 3 });
    /* Each part names it, read from the same parent rows. */
    expect(read.tasks.filter((t) => t.parentId === epic.id)).toHaveLength(3);
    expect(epic.parentId).toBeNull();

    const rows = async () =>
      (
        await db
          .select({ fromId: taskLinks.fromId })
          .from(taskLinks)
          .where(eq(taskLinks.kind, "parent"))
      ).length;
    expect(await rows()).toBe(59);

    /* The same file again takes nothing and writes no row twice. */
    expect((await ok(me.post(`/api/projects/${p.id}/import`, upload()))).made.tasks).toBe(0);
    expect(await rows()).toBe(59);
  });

  it("writes P0, P1 and P2 into the options they are pointed at, and adds none", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);

    const { preview } = await ok(me.post(`/api/projects/${p.id}/import/preview`, upload()));
    const [select] = preview.selects as {
      sourceId: string;
      propertyId: string;
      name: string;
      options: { sourceId: string; name: string }[];
    }[];
    expect(select.name).toBe("Priority");
    const before = ((await board(owner, p.id)) as Board).properties.find(
      (x) => x.id === select.propertyId,
    )!;
    const targets = before.options.slice(0, 3);
    const picks = Object.fromEntries(select.options.map((o, at) => [o.sourceId, targets[at].id]));

    await ok(
      me.post(`/api/projects/${p.id}/import`, upload({ selects: { [select.sourceId]: picks } })),
    );

    const read = (await board(owner, p.id)) as Board;
    const after = read.properties.find((x) => x.id === select.propertyId)!;
    expect(after.options.map((o) => o.name)).toEqual(before.options.map((o) => o.name));
    const epic = read.tasks.find((t) => t.title === "Epic 1")!;
    /* Epic 1 is P1 on GitHub. */
    expect(epic.values[after.id]).toBe(targets[1].id);
    const held = new Set(read.tasks.map((t) => t.values[after.id]).filter(Boolean));
    expect([...held].every((id) => targets.some((o) => o.id === id))).toBe(true);
  });

  it("folds two fields of one name into one property, and the import does not fail", async () => {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);
    const field = (id: string, options: string[]) => ({
      id,
      name: "Priority",
      dataType: "SINGLE_SELECT",
      options: options.map((name) => ({ id: `${id}-${name}`, name })),
    });
    const file = {
      data: {
        user: {
          projectV2: {
            title: "Twins",
            fields: { nodes: [field("FA", ["P0", "P1"]), field("FB", ["P1", "P9"])] },
            items: {
              totalCount: 1,
              nodes: [
                {
                  id: "I1",
                  isArchived: false,
                  fieldValues: {
                    nodes: [
                      { optionId: "FA-P0", field: { id: "FA" } },
                      { optionId: "FB-P9", field: { id: "FB" } },
                    ],
                  },
                  content: {
                    __typename: "Issue",
                    url: "https://github.com/acme/web/issues/1",
                    number: 1,
                    title: "Both at once",
                    body: "",
                    state: "OPEN",
                    repository: { nameWithOwner: "acme/web" },
                    labels: { nodes: [] },
                    assignees: { nodes: [] },
                  },
                },
              ],
            },
          },
        },
      },
    };
    const sent = new FormData();
    sent.set("file", new File([JSON.stringify(file)], "project.json"));
    sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false }));

    const made = await ok(me.post(`/api/projects/${p.id}/import`, sent));
    expect(made.made.tasks).toBe(1);
    const read = (await board(owner, p.id)) as Board;
    const priority = read.properties.filter((x) => x.name === "Priority");
    expect(priority).toHaveLength(1);
    const task = read.tasks.find((t) => t.title === "Both at once")!;
    expect(priority[0].options.find((o) => o.id === task.values[priority[0].id])?.name).toBe("P0");
  });
});

describe("Where new columns stand", () => {
  /** The small Trello file with the lists of a team that moves over. */
  function team() {
    const file = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
      lists: { id: string; name: string; closed: boolean; pos: number }[];
      cards: { idList: string }[];
    };
    const names = ["Ideas", "To Do", "Doing", "Review", "Done"];
    file.lists = names.map((name, at) => ({
      id: `list-${at}`,
      name,
      closed: false,
      pos: (at + 1) * 1000,
    }));
    for (const card of file.cards) card.idList = "list-4";
    const sent = new FormData();
    sent.set("file", new File([JSON.stringify(file)], "trello.json"));
    sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false }));
    return sent;
  }

  /** Every option of the property, as the database orders it. */
  async function ranks(propertyId: string) {
    return db
      .select({
        id: propertyOptions.id,
        name: propertyOptions.name,
        position: propertyOptions.position,
      })
      .from(propertyOptions)
      .where(eq(propertyOptions.propertyId, propertyId))
      .orderBy(sql`${propertyOptions.position} COLLATE "C"`);
  }

  async function fresh() {
    const owner = await person("Ada Lovelace");
    const p = await project(owner);
    const me = api(owner);
    const read = (await board(owner, p.id)) as Board;
    const status = read.properties.find((x) => x.name === "Status")!;
    return { owner, p, me, status, before: await ranks(status.id) };
  }

  it("a Trello file puts its new columns before Done, in its own order", async () => {
    const { p, me, status, before } = await fresh();
    expect((await me.post(`/api/projects/${p.id}/import`, team())).status).toBe(201);

    const after = await ranks(status.id);
    expect(after.map((o) => o.name)).toEqual([
      "Later",
      "Backlog",
      "Todo",
      "In Progress",
      "Ready",
      "Ideas",
      "Doing",
      "Review",
      "Done",
    ]);
    /* Only new rows: every option that was there keeps its rank. */
    for (const old of before) expect(after.find((o) => o.id === old.id)).toEqual(old);
  });

  it("a GitHub status the board lacks stands before Done too", async () => {
    const { p, me, status } = await fresh();
    const file = JSON.parse(readFileSync("src/test/fixtures/github-small.json", "utf8")) as {
      items: { status?: string }[];
    };
    file.items[0].status = "Blocked";
    const sent = new FormData();
    sent.set("file", new File([JSON.stringify(file)], "project.json"));
    sent.set("mapping", JSON.stringify({ lists: {}, labels: {}, archived: false }));
    expect((await me.post(`/api/projects/${p.id}/import`, sent)).status).toBe(201);

    const names = (await ranks(status.id)).map((o) => o.name);
    expect(names.slice(-2)).toEqual(["Blocked", "Done"]);
  });

  it("with Done when off, new columns go to the end and nothing moves", async () => {
    const { p, me, status, before } = await fresh();
    await ok(me.patch(`/api/projects/${p.id}`, { doneWhen: null }));
    expect((await me.post(`/api/projects/${p.id}/import`, team())).status).toBe(201);

    const after = await ranks(status.id);
    expect(after.map((o) => o.name).slice(-3)).toEqual(["Ideas", "Doing", "Review"]);
    expect(after.slice(0, before.length)).toEqual(before);
  });

  it("with Done when on another property, new columns go to the end", async () => {
    const { owner, p, me, status, before } = await fresh();
    const read = (await board(owner, p.id)) as Board;
    const priority = read.properties.find((x) => x.name === "Priority")!;
    await ok(
      me.patch(`/api/projects/${p.id}`, {
        doneWhen: { propertyId: priority.id, optionIds: [priority.options[0].id] },
      }),
    );
    expect((await me.post(`/api/projects/${p.id}/import`, team())).status).toBe(201);

    const after = await ranks(status.id);
    expect(after.map((o) => o.name).slice(-3)).toEqual(["Ideas", "Doing", "Review"]);
    expect(after.slice(0, before.length)).toEqual(before);
  });

  it("when the first option is a done one, new columns stand at the very front", async () => {
    const { p, me, status, before } = await fresh();
    await ok(
      me.patch(`/api/projects/${p.id}`, {
        doneWhen: { propertyId: status.id, optionIds: [before[0].id, before.at(-1)!.id] },
      }),
    );
    expect((await me.post(`/api/projects/${p.id}/import`, team())).status).toBe(201);

    const after = await ranks(status.id);
    expect(after.map((o) => o.name).slice(0, 4)).toEqual(["Ideas", "Doing", "Review", "Later"]);
    for (const old of before) expect(after.find((o) => o.id === old.id)).toEqual(old);
  });
});
