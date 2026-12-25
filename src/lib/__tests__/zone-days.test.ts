import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { db } = await import("@/test/db");
const { activity } = await import("@/db/schema");
const { api, board, ok, person, project, task } = await import("@/test/route");
const { listProjects, listProjectsNow } = await import("@/lib/queries");
const { loadHome } = await import("@/lib/home-load");
const { dayBefore } = await import("@/lib/charts");
const { todayIn } = await import("@/lib/day");

/*
 * Home and the charts count the feed by the day in each project's zone, and
 * no zone name ever reaches the database: Postgres has its own list of names,
 * which is not the one Settings offers, and it reads an offset's sign the
 * other way round. PGlite may know a name the image does not, so these tests
 * look at what is sent, not only at whether it passed.
 */

type Who = Awaited<ReturnType<typeof person>>;
type Property = { id: string; name: string; options: { id: string; name: string }[] };
type PulseRow = { id: string; pulse: { days: number[] } };
type Chart = { days: { day: string; count: number }[] };

const ZONES = ["Europe/Kiev", "Asia/Calcutta", "+05:30", "+01:07"];

async function zoned(who: Who, timeZone: string) {
  const p = await project(who);
  await ok(api(who).patch(`/api/projects/${p.id}`, { timeZone }));
  const b = await board(who, p.id);
  expect(b.project.timeZone).toBe(timeZone);
  const status = (b.properties as Property[]).find((x) => x.name === "Status")!;
  const done = status.options.find((o) => o.name === "Done")!.id;
  const t = await task(who, p.id, "Something done");
  return { p, today: b.today as string, status: status.id, done, taskId: t.id };
}

/** One Home render, with every statement and its parameters caught. */
async function render(who: Who) {
  const client = (db as unknown as { $client: { query: (...a: unknown[]) => unknown } }).$client;
  const original = client.query.bind(client);
  const sent: string[] = [];
  const spy = vi.spyOn(client, "query").mockImplementation((...a: unknown[]) => {
    sent.push(a[0] as string, ...((a[1] as unknown[]) ?? []).map((v) => JSON.stringify(v)));
    return original(...a);
  });
  try {
    const projects = await listProjects(who.id);
    const [, home] = await Promise.all([listProjectsNow(who.id), loadHome(who.id, projects)]);
    return { home, sent };
  } finally {
    spy.mockRestore();
  }
}

describe("Home in a project's zone", () => {
  it("opens with projects in Europe/Kiev and Asia/Calcutta, and sends no zone name", async () => {
    const me = await person("Zone Traveller");
    const made = [];
    for (const zone of ZONES) {
      const z = await zoned(me, zone);
      await ok(api(me).put(`/api/tasks/${z.taskId}/values/${z.status}`, { value: z.done }));
      await ok(
        api(me).post("/api/charts", { projectId: z.p.id, propertyId: z.status, optionId: z.done }),
      );
      made.push(z);
    }

    const { home, sent } = await render(me);
    const rows = home.rows as unknown as PulseRow[];
    for (const z of made) {
      const row = rows.find((r) => r.id === z.p.id)!;
      expect(row.pulse.days.at(-1)).toBeGreaterThan(0);
    }
    const charts = home.charts.charts as unknown as Chart[];
    expect(charts).toHaveLength(ZONES.length);
    for (const chart of charts) expect(chart.days.at(-1)!.count).toBe(1);

    expect(sent.length).toBeGreaterThan(0);
    for (const said of sent) {
      expect(said).not.toMatch(/time zone|timezone/i);
      for (const zone of ZONES) expect(said).not.toContain(zone);
    }
  });

  it.each([
    // 01:30 the next morning at +05:30.
    { zone: "+05:30", at: "20:00" },
    // 00:02 the next morning at +01:07: the minute after that zone's midnight.
    { zone: "+01:07", at: "22:55" },
  ])(
    "puts a line at $at UTC on the next day for $zone, on Home and in a chart",
    async ({ zone, at }) => {
      const me = await person(`Offset Reader ${zone}`);
      const z = await zoned(me, zone);
      const two = dayBefore(z.today, 2);
      const moment = new Date(`${two}T${at}:00Z`);
      // The board's own day for that moment.
      expect(todayIn(zone, moment)).toBe(dayBefore(z.today, 1));
      await db.insert(activity).values({
        projectId: z.p.id,
        taskId: z.taskId,
        kind: "value",
        data: { propertyId: z.status, type: "select", value: "Done", optionId: z.done },
        createdAt: moment,
      });
      await ok(
        api(me).post("/api/charts", { projectId: z.p.id, propertyId: z.status, optionId: z.done }),
      );

      const { home } = await render(me);
      const row = (home.rows as unknown as PulseRow[]).find((r) => r.id === z.p.id)!;
      expect(row.pulse.days.at(-2)).toBe(1);
      expect(row.pulse.days.at(-3)).toBe(0);

      const [chart] = home.charts.charts as unknown as Chart[];
      expect(chart.days.find((d) => d.day === dayBefore(z.today, 1))!.count).toBe(1);
      expect(chart.days.find((d) => d.day === two)!.count).toBe(0);
    },
  );
});
