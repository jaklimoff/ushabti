import { expect, test } from "@playwright/test";
import { addFilter, addTask, card, createProject, hydrated, register, unique } from "./helpers";

/*
 * The list, timeline and roadmap canvases are chunks of their own, so a
 * board's first load does not carry them. The server still draws them: the
 * raw HTML of a view of each kind, read with no browser at all, holds the
 * canvas.
 */
test("the server draws a list, a timeline and a roadmap view", async ({ page }) => {
  await register(page);
  const projectId = await createProject(page, unique("First load"));
  const sprint = await page.request.post(`/api/projects/${projectId}/properties`, {
    data: { name: "Sprint", type: "iteration", options: ["Now", "Next"] },
  });
  expect(sprint.status()).toBe(201);
  const sprintId = ((await sprint.json()) as { property: { id: string } }).property.id;
  const ends = await page.request.post(`/api/projects/${projectId}/properties`, {
    data: { name: "Ends", type: "date" },
  });
  expect(ends.status()).toBe(201);
  const endsId = ((await ends.json()) as { property: { id: string } }).property.id;
  const more = {
    list: {},
    timeline: { dates: { endBy: endsId } },
    roadmap: { groupById: sprintId },
  };

  for (const [kind, testId] of [
    ["list", "list-view"],
    ["timeline", "timeline-view"],
    ["roadmap", "roadmap-view"],
  ] as const) {
    const made = await page.request.post(`/api/projects/${projectId}/views`, {
      data: { name: kind, kind, ...more[kind] },
    });
    expect(made.status()).toBe(201);
    const viewId = ((await made.json()) as { view: { id: string } }).view.id;

    const html = await (await page.request.get(`/p/${projectId}?view=${viewId}`)).text();
    expect(html, kind).toContain(`data-testid="${testId}"`);
  }
});

/* A Layout drawer whose chunk was fetched on the hover opens with the press. */
test("the Layout drawer opens after a hover", async ({ page }, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Layout drawer"));
  await page.goto(`/p/${projectId}`);
  const button = page.getByTestId("card-button");
  await expect(button).toHaveText("Layout");
  await button.hover();
  await button.click();
  await expect(page.getByTestId("card-panel")).toBeVisible();
  await expect(
    page.getByTestId("card-panel").getByRole("heading", { name: "Layout", level: 2 }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("seen-card-drawer.png") });
});

/*
 * The task panel and the icons of options come in chunks of their own, so a
 * board's first load does not carry them. The server still draws both, so a
 * link to a task opens on its panel and a column head wears its icon in the
 * first paint, before either chunk is here.
 */

test.describe("A board's first load", () => {
  test("a link to a task arrives with its panel drawn, and the icons too", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("First load"));
    await addTask(page, "Todo", "Open me from a link");
    await card(page, "Open me from a link").click();
    await expect(page.getByTestId("task-panel")).toBeVisible();
    const link = page.url();
    expect(link).toContain(`/p/${projectId}?task=`);

    // What the server sends, before any script runs.
    const html = await (await page.request.get(link)).text();
    expect(html).toContain('data-testid="task-panel"');
    expect(html).toContain("Open me from a link");
    expect(html).toMatch(/<svg[^>]*data-icon="/);

    await page.goto("about:blank");
    await page.goto(link);
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await expect(page.getByTestId("task-title")).toHaveText("Open me from a link");
    await expect(page.locator("[data-icon-pending]")).toHaveCount(0);
    await expect(page.locator("svg[data-icon]").first()).toBeVisible();
    /* The panel opens with a fade from 0, which toBeVisible counts as seen. */
    await expect(page.getByTestId("task-panel")).toHaveCSS("opacity", "1");
    await page.screenshot({ path: testInfo.outputPath("seen-first-load.png") });
  });
});

/*
 * The search palette, the pick bar and the Filter and Sort panels come in
 * chunks of their own too (USH-657). Each still opens on the first press,
 * and the chips under the view strip are still drawn by the server.
 */
test.describe("What opens on a press", () => {
  test("/ right after the paint opens the palette with the focus in its box", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Palette"));
    await addTask(page, "Todo", "Find me fast");
    await page.goto("about:blank");
    await page.goto(`/p/${projectId}`);
    await expect(card(page, "Find me fast")).toBeVisible();
    await hydrated(page.getByTestId("search-button"));
    /* Every chunk asked for from now on is held, so the press lands before
       the palette's chunk is here, as on a slow connection. */
    await page.route("**/_next/static/chunks/*.js", async (route) => {
      await new Promise((done) => setTimeout(done, 1_500));
      await route.continue();
    });
    await page.keyboard.press("/");
    await expect(page.getByTestId("search-box")).toBeFocused();
    await page.keyboard.type("fast");
    await expect(page.getByTestId("search-palette")).toBeVisible();
    await expect(page.getByTestId("search-box")).toHaveValue("fast");
    await expect(page.getByTestId("search-hit").first()).toContainText("Find me fast");
    await page.screenshot({ path: testInfo.outputPath("seen-palette.png") });
  });

  test("the filter chips are in the HTML the server sends", async ({ page }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Chips"));
    await page.goto(`/p/${projectId}`);
    await addFilter(page, "Status", "Backlog");
    await expect(page.getByTestId("filter-chip")).toBeVisible();

    const html = await (await page.request.get(`/p/${projectId}`)).text();
    expect(html).toContain('data-testid="filter-row"');
    expect(html).toContain('data-testid="filter-chip"');

    await page.goto("about:blank");
    await page.goto(`/p/${projectId}`);
    await hydrated(page.getByTestId("filter-button"));
    await page.getByTestId("filter-button").click();
    await expect(page.getByTestId("filter-menu")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-filter-panel.png") });
  });

  test("picking a card shows the bar on the first press", async ({ page }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Pick"));
    await addTask(page, "Todo", "Pick me");
    await page.goto("about:blank");
    await page.goto(`/p/${projectId}`);
    await hydrated(card(page, "Pick me"));
    await card(page, "Pick me").getByTestId("card-pick").click();
    await expect(page.getByTestId("pick-bar")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-pick-bar.png") });
  });
});
