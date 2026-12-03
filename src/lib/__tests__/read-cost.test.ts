import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/* Every statement counted, and every write apart, so a test can say what a
   read costs and that it wrote nothing. */
const statements = vi.hoisted(() => ({ count: 0, writes: 0 }));
vi.mock("@/db", async () => {
  const real = await import("@/test/db");
  const counted = new Set(["select", "selectDistinct", "update", "insert", "delete", "execute"]);
  const db = new Proxy(real.db, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof key !== "string" || !counted.has(key) || typeof value !== "function") return value;
      return (...args: unknown[]) => {
        statements.count += 1;
        if (key === "update") statements.writes += 1;
        return value(...args);
      };
    },
  });
  return { ...real, db };
});
vi.mock("next/headers", () => import("@/test/headers"));
/* A board reads its runs through `loadOpenRuns` and nothing else does, so a
   call here is a board read. */
const boards = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/runs", async (original) => {
  const real = await original<typeof import("@/lib/runs")>();
  return {
    ...real,
    loadOpenRuns: (projectId: string) => {
      boards.count += 1;
      return real.loadOpenRuns(projectId);
    },
  };
});

const { agent, api, board, ok, person, project, task } = await import("@/test/route");
const { drawChart } = await import("@/lib/charts-load");
const { loadBoard } = await import("@/lib/queries");
const { holderOfToken } = await import("@/lib/agents");
const { personOfToken } = await import("@/lib/personal-tokens");
type ChartDTO = import("@/lib/charts").ChartDTO;

/*
 * What a chart preview, a check of a chart's sources and a token lookup cost.
 * None grows with the boards it reads, and a token used a moment ago is not
 * written again.
 */

type Who = Awaited<ReturnType<typeof person>>;
type Property = { id: string; name: string; options: { id: string; name: string }[] };

/** `n` projects with three tasks Done in each, and the sources that chart them. */
async function projects(who: Who, n: number) {
  const sources = [];
  for (let i = 0; i < n; i++) {
    const p = await project(who);
    const b = await board(who, p.id);
    const status = (b.properties as Property[]).find((x) => x.name === "Status")!;
    const done = status.options.find((o) => o.name === "Done")!;
    for (const title of ["One", "Two", "Three"]) {
      const t = await task(who, p.id, title);
      await ok(api(who).put(`/api/tasks/${t.id}/values/${status.id}`, { value: done.id }));
    }
    sources.push({ projectId: p.id, propertyId: status.id, optionId: done.id });
  }
  return sources;
}

async function cost<T>(run: () => Promise<T>) {
  statements.count = 0;
  statements.writes = 0;
  boards.count = 0;
  const answer = await run();
  return { answer, statements: statements.count, writes: statements.writes, boards: boards.count };
}

describe("A chart preview", () => {
  it("draws what the boards draw, reads no board, and adds only a count for each more project", async () => {
    const few = await person("Preview One");
    const many = await person("Preview Five");
    const one = await projects(few, 1);
    const five = await projects(many, 5);

    const preview = (who: Who, sources: typeof one) =>
      cost(() => ok<{ chart: ChartDTO }>(api(who).post("/api/charts/preview", { sources })));
    const a = await preview(few, one);
    const b = await preview(many, five);
    // The names, zones and selects cost the same however many projects; only
    // the count itself is one statement a source, as a saved chart's is.
    expect(b.statements - a.statements).toBe(five.length - one.length);
    expect(a.boards + b.boards).toBe(0);

    // The same chart a whole board draws.
    const loaded = new Map(
      await Promise.all(
        five.map(
          async (s) => [s.projectId, await loadBoard(s.projectId, "owner", many.id)] as const,
        ),
      ),
    );
    const drawn = await drawChart({ id: "", sources: five }, (id) => loaded.get(id));
    expect(b.answer.chart).toEqual(drawn);
    expect(b.answer.chart.days.at(-1)!.count).toBe(15);
  });

  it("checks the sources of a new chart in as many statements for five projects as for one", async () => {
    const few = await person("Check One");
    const many = await person("Check Five");
    const one = await projects(few, 1);
    const five = await projects(many, 5);
    const a = await cost(() => ok(api(few).post("/api/charts", { sources: one })));
    const b = await cost(() => ok(api(many).post("/api/charts", { sources: five })));
    expect(b.statements).toBe(a.statements);
    expect(a.boards + b.boards).toBe(0);
  });
});

describe("A token lookup", () => {
  it("writes the agent token's last use once, and not again inside a minute", async () => {
    const owner = await person("Token Owner");
    const p = await project(owner);
    const bot = await agent(owner, p.id);
    const first = await cost(() => holderOfToken(bot.secret));
    expect(first.answer?.tokenId).toBe(bot.tokenId);
    expect(first.writes).toBe(1);
    const again = await cost(() => holderOfToken(bot.secret));
    expect(again.answer?.tokenId).toBe(bot.tokenId);
    expect(again.writes).toBe(0);
    expect(again.statements).toBe(1);
  });

  it("writes the personal token's last use once, and not again inside a minute", async () => {
    const me = await person("Token Person");
    const { secret } = await ok<{ secret: string }>(
      api(me).post("/api/auth/tokens", { name: "Script" }),
    );
    const first = await cost(() => personOfToken(secret));
    expect(first.answer?.id).toBe(me.id);
    expect(first.writes).toBe(1);
    const again = await cost(() => personOfToken(secret));
    expect(again.answer?.id).toBe(me.id);
    expect(again.writes).toBe(0);
    expect(again.statements).toBe(1);
  });
});

describe("The indexes", () => {
  it("cover a task's history newest first, an agent's runs and a project's archived tasks", async () => {
    const { pool } = await import("@/db");
    const { rows } = (await pool.query(
      `select indexname, indexdef from pg_indexes
        where indexname in ('activity_task_idx', 'activity_task_time_idx',
          'agent_runs_agent_idx', 'tasks_project_archived_idx')`,
    )) as { rows: { indexname: string; indexdef: string }[] };
    const def = new Map(rows.map((r) => [r.indexname, r.indexdef]));
    expect(def.has("activity_task_idx")).toBe(false);
    expect(def.get("activity_task_time_idx")).toMatch(/\(task_id, created_at DESC, id DESC\)/);
    expect(def.get("agent_runs_agent_idx")).toMatch(/\(agent_id\)/);
    expect(def.get("tasks_project_archived_idx")).toMatch(
      /WHERE \(\(archived_at IS NOT NULL\) AND \(deleted_at IS NULL\)\)/,
    );
  });
});
