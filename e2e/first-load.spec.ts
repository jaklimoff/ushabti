import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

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

/* A Card drawer whose chunk was fetched on the hover opens with the press. */
test("the Card drawer opens after a hover", async ({ page }, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Card drawer"));
  await page.goto(`/p/${projectId}`);
  const button = page.getByTestId("card-button");
  await button.hover();
  await button.click();
  await expect(page.getByTestId("card-panel")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("seen-card-drawer.png") });
});
