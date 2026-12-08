import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { currentOption } from "@/lib/filters";
import type { PropertyDTO } from "@/lib/types";

/**
 * `board.mjs new` with a description and a parent, `set --add` and
 * `--remove` on a list, and `ship` of a sprint and of any dated select,
 * against a board that records what was asked.
 */
const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

type Option = {
  id: string;
  name: string;
  startAt: string | null;
  targetAt: string | null;
  shippedAt: string | null;
};
const opt = (id: string, startAt: string | null, targetAt: string | null, shippedAt = null) =>
  ({ id, name: id, startAt, targetAt, shippedAt }) as Option;

function boardWith(sprints: Option[], today: string) {
  return {
    project: { id: "p1", name: "Demo", key: "T", releaseBy: null, sprintBy: "spr" },
    today,
    properties: [
      { id: "links", name: "Pull requests", type: "link", config: {}, options: [] },
      { id: "dup", name: "Duplicate of", type: "relation", config: {}, options: [] },
      {
        id: "labels",
        name: "Labels",
        type: "multi_select",
        config: {},
        options: [opt("UX", null, null), opt("Bug", null, null)],
      },
      {
        id: "status",
        name: "Status",
        type: "select",
        config: {},
        options: [opt("Todo", null, null)],
      },
      {
        id: "epic",
        name: "Epic",
        type: "select",
        config: { dated: true },
        options: [opt("Checkout", null, "2026-12-20")],
      },
      { id: "spr", name: "Sprint", type: "iteration", config: {}, options: sprints },
    ],
    members: [],
    tasks: [
      { id: "t1", key: "T-1", title: "One", values: {}, parentId: null },
      { id: "t2", key: "T-2", title: "Two", values: {}, parentId: "t1" },
      { id: "t3", key: "T-3", title: "Three", values: {}, parentId: null },
    ],
    runs: [],
    archived: [],
  };
}

const HELD = {
  links: ["https://x/pull/1", "https://x/pull/2"],
  dup: ["t3"],
  labels: ["Bug"],
};

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function cli(
  args: string[],
  {
    sprints = [] as Option[],
    today = "2026-12-08",
    parentKept = true,
  }: { sprints?: Option[]; today?: string; parentKept?: boolean } = {},
) {
  const writes: { method: string; url: string; body: unknown }[] = [];
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const sent = raw ? JSON.parse(raw) : null;
      let body: unknown = { ok: true };
      if (req.url === "/api/agent/me") body = { agent: { name: "Scribe" }, project: { id: "p1" } };
      else if (req.url === "/api/projects/p1/board") body = boardWith(sprints, today);
      else if (req.method === "GET" && req.url === "/api/tasks/t1")
        body = { task: { values: HELD } };
      else {
        writes.push({ method: req.method ?? "", url: req.url ?? "", body: sent });
        if (req.url === "/api/projects/p1/tasks") {
          body = {
            task: { id: "t9", key: "T-9", parentId: parentKept ? (sent.parentId ?? null) : null },
          };
        } else if (req.url?.endsWith("/ship")) {
          body = { archived: 2, moved: 1, rest: sent.rest, shippedAt: today, taken: 0 };
        } else if (req.url === "/api/projects/p1/tasks/values") {
          body = { set: 1, value: sent.value, change: sent.change, dropped: [] };
        }
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready));
  const { port } = server!.address() as AddressInfo;
  return new Promise<{ code: number | null; out: string; err: string; writes: typeof writes }>(
    (done) => {
      const child = spawn(process.execPath, [BOARD_MJS, ...args], {
        env: { ...process.env, USHABTI_URL: `http://127.0.0.1:${port}`, USHABTI_TOKEN: "ush_test" },
      });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      child.on("close", (code) => done({ code, out, err, writes }));
    },
  );
}

describe("board.mjs new", () => {
  it("sends the description and the parent with the title", async () => {
    const { code, out, err, writes } = await cli([
      "new",
      "Retry on 503",
      "--description",
      "The queue **gives up**.",
      "--parent",
      "t-1",
    ]);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(writes).toEqual([
      {
        method: "POST",
        url: "/api/projects/p1/tasks",
        body: {
          title: "Retry on 503",
          values: {},
          description: "The queue **gives up**.",
          parentId: "t1",
        },
      },
    ]);
    expect(out).toContain("T-9 created, a part of T-1");
  });

  it("reads the description from --file", async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "skill-new-")), "notes.md");
    writeFileSync(file, "# Notes\n\nFrom a file.\n");
    const { code, writes } = await cli(["new", "Two", "--file", file]);
    expect(code).toBe(0);
    expect((writes[0].body as { description: string }).description).toBe(
      "# Notes\n\nFrom a file.\n",
    );
  });

  it("refuses a parent that is itself a part, and writes nothing", async () => {
    const { code, err, writes } = await cli(["new", "Two", "--parent", "T-2"]);
    expect(code).toBe(1);
    expect(err).toContain("T-2 is a part of T-1, and a part has no parts. Nothing was written.");
    expect(writes).toEqual([]);
  });

  it("says so when the board left the parent out", async () => {
    const { code, err } = await cli(["new", "Two", "--parent", "T-1"], { parentKept: false });
    expect(code).toBe(1);
    expect(err).toContain("T-9 created, but not as a part of T-1");
  });

  it("refuses --description and --file together", async () => {
    const { code, err, writes } = await cli(["new", "Two", "--description", "a", "--file", "b"]);
    expect(code).toBe(1);
    expect(err).toContain("--description or --file, not both");
    expect(writes).toEqual([]);
  });
});

describe("board.mjs set --remove and --add", () => {
  it("takes one link out of a Link property and keeps the rest", async () => {
    const { code, out, writes } = await cli([
      "set",
      "T-1",
      "Pull requests",
      "--remove",
      "https://x/pull/1",
    ]);
    expect(code).toBe(0);
    expect(writes).toEqual([
      { method: "PUT", url: "/api/tasks/t1/values/links", body: { value: ["https://x/pull/2"] } },
    ]);
    expect(out).toContain("T-1: Pull requests = https://x/pull/2");
  });

  it("takes one task out of a Tasks property through the route that removes one", async () => {
    const { code, writes } = await cli(["set", "T-1", "Duplicate of", "--remove", "T-3"]);
    expect(code).toBe(0);
    expect(writes).toEqual([{ method: "DELETE", url: "/api/tasks/t1/values/dup/t3", body: null }]);
  });

  it("takes one option out of a multi-select, on the server", async () => {
    const { code, writes } = await cli(["set", "T-1", "Labels", "--remove", "bug"]);
    expect(code).toBe(0);
    expect(writes).toEqual([
      {
        method: "POST",
        url: "/api/projects/p1/tasks/values",
        body: { taskIds: ["t1"], propertyId: "labels", value: "Bug", change: "remove" },
      },
    ]);
  });

  it("adds options to a multi-select, one call each", async () => {
    const { code, writes } = await cli(["set", "T-1", "Labels", "--add", "UX, Bug"]);
    expect(code).toBe(0);
    expect(writes.map((w) => (w.body as { value: string; change: string }).value)).toEqual([
      "UX",
      "Bug",
    ]);
    expect(writes.every((w) => (w.body as { change: string }).change === "add")).toBe(true);
  });

  it("refuses --remove on a property that holds one value", async () => {
    const { code, err, writes } = await cli(["set", "T-1", "Status", "--remove", "Todo"]);
    expect(code).toBe(1);
    expect(err).toContain("--remove is for a Link, a Tasks or a multi-select property");
    expect(writes).toEqual([]);
  });
});

describe("board.mjs ship", () => {
  const sprints = [
    opt("S1", "2026-11-10", "2026-11-23", "2026-11-23" as never),
    opt("S2", null, "2026-12-07"),
    opt("S3", null, "2026-12-21"),
  ];

  it("with --sprint and no name closes the current sprint", async () => {
    const { code, out, writes } = await cli(["ship", "--sprint", "--rest", "next"], { sprints });
    expect(code).toBe(0);
    // S2 ended yesterday and nobody shipped it, so it is still the current one.
    expect(writes).toEqual([
      { method: "POST", url: "/api/options/S2/ship", body: { rest: "next" } },
    ]);
    expect(out).toContain("Sprint S2 shipped 2026-12-08");
  });

  it("with --sprint and a name closes that sprint", async () => {
    const { code, writes } = await cli(["ship", "s3", "--sprint", "--rest", "leave"], { sprints });
    expect(code).toBe(0);
    expect(writes[0].url).toBe("/api/options/S3/ship");
  });

  it("ships a named option of any dated select with --prop", async () => {
    const { code, writes } = await cli(["ship", "Checkout", "--prop", "Epic", "--rest", "clear"]);
    expect(code).toBe(0);
    expect(writes).toEqual([
      { method: "POST", url: "/api/options/Checkout/ship", body: { rest: "clear" } },
    ]);
  });

  it("refuses --prop on a select with no dates", async () => {
    const { code, err, writes } = await cli(["ship", "Todo", "--prop", "Status", "--rest", "next"]);
    expect(code).toBe(1);
    expect(err).toContain("Status carries no dates");
    expect(writes).toEqual([]);
  });

  it("says so when no sprint is current", async () => {
    const { code, err, writes } = await cli(["ship", "--sprint", "--rest", "next"], {
      sprints: [opt("S9", "2027-01-01", "2027-01-14")],
    });
    expect(code).toBe(1);
    expect(err).toContain("No Sprint is current on 2026-12-08");
    expect(writes).toEqual([]);
  });

  /* The skill has no dependency, so it carries its own copy of the rule.
     Each case must pick the sprint the board's filter "is current" picks. */
  it.each([
    ["the oldest ended and unshipped", sprints, "2026-12-08"],
    ["the one holding today", [opt("A", "2026-12-01", "2026-12-14")], "2026-12-08"],
    [
      "the next one after a sprint shipped early",
      [opt("A", "2026-12-01", "2026-12-14", "2026-12-05" as never), opt("B", null, "2026-12-28")],
      "2026-12-08",
    ],
    [
      "a start nobody wrote, after the previous end",
      [opt("A", "2026-11-01", "2026-11-14", "2026-11-14" as never), opt("B", null, "2026-11-28")],
      "2026-11-20",
    ],
  ] as const)("picks the sprint the board calls current: %s", async (_, cases, today) => {
    const property = {
      id: "spr",
      type: "iteration",
      options: cases,
    } as unknown as PropertyDTO;
    const expected = currentOption(property, today);
    expect(expected).not.toBeNull();
    const { code, writes } = await cli(["ship", "--sprint", "--rest", "next"], {
      sprints: [...cases],
      today,
    });
    expect(code).toBe(0);
    expect(writes[0].url).toBe(`/api/options/${expected}/ship`);
  });
});

describe("board.mjs help", () => {
  it("names the new flags", async () => {
    const { out } = await cli(["help"]);
    for (const flag of ["--description", "--file", "--parent", "--remove", "--sprint", "--prop"])
      expect(out).toContain(flag);
  });
});
