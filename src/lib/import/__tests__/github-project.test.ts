import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GITHUB } from "../github";
import { droppedSaid, planImport, previewOf, type ProjectShape } from "../plan";
import { readExport } from "../read";
import type { SourceBoard } from "../source";

/**
 * Reading the paginated GraphQL export of a GitHub project.
 *
 * The fixture is an anonymised export of a real project: 72 open issues, 11
 * epics with 59 sub-issues one level deep, Status with Todo, In Progress and
 * Done, and Priority with P0, P1 and P2.
 */

const FIXTURE = "src/lib/import/__tests__/fixtures/github-project.json";

function raw(): string {
  return readFileSync(FIXTURE, "utf8");
}

function read(file: string = raw()): SourceBoard {
  const got = readExport(file);
  if (!got.ok) throw new Error(got.said);
  return got.board;
}

function empty(over: Partial<ProjectShape> = {}): ProjectShape {
  return { properties: [], members: [], groupPropertyId: null, already: new Set(), ...over };
}

/** One page of the export with these items and only a Status field. */
function page(items: unknown[]) {
  return {
    data: {
      user: {
        projectV2: {
          title: "Small",
          fields: {
            nodes: [
              {
                id: "F1",
                name: "Status",
                dataType: "SINGLE_SELECT",
                options: [{ id: "O1", name: "Todo" }],
              },
            ],
          },
          items: { totalCount: items.length, nodes: items },
        },
      },
    },
  };
}

function issue(n: number, parent: number | null, state = "OPEN") {
  return {
    id: `I${n}`,
    isArchived: false,
    fieldValues: { nodes: [] },
    content: {
      __typename: "Issue",
      url: `https://github.com/acme/web/issues/${n}`,
      number: n,
      title: `Issue ${n}`,
      body: "",
      state,
      repository: { nameWithOwner: "acme/web" },
      parent: parent === null ? null : { url: `https://github.com/acme/web/issues/${parent}` },
      labels: { nodes: [] },
      assignees: { nodes: [] },
    },
  };
}

describe("The GraphQL export of a GitHub project", () => {
  it("brings every item, every Status option as a list and Priority as a select", () => {
    const board = read();
    expect(board.source.word).toBe(GITHUB.word);
    expect(board.cards).toHaveLength(72);
    expect(board.lists.map((l) => l.name)).toEqual(["Todo", "In Progress", "Done"]);
    expect(board.selects.map((s) => s.name)).toEqual(["Priority"]);
    expect(board.selects[0].options.map((o) => o.name)).toEqual(["P0", "P1", "P2"]);
    expect(board.cards.filter((c) => Object.keys(c.selects).length > 0)).toHaveLength(46);
    expect(board.warning).toBeNull();
  });

  it("names 59 sub-issues under 11 parents", () => {
    const plan = planImport(read(), empty());
    expect(plan.parents).toEqual({ parts: 59, parents: 11, outside: 0, deeper: 0, behind: 0 });
    expect(previewOf(plan).parents).toEqual({ parts: 59, parents: 11 });
  });

  it("says which selects it will make, and makes Done a column nobody holds", () => {
    const preview = previewOf(planImport(read(), empty()));
    expect(preview.properties).toContainEqual({ name: "Priority", making: true });
    expect(preview.lists.map((l) => [l.name, l.making])).toEqual([
      ["Todo", true],
      ["In Progress", true],
      ["Done", true],
    ]);
  });

  it("finds a select of the same name rather than making a second", () => {
    const plan = planImport(
      read(),
      empty({
        groupPropertyId: "prop-status",
        properties: [
          { id: "prop-status", name: "Status", type: "select", options: [] },
          {
            id: "prop-priority",
            name: "priority",
            type: "select",
            options: [{ id: "opt-p1", name: "P1" }],
          },
        ],
      }),
    );
    const [priority] = plan.selects;
    expect(priority.property).toEqual({ id: "prop-priority", name: "priority", making: false });
    expect(priority.options.map((o) => [o.name, o.optionId])).toEqual([
      ["P0", null],
      ["P1", "opt-p1"],
      ["P2", null],
    ]);
  });

  it("folds two single-select fields of one name into one select, the first value first", () => {
    const one = page([
      {
        ...issue(1, null),
        fieldValues: {
          nodes: [
            { optionId: "A1", field: { id: "FA" } },
            { optionId: "B2", field: { id: "FB" } },
          ],
        },
      },
      {
        ...issue(2, null),
        fieldValues: { nodes: [{ optionId: "B2", field: { id: "FB" } }] },
      },
    ]);
    one.data.user.projectV2.fields.nodes.push(
      { id: "FA", name: "Team", dataType: "SINGLE_SELECT", options: [{ id: "A1", name: "Web" }] },
      {
        id: "FB",
        name: "team",
        dataType: "SINGLE_SELECT",
        options: [{ id: "B2", name: "Api" }],
      },
    );
    const board = read(JSON.stringify(one));
    expect(board.selects).toEqual([
      {
        id: "field:FA",
        name: "Team",
        options: [
          { id: "option:A1", name: "Web" },
          { id: "option:B2", name: "Api" },
        ],
      },
    ]);
    expect(board.cards.map((c) => c.selects)).toEqual([
      { "field:FA": "option:A1" },
      { "field:FA": "option:B2" },
    ]);
    const plan = planImport(board, empty());
    expect(plan.selects).toHaveLength(1);
    expect(plan.selects[0].cards).toBe(2);
  });

  it("names a custom text field as left behind, and never the Title", () => {
    const one = page([
      {
        ...issue(1, null),
        fieldValues: {
          nodes: [
            { text: "Issue 1", field: { id: "FT", name: "Title" } },
            { text: "Ask Ana first", field: { id: "FN", name: "Notes" } },
          ],
        },
      },
    ]);
    one.data.user.projectV2.fields.nodes.push(
      { id: "FT", name: "Title", dataType: "TITLE" } as never,
      { id: "FN", name: "Notes", dataType: "TEXT" } as never,
    );
    const said = droppedSaid(planImport(read(JSON.stringify(one)), empty()));
    expect(said.some((line) => line.includes("Title"))).toBe(false);
    expect(said.some((line) => line.includes("Notes"))).toBe(true);
  });

  it("points P0, P1 and P2 at Urgent, High and Medium and adds no option", () => {
    const board = read();
    const [priority] = board.selects;
    const shape = empty({
      groupPropertyId: "prop-status",
      properties: [
        { id: "prop-status", name: "Status", type: "select", options: [] },
        {
          id: "prop-priority",
          name: "Priority",
          type: "select",
          options: [
            { id: "opt-urgent", name: "Urgent" },
            { id: "opt-high", name: "High" },
            { id: "opt-medium", name: "Medium" },
            { id: "opt-low", name: "Low" },
          ],
        },
      ],
    });
    const to = ["opt-urgent", "opt-high", "opt-medium"];
    const picks = Object.fromEntries(priority.options.map((o, at) => [o.id, to[at]]));

    const proposed = previewOf(planImport(board, shape)).selects;
    expect(proposed.map((s) => [s.name, s.making])).toEqual([["Priority", false]]);
    expect(proposed[0].options.map((o) => [o.name, o.optionId, o.making])).toEqual([
      ["P0", null, true],
      ["P1", null, true],
      ["P2", null, true],
    ]);

    const plan = planImport(board, shape, { selects: { [priority.id]: picks } });
    const [select] = plan.selects;
    expect(select.options.map((o) => [o.name, o.optionName, o.making])).toEqual([
      ["P0", "Urgent", false],
      ["P1", "High", false],
      ["P2", "Medium", false],
    ]);
    /* The write reads each value through the row of its option. */
    const held = new Map(select.options.map((o) => [o.sourceId, o.optionId]));
    const written = new Set(
      plan.tasks.filter((t) => t.selects[priority.id]).map((t) => held.get(t.selects[priority.id])),
    );
    expect([...written].sort()).toEqual(["opt-high", "opt-medium", "opt-urgent"]);

    /* A stale id falls back to the proposal. */
    const stale = planImport(board, shape, {
      selects: { [priority.id]: { [priority.options[0].id]: "gone" } },
    });
    expect(stale.selects[0].options[0].making).toBe(true);
  });

  it("reads one page as well as an array of them, and the old file still reads", () => {
    const one = read(JSON.stringify(page([issue(1, null)])));
    expect(one.cards).toHaveLength(1);
    expect(one.name).toBe("Small");
    expect(read(readFileSync("src/test/fixtures/github-small.json", "utf8")).cards).toHaveLength(4);
  });

  it("leaves out a parent outside the file and a second level, and says how many", () => {
    /* 1 ← 2 ← 3 is two levels; 4's parent is not in the file. */
    const board = read(
      JSON.stringify([page([issue(1, null), issue(2, 1)]), page([issue(3, 2), issue(4, 99)])]),
    );
    const plan = planImport(board, empty());
    expect(plan.parents).toEqual({ parts: 1, parents: 1, outside: 1, deeper: 1, behind: 0 });
    const parentOf = (n: number) =>
      plan.tasks.find((t) => t.sourceKey === `acme/web#${n}`)?.parent?.sourceId ?? null;
    expect(parentOf(2)).toBe("https://github.com/acme/web/issues/1");
    expect(parentOf(3)).toBeNull();
    expect(parentOf(4)).toBeNull();
    expect(droppedSaid(plan)).toContain(
      "2 parts come without a parent: 1 names a parent outside this file and 1 would be a second level.",
    );
  });

  it("brings a closed issue only when the archived switch is on", () => {
    const board = read(JSON.stringify(page([issue(1, null, "CLOSED"), issue(2, 1)])));
    const off = planImport(board, empty());
    expect(off.tasks).toHaveLength(1);
    expect(off.parents.behind).toBe(1);
    const on = planImport(board, empty(), { archived: true });
    expect(on.tasks.map((t) => t.archived)).toEqual([true, false]);
    expect(on.parents.parts).toBe(1);
  });

  it("puts a new part under the task an earlier import made of its parent", () => {
    const board = read(JSON.stringify(page([issue(1, null), issue(2, 1)])));
    const url = "https://github.com/acme/web/issues/1";
    const plan = planImport(
      board,
      empty({ already: new Set([url]), taken: new Map([[url, "task-1"]]) }),
    );
    expect(plan.tasks.map((t) => t.parent)).toEqual([{ sourceId: url, taskId: "task-1" }]);
  });
});
