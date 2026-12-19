import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db, pool } = await import("@/db");
const { taskValues } = await import("@/db/schema");
const { api, board, join, ok, person, project, task } = await import("@/test/route");
const { buildCard, cardItems, readCardView } = await import("@/lib/card-view");
const { personOf } = await import("@/lib/people");

/*
 * A uuid column reads an id in either case, but a value is jsonb and every
 * reader of it compares text. An id sent in upper case used to be stored as
 * sent, so the task fell into "No value" and filters, counts and ship missed
 * it. USH-701.
 */

type Property = {
  id: string;
  name: string;
  type: string;
  options: { id: string; name: string }[];
};
type Board = {
  properties: Property[];
  tasks: { id: string; values: Record<string, unknown> }[];
  members: { id: string; name: string }[];
};

async function setUp() {
  const me = await person("Ada Upper");
  const p = await project(me);
  const r = api(me);
  const other = await person("Grace Upper");
  await join(p.id, other, "member");
  for (const body of [
    { name: "Size", type: "select", options: ["Small", "Large"] },
    { name: "Tags", type: "multi_select", options: ["Red", "Blue"] },
    { name: "Owner", type: "person" },
    { name: "Duplicates", type: "relation" },
  ]) {
    await ok(r.post(`/api/projects/${p.id}/properties`, body));
  }
  const read = (await board(me, p.id)) as Board;
  const of = (name: string) => read.properties.find((x) => x.name === name)!;
  return { me, other, p, r, size: of("Size"), tags: of("Tags"), owner: of("Owner") };
}

async function stored(taskId: string, propertyId: string) {
  const [row] = await db
    .select({ value: taskValues.value })
    .from(taskValues)
    .where(and(eq(taskValues.taskId, taskId), eq(taskValues.propertyId, propertyId)));
  return row?.value;
}

describe("An id sent in upper case", () => {
  it("stores a select option in lower case, and the card shows the option", async () => {
    const { me, p, r, size } = await setUp();
    const large = size.options.find((o) => o.name === "Large")!;
    const made = await task(me, p.id, "Big one");
    await ok(r.put(`/api/tasks/${made.id}/values/${size.id}`, { value: large.id.toUpperCase() }));
    expect(await stored(made.id, size.id)).toBe(large.id);

    const read = (await board(me, p.id)) as Board;
    const props = read.properties as never[];
    const items = cardItems(readCardView(null, props, null), props);
    const card = buildCard(items, read.tasks.find((t) => t.id === made.id) as never, [] as never);
    const chips = [card.headerL, card.headerR, card.bodyChips, card.footerL, card.footerR].flat();
    expect(chips.map((c) => c.text)).toContain("Large");
  });

  it("reads a person value as that member", async () => {
    const { me, other, p, r, owner } = await setUp();
    const made = await task(me, p.id, "Owned");
    await ok(r.put(`/api/tasks/${made.id}/values/${owner.id}`, { value: other.id.toUpperCase() }));
    expect(await stored(made.id, owner.id)).toBe(other.id);

    const read = (await board(me, p.id)) as Board;
    const value = read.tasks.find((t) => t.id === made.id)!.values[owner.id];
    expect(personOf(value, read.members as never)?.name).toBe("Grace Upper");
  });

  it("stores a multi-select and a task list in lower case, each id once", async () => {
    const { me, p, r, tags } = await setUp();
    const dupes = (await board(me, p.id)) as Board;
    const relation = dupes.properties.find((x) => x.name === "Duplicates")!;
    const red = tags.options.find((o) => o.name === "Red")!;
    const first = await task(me, p.id, "First");
    const made = await task(me, p.id, "Second");
    await ok(
      r.put(`/api/tasks/${made.id}/values/${tags.id}`, { value: [red.id.toUpperCase(), red.id] }),
    );
    expect(await stored(made.id, tags.id)).toEqual([red.id]);
    await ok(
      r.put(`/api/tasks/${made.id}/values/${relation.id}`, { value: [first.id.toUpperCase()] }),
    );
    expect(await stored(made.id, relation.id)).toEqual([first.id]);
    const self = r.put(`/api/tasks/${made.id}/values/${relation.id}`, {
      value: [made.id.toUpperCase()],
    });
    expect((await self).status).toBe(400);
  });

  it("names the property in a task create and the tasks and property of a bulk write", async () => {
    const { me, p, r, size } = await setUp();
    const small = size.options.find((o) => o.name === "Small")!;
    const large = size.options.find((o) => o.name === "Large")!;
    const made = await ok<{ task: { id: string } }>(
      r.post(`/api/projects/${p.id}/tasks`, {
        title: "Made upper",
        values: { [size.id.toUpperCase()]: small.id.toUpperCase() },
      }),
    );
    expect(await stored(made.task.id, size.id)).toBe(small.id);

    const other = await task(me, p.id, "Bulk");
    await ok(
      r.post(`/api/projects/${p.id}/tasks/values`, {
        taskIds: [made.task.id.toUpperCase(), other.id.toUpperCase()],
        propertyId: size.id.toUpperCase(),
        value: large.id.toUpperCase(),
      }),
    );
    expect(await stored(made.task.id, size.id)).toBe(large.id);
    expect(await stored(other.id, size.id)).toBe(large.id);
  });
});

describe("Migration 0051", () => {
  it("lower-cases the ids already stored in upper case and leaves text alone", async () => {
    const { me, other, p, r, size, tags, owner } = await setUp();
    const read = (await board(me, p.id)) as Board;
    const relation = read.properties.find((x) => x.name === "Duplicates")!;
    await ok(r.post(`/api/projects/${p.id}/properties`, { name: "Note", type: "text" }));
    const note = ((await board(me, p.id)) as Board).properties.find((x) => x.name === "Note")!;
    const [red, blue] = tags.options;
    const first = await task(me, p.id, "First");
    const made = await task(me, p.id, "Old");
    const shout = "AB" + other.id.toUpperCase();
    // Written past the route, as an older release did.
    await db.insert(taskValues).values([
      { taskId: made.id, propertyId: size.id, value: size.options[0].id.toUpperCase() },
      { taskId: made.id, propertyId: owner.id, value: other.id.toUpperCase() },
      {
        taskId: made.id,
        propertyId: tags.id,
        value: [blue.id.toUpperCase(), red.id, red.id.toUpperCase()],
      },
      { taskId: made.id, propertyId: relation.id, value: [first.id.toUpperCase()] },
      { taskId: made.id, propertyId: note.id, value: shout },
    ]);

    const sql = readFileSync("drizzle/0051_lower_case_value_ids.sql", "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) await pool.query(statement);

    expect(await stored(made.id, size.id)).toBe(size.options[0].id);
    expect(await stored(made.id, owner.id)).toBe(other.id);
    expect(await stored(made.id, tags.id)).toEqual([blue.id, red.id]);
    expect(await stored(made.id, relation.id)).toEqual([first.id]);
    expect(await stored(made.id, note.id)).toBe(shout);
  });
});
