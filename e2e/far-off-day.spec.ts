import { expect, test } from "@playwright/test";
import { createProject, inDatabase, register, unique } from "./helpers";

type Page = import("@playwright/test").Page;

type Board = {
  today: string;
  properties: { id: string; name: string; type: string; options: { id: string; name: string }[] }[];
};

async function boardOf(page: Page, projectId: string): Promise<Board> {
  return (await page.request.get(`/api/projects/${projectId}/board`)).json();
}

/** A day so many days after another, as YYYY-MM-DD. */
function plus(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/* Twenty years of days, the most the axis may reach. */
const MOST_WEEKS = Math.floor((20 * 365.25 + 1) / 7);

/* The weeks the axis draws: one span each in the head's row of weeks. */
async function weeksOnAxis(page: Page): Promise<number> {
  return page
    .getByTestId("roadmap-axis")
    .evaluate((axis) => axis.querySelector(":scope > div")?.children.length ?? 0);
}

/* A new project may already carry a Due. */
async function dateProperty(page: Page, projectId: string, name: string): Promise<string> {
  const had = (await boardOf(page, projectId)).properties.find((p) => p.name === name);
  if (had?.type === "date") return had.id;
  const made = await page.request.post(`/api/projects/${projectId}/properties`, {
    data: { name, type: "date" },
  });
  expect(made.status()).toBe(201);
  return ((await made.json()) as { property: { id: string } }).property.id;
}

/*
 * A day of 9999 can no longer be typed, but one stored before the range was
 * refused, or brought in by an import, is still there. The board has to draw
 * it as fast as any other, cut at the edge of the axis, and write nothing.
 */
test("a day stored in the year 9999 draws a roadmap and a timeline of twenty years at most", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Far off"));

  const madeVersion = await page.request.post(`/api/projects/${projectId}/properties`, {
    data: { name: "Version", type: "select", options: ["Beta"] },
  });
  expect(madeVersion.status()).toBe(201);
  const due = await dateProperty(page, projectId, "Due");
  const start = await dateProperty(page, projectId, "Start");
  const { today, properties } = await boardOf(page, projectId);
  const beta = properties.find((p) => p.name === "Version")!.options[0].id;
  expect(
    (
      await page.request.patch(`/api/options/${beta}`, {
        data: { startAt: plus(today, -10), targetAt: plus(today, 20) },
      })
    ).status(),
  ).toBe(200);
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Far off", values: { [start]: plus(today, -2), [due]: plus(today, 5) } },
  });
  expect(made.status()).toBe(201);
  const taskId = ((await made.json()) as { task: { id: string } }).task.id;

  // Typed now, both are refused with the range.
  const target = await page.request.patch(`/api/options/${beta}`, {
    data: { targetAt: "0100-01-01" },
  });
  expect(target.status()).toBe(400);
  expect((await target.json()).error).toBe(
    "The target date must be a date between 1900-01-01 and 2200-12-31.",
  );
  const value = await page.request.put(`/api/tasks/${taskId}/values/${due}`, {
    data: { value: "9999-12-31" },
  });
  expect(value.status()).toBe(400);
  expect((await value.json()).error).toBe("Due needs a date between 1900-01-01 and 2200-12-31.");

  // Stored before the range, as an import still writes them.
  await inDatabase(async (db) => {
    await db.query(`update property_options set target_at = '9999-12-31' where id = $1`, [beta]);
    await db.query(
      `update task_values set value = '"9999-12-31"'::jsonb where task_id = $1 and property_id = $2`,
      [taskId, due],
    );
  });

  // The roadmap.
  await page.goto(`/p/${projectId}`);
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByLabel("Name of the new view").fill("Plan");
  await page
    .getByRole("group", { name: "What the new view shows" })
    .getByRole("button", { name: "Roadmap", exact: true })
    .click();
  await page.getByRole("button", { name: "Version", exact: true }).click();
  await page.getByRole("button", { name: "Create view" }).click();
  await expect(page.getByTestId("roadmap-view")).toBeVisible();
  await expect(page.getByTestId("roadmap-bar")).toHaveCount(1);
  await expect(page.getByTestId("roadmap-today")).toBeVisible();
  const roadmapWeeks = await weeksOnAxis(page);
  expect(roadmapWeeks).toBeGreaterThan(500);
  expect(roadmapWeeks).toBeLessThanOrEqual(MOST_WEEKS);
  await page.screenshot({ path: testInfo.outputPath("seen-far-off-roadmap.png") });

  // The timeline, drawn again from the server.
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByLabel("Name of the new view").fill("When");
  await page
    .getByRole("group", { name: "What the new view shows" })
    .getByRole("button", { name: "Timeline", exact: true })
    .click();
  await page.getByRole("button", { name: "Create view" }).click();
  await expect(page.getByTestId("timeline-view")).toBeVisible();
  await page.reload();
  const row = page.getByTestId("timeline-row").filter({ hasText: "Far off" });
  await expect(row.getByTestId("timeline-bar")).toBeVisible();
  const timelineWeeks = await weeksOnAxis(page);
  expect(timelineWeeks).toBeGreaterThan(500);
  expect(timelineWeeks).toBeLessThanOrEqual(MOST_WEEKS);
  await page.screenshot({ path: testInfo.outputPath("seen-far-off-timeline.png") });

  // The cut was drawn, never written.
  const stored = await inDatabase(async (db) => ({
    target: (
      await db.query(
        `select to_char(target_at, 'YYYY-MM-DD') as d from property_options where id = $1`,
        [beta],
      )
    ).rows[0].d,
    due: (
      await db.query(`select value from task_values where task_id = $1 and property_id = $2`, [
        taskId,
        due,
      ])
    ).rows[0].value,
  }));
  expect(stored).toEqual({ target: "9999-12-31", due: "9999-12-31" });
});
