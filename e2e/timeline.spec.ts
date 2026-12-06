import { expect, test } from "@playwright/test";
import { formatDate } from "../src/lib/board";
import { createProject, hydrated, register, unique } from "./helpers";

type Page = import("@playwright/test").Page;

type Board = {
  today: string;
  tasks: { id: string; title: string; values: Record<string, unknown> }[];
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

async function task(
  page: Page,
  projectId: string,
  title: string,
  values: Record<string, string>,
): Promise<string> {
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title, values },
  });
  expect(made.status()).toBe(201);
  return ((await made.json()) as { task: { id: string } }).task.id;
}

/*
 * Due is made first, so a new timeline ends on it and starts on Start. Each
 * task is one case of a row: a bar with a checklist, a bar whose end passed,
 * a diamond with no start, a start after its end, and one with no end.
 */
async function plan(page: Page) {
  await register(page);
  const projectId = await createProject(page, unique("Timeline"));
  const due = await dateProperty(page, projectId, "Due");
  const start = await dateProperty(page, projectId, "Start");
  const { today, properties } = await boardOf(page, projectId);
  const status = properties.find((p) => p.name === "Status")!;
  const said = (name: string) => ({
    [status.id]: status.options.find((o) => o.name === name)!.id,
  });

  const bar = await task(page, projectId, "A bar with a list", {
    [start]: plus(today, -2),
    [due]: plus(today, 8),
    ...said("In Progress"),
  });
  for (const [text, done] of [
    ["One", true],
    ["Two", false],
    ["Three", false],
  ] as const) {
    const r = await page.request.post(`/api/tasks/${bar}/checklist`, { data: { text } });
    const { item } = (await r.json()) as { item: { id: string } };
    if (done) await page.request.patch(`/api/checklist/${item.id}`, { data: { done: true } });
  }
  await task(page, projectId, "Late work", {
    [start]: plus(today, -10),
    [due]: plus(today, -3),
    ...said("Todo"),
  });
  await task(page, projectId, "Finished early", {
    [start]: plus(today, -12),
    [due]: plus(today, -6),
    ...said("Done"),
  });
  await task(page, projectId, "One day only", { [due]: plus(today, 5) });
  await task(page, projectId, "Backwards dates", {
    [start]: plus(today, 20),
    [due]: plus(today, 14),
  });
  await task(page, projectId, "No end yet", { [start]: plus(today, 1) });
  return { projectId, today, due, start };
}

async function newView(page: Page, projectId: string) {
  await page.goto(`/p/${projectId}`);
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByLabel("Name of the new view").fill("When");
  const timeline = page
    .getByRole("group", { name: "What the new view shows" })
    .getByRole("button", { name: "Timeline", exact: true });
  await timeline.click();
  await expect(timeline).toHaveAttribute("aria-pressed", "true");
}

/* A chip eases to its colour, so a shot taken at once caught Board still lit.
   With the animations finished, the shot is what a person sees. */
async function shot(page: Page, path: string) {
  await page.mouse.move(0, 0);
  await page.screenshot({ path, animations: "disabled" });
}

/* Makes the timeline from the strip, checking the panel on the way. */
async function makeTimeline(page: Page, path?: string) {
  const made = await plan(page);
  await newView(page, made.projectId);

  /* Only the date properties are offered, the start may be nothing, and
     neither end offers the property the other holds. */
  const starts = page.getByRole("group", { name: "Starts on" });
  const ends = page.getByRole("group", { name: "Ends on" });
  await expect(starts.getByRole("button")).toHaveText(["Start", "Nothing"]);
  await expect(ends.getByRole("button")).toHaveText(["Due"]);
  await expect(ends.getByRole("button", { name: "Due" })).toHaveAttribute("aria-pressed", "true");
  await expect(starts.getByRole("button", { name: "Start" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("Columns by")).toHaveCount(0);
  if (path) await shot(page, path);
  await page.getByRole("button", { name: "Create view" }).click();

  const view = page.getByTestId("timeline-view");
  await expect(view).toBeVisible();
  const row = (title: string) => page.getByTestId("timeline-row").filter({ hasText: title });
  return { ...made, view, row };
}

test.describe("A timeline", () => {
  test("is made from the strip with two date properties, and draws every row case", async ({
    page,
  }, testInfo) => {
    const { today, row } = await makeTimeline(
      page,
      testInfo.outputPath("seen-timeline-new-view.png"),
    );

    // A bar from start to end, filled by its checklist.
    await expect(row("A bar with a list").getByTestId("timeline-bar")).toContainText("1/3");
    await expect(row("A bar with a list").getByTestId("timeline-end")).toHaveText(
      formatDate(plus(today, 8)),
    );
    // The key, and the value the stripe shows.
    await expect(row("A bar with a list").getByTestId("timeline-name")).toContainText(
      "· In Progress",
    );
    // A task that is over: a full bar, and "done" after its day.
    await expect(row("Finished early").getByTestId("timeline-bar")).toHaveAttribute(
      "data-over",
      "true",
    );
    await expect(row("Finished early").getByTestId("timeline-end")).toHaveText(
      `${formatDate(plus(today, -6))} · done`,
    );
    // An end that passed on an open task.
    await expect(row("Late work").getByTestId("timeline-end")).toHaveText(
      `${formatDate(plus(today, -3))} · 3 days over`,
    );
    await expect(row("Late work").getByText("3 days over")).toHaveClass(/timelineLate/);
    // No start: a diamond on the end day.
    await expect(row("One day only").getByTestId("timeline-point")).toBeVisible();
    await expect(row("One day only").getByTestId("timeline-bar")).toHaveCount(0);
    // A start after the end: no bar, and a chip that says so.
    await expect(row("Backwards dates").getByTestId("timeline-bar")).toHaveCount(0);
    await expect(row("Backwards dates").getByTestId("timeline-backwards")).toHaveText(
      `! Starts ${formatDate(plus(today, 20))}, after its end ${formatDate(plus(today, 14))}`,
    );
    await expect(page.getByTestId("roadmap-today")).toBeVisible();

    // No end: under Not scheduled.
    const heading = page.getByTestId("timeline-unscheduled");
    await expect(heading).toContainText("Not scheduled");
    await expect(heading).toContainText("1");
    await expect(heading).toContainText("No end date yet, so they have no place on the days.");
    await expect(row("No end yet")).toHaveAttribute("data-unscheduled", "");

    // The end state is the timeline at rest.
    await shot(page, testInfo.outputPath("seen-timeline.png"));

    // The name cell covers the bars that slide under it, so a hovered row's
    // cell is a solid colour and not a wash the bars show through.
    const cell = row("Late work").getByTestId("timeline-name");
    await cell.hover();
    await expect
      .poll(() => cell.evaluate((el) => getComputedStyle(el).backgroundColor))
      .toMatch(/^(rgb\(\d+, \d+, \d+\)|color\(srgb [\d.]+ [\d.]+ [\d.]+\))$/);
    await expect
      .poll(() => cell.evaluate((el) => getComputedStyle(el).backgroundColor))
      .not.toBe("rgb(11, 12, 14)");
  });

  test("folds Not scheduled, opens a task, and asks again when its end is deleted", async ({
    page,
  }) => {
    const { due, view, row } = await makeTimeline(page);

    const heading = page.getByTestId("timeline-unscheduled");
    await heading.click();
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await expect(row("No end yet")).toHaveCount(0);
    await heading.click();
    await expect(row("No end yet")).toBeVisible();

    // A bar opens the task, as a card does.
    await row("A bar with a list").getByTestId("timeline-bar").click();
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await expect(page.getByTestId("task-panel")).toContainText("A bar with a list");

    // A deleted end reads as none, and the timeline asks for another.
    await page.keyboard.press("Escape");
    expect((await page.request.delete(`/api/properties/${due}`)).ok()).toBe(true);
    await page.reload();
    await expect(view.getByText("Pick the date the bars end on.")).toBeVisible();
    // The reload draws the timeline on the server; a press before it hydrates is lost.
    const startEnds = view
      .getByRole("group", { name: "Ends on" })
      .getByRole("button", { name: "Start" });
    await hydrated(startEnds);
    await startEnds.click();
    await expect(page.getByTestId("timeline-unscheduled")).toBeVisible();
  });

  test("keeps its panel through a drag and another task, and gives the focus back to the row", async ({
    page,
  }, testInfo) => {
    const { row } = await makeTimeline(page);
    const panel = page.getByTestId("task-panel");
    const title = page.getByTestId("task-title");

    await row("Late work").getByTestId("timeline-name").click();
    await expect(title).toHaveText("Late work");

    // Holding a bar to drag it is not a press outside the panel.
    const bar = row("A bar with a list").getByTestId("timeline-bar");
    const box = (await bar.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await expect(panel).toBeVisible();
    await page.mouse.move(box.x + box.width / 2 + box.width / 5, y, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByTestId("timeline-ghost")).toHaveCount(0);
    await expect(panel).toBeVisible();
    await expect(title).toHaveText("Late work");

    // So is a grip.
    const grip = row("A bar with a list").getByTestId("timeline-grip-end");
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2 + 20, g.y + g.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect(panel).toBeVisible();
    await expect(title).toHaveText("Late work");

    // Another row swaps the task in the panel, and the close goes back to it.
    await row("One day only").getByTestId("timeline-point").click();
    await expect(title).toHaveText("One day only");
    await page.getByRole("button", { name: "Close task" }).click();
    await expect(panel).toHaveCount(0);
    await expect(row("One day only").getByTestId("timeline-name")).toBeFocused();

    await row("No end yet").getByTestId("timeline-name").click();
    await expect(title).toHaveText("No end yet");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(row("No end yet").getByTestId("timeline-name")).toBeFocused();
    await shot(page, testInfo.outputPath("seen-timeline-focus-back.png"));
  });

  test("reads one property at both ends as no start", async ({ page }) => {
    const { projectId, due, view } = await makeTimeline(page);
    type Views = { views: { id: string; name: string; dates: Record<string, unknown> }[] };
    const read = async () =>
      ((await (await page.request.get(`/api/projects/${projectId}/board`)).json()) as Views).views;
    const viewId = (await read()).find((v) => v.name === "When")!.id;
    const put = await page.request.patch(`/api/views/${viewId}`, {
      data: { dates: { startBy: due, endBy: due } },
    });
    expect(put.ok()).toBe(true);
    const views = await read();
    expect(views.find((v) => v.id === viewId)!.dates).toEqual({ startBy: null, endBy: due });
    await page.reload();
    await expect(view).toBeVisible();
    // Every bar now ends on its one day; none starts on it as well.
    await expect(page.getByTestId("timeline-grip-start")).toHaveCount(0);
  });

  test("opens its composer on n and on New task, with the caret in it", async ({
    page,
  }, testInfo) => {
    const { row } = await makeTimeline(page);
    const box = page.getByPlaceholder("What needs doing?");

    // `n` from the page, as on a board and a list: the caret is in the box.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("n");
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
    await page.keyboard.type("Typed at once");
    await page.keyboard.press("Enter");
    await expect(row("Typed at once")).toHaveCount(1);
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("task-panel")).toHaveCount(0);

    // The button takes the focus there too, and Escape puts the box away.
    await page.getByTestId("timeline-add").click();
    await expect(box).toBeFocused();
    await shot(page, testInfo.outputPath("seen-timeline-composer.png"));
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(page.getByTestId("timeline-add")).toBeVisible();
  });

  test("cannot be made without a date property", async ({ page }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Timeline"));
    for (const p of (await boardOf(page, projectId)).properties.filter((p) => p.type === "date"))
      expect((await page.request.delete(`/api/properties/${p.id}`)).ok()).toBe(true);
    await newView(page, projectId);
    await expect(page.getByText("Create a date property first.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create view" })).toBeDisabled();
    await shot(page, testInfo.outputPath("seen-timeline-no-dates.png"));
  });

  test("moves a bar's days by its body and by each end", async ({ page }, testInfo) => {
    const { projectId, today, due, start, row } = await makeTimeline(page);
    const valuesOf = async (title: string) =>
      (await boardOf(page, projectId)).tasks.find((t) => t.title === title)!.values;
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "PUT" && r.url().includes("/values/")) writes.push(r.url());
    });

    const bar = row("A bar with a list").getByTestId("timeline-bar");
    /* The bar runs eleven days, from two days ago to eight days on. */
    const box = (await bar.boundingBox())!;
    const day = box.width / 11;
    const y = box.y + box.height / 2;

    // The body, held three days on: the ghost, the lit days and the span.
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 3 * day, y, { steps: 8 });
    await expect(row("A bar with a list").getByTestId("timeline-ghost")).toBeVisible();
    await expect(page.getByTestId("days-lit")).toBeVisible();
    await expect(row("A bar with a list").getByTestId("timeline-end")).toHaveText(
      `${formatDate(plus(today, 1))} – ${formatDate(plus(today, 11))} · 11 days`,
    );
    /* Not `shot`: it moves the pointer away, which would end the drag. */
    await page.screenshot({
      path: testInfo.outputPath("seen-timeline-held.png"),
      animations: "disabled",
    });
    await page.mouse.up();
    await expect(page.getByTestId("timeline-ghost")).toHaveCount(0);
    await expect(page.getByTestId("task-panel")).toHaveCount(0);
    await expect
      .poll(() => valuesOf("A bar with a list"))
      .toMatchObject({
        [start]: plus(today, 1),
        [due]: plus(today, 11),
      });
    expect(writes).toHaveLength(2);

    // Dropped on the same days, it writes nothing.
    const moved = (await bar.boundingBox())!;
    await page.mouse.move(moved.x + moved.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(moved.x + moved.width / 2 + 2 * day, y, { steps: 5 });
    await page.mouse.move(moved.x + moved.width / 2, y, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId("timeline-ghost")).toHaveCount(0);
    expect(writes).toHaveLength(2);

    // The right end moves only the end, and stops one day short of the start.
    const grip = row("A bar with a list").getByTestId("timeline-grip-end");
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x - 30 * day, g.y + g.height / 2, { steps: 10 });
    await expect(row("A bar with a list").getByTestId("timeline-end")).toHaveText(
      `${formatDate(plus(today, 1))} – ${formatDate(plus(today, 2))} · 2 days`,
    );
    await page.mouse.up();
    await expect
      .poll(() => valuesOf("A bar with a list"))
      .toMatchObject({
        [start]: plus(today, 1),
        [due]: plus(today, 2),
      });
    expect(writes).toHaveLength(3);

    // The left end moves only the start.
    const left = (await row("A bar with a list").getByTestId("timeline-grip-start").boundingBox())!;
    const oneDay = (await bar.boundingBox())!.width / 2; // two days long now
    await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2);
    await page.mouse.down();
    await page.mouse.move(left.x + left.width / 2 - 3 * oneDay, left.y + left.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    await expect
      .poll(() => valuesOf("A bar with a list"))
      .toMatchObject({
        [start]: plus(today, -2),
        [due]: plus(today, 2),
      });
    expect(writes).toHaveLength(4);
  });

  test("moves a focused bar by the keys, and gives an empty row its days", async ({
    page,
  }, testInfo) => {
    const { projectId, today, due, start, row } = await makeTimeline(page);
    const valuesOf = async (title: string) =>
      (await boardOf(page, projectId)).tasks.find((t) => t.title === title)!.values;

    // Left and Right move the whole bar, Shift only its end; Enter writes.
    const bar = row("A bar with a list").getByTestId("timeline-bar");
    await bar.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await expect(row("A bar with a list").getByTestId("timeline-end")).toHaveText(
      `${formatDate(plus(today, 0))} – ${formatDate(plus(today, 11))} · 12 days · Enter to save, Esc to undo`,
    );
    // The label reads the days the bar stands on, and a polite region says them.
    await expect(bar).toHaveAttribute(
      "aria-label",
      new RegExp(`: ${formatDate(plus(today, 0))} to ${formatDate(plus(today, 11))}$`),
    );
    await expect(page.getByTestId("timeline-said")).toHaveAttribute("role", "status");
    await expect(page.getByTestId("timeline-said")).toHaveText(
      new RegExp(`: ${formatDate(plus(today, 0))} – ${formatDate(plus(today, 11))} · 12 days$`),
    );
    await page.keyboard.press("Enter");
    await expect
      .poll(() => valuesOf("A bar with a list"))
      .toMatchObject({
        [start]: plus(today, 0),
        [due]: plus(today, 11),
      });
    await expect(page.getByTestId("task-panel")).toHaveCount(0);

    // Escape puts it back and writes nothing.
    await bar.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("timeline-ghost")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("timeline-ghost")).toHaveCount(0);
    await expect(row("A bar with a list").getByTestId("timeline-end")).toHaveText(
      formatDate(plus(today, 11)),
    );

    // A diamond moves whole, by its end.
    await row("One day only").getByTestId("timeline-point").focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Enter");
    await expect.poll(() => valuesOf("One day only")).toEqual({ [due]: plus(today, 4) });

    // A start after its end has no bar to move.
    await expect(row("Backwards dates").getByTestId("timeline-bar")).toHaveCount(0);

    // Not scheduled: the pointer says what a drag does, and a drag gives both days.
    const empty = row("No end yet").getByTestId("timeline-empty");
    const ref = (await row("Late work").getByTestId("timeline-bar").boundingBox())!;
    const day = ref.width / 8; // ten days ago to three days ago
    const xOf = (d: number) => ref.x + (d + 10 + 0.5) * day;
    const e = (await empty.boundingBox())!;
    const y = e.y + e.height / 2;
    await page.mouse.move(xOf(3), y);
    await expect(row("No end yet").getByTestId("timeline-hint")).toHaveText(
      "Drag across the days to give it a start and an end",
    );
    /* Not `shot`: it moves the pointer away, which would end the drag. */
    await page.screenshot({
      path: testInfo.outputPath("seen-timeline-hint.png"),
      animations: "disabled",
    });
    await page.mouse.down();
    await page.mouse.move(xOf(6), y, { steps: 8 });
    await expect(row("No end yet").getByTestId("timeline-hint")).toHaveText(
      `${formatDate(plus(today, 3))} – ${formatDate(plus(today, 6))} · 4 days`,
    );
    await page.mouse.up();
    await expect(row("No end yet")).not.toHaveAttribute("data-unscheduled", "");
    await expect(row("No end yet").getByTestId("timeline-bar")).toBeVisible();
    await expect(page.getByTestId("timeline-unscheduled")).toHaveCount(0);
    await expect
      .poll(() => valuesOf("No end yet"))
      .toMatchObject({
        [start]: plus(today, 3),
        [due]: plus(today, 6),
      });
  });
});
