import { expect } from "@playwright/test";
import { column, createProject, register, test, unique } from "./helpers";

/*
 * The only boundary used to sit outside the signed-in frame, so a page that
 * broke took the sidebar and its stream down with it, and Try again drew the
 * same failed answer again. Here the board's own read answers with a board
 * that is not one, so the board breaks on the client.
 */
test("a crash inside a signed-in page keeps the sidebar, and Try again loads it again", async ({
  page,
}, testInfo) => {
  await register(page);
  /* The sidebar is drawn once there is somewhere else to go. */
  await createProject(page, unique("Elsewhere"));
  const projectId = await createProject(page, unique("Crash"));

  const read = `**/api/projects/${projectId}/board*`;
  await page.route(read, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/json", body: '{"tasks":[]}' })
      : route.continue(),
  );
  /* The boundary tells the server, so its log has the crash too. */
  const reported = page.waitForResponse(
    (res) => res.url().endsWith("/api/client-errors") && res.request().method() === "POST",
  );
  await page.reload();
  const report = await reported;
  expect(report.status()).toBe(204);
  expect(report.request().postDataJSON()).toMatchObject({ path: `/p/${projectId}` });

  const broke = page.getByText("Something broke");
  await expect(broke).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
  /* Wider, the sidebar is the way off, so no second bar is drawn. */
  await expect(page.getByTestId("crash-bar")).toBeHidden();
  const sidebar = await page.getByRole("navigation", { name: "Projects" }).boundingBox();
  const words = await broke.boundingBox();
  expect(words!.x).toBeGreaterThanOrEqual(sidebar!.x + sidebar!.width);
  await page.screenshot({ path: testInfo.outputPath("seen-page-crash.png") });

  await page.unroute(read);
  /* A reload would drop this mark: Try again reads the page, not the tab. */
  await page.evaluate(() => ((window as { stayed?: boolean }).stayed = true));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(column(page, "Later")).toBeVisible();
  await expect(broke).toHaveCount(0);
  expect(await page.evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
});

/* A phone draws no sidebar, so the boundary gives back the bar that opens it. */
test("a crash on a phone keeps the bar, and the bar opens the sidebar", async ({
  page,
}, testInfo) => {
  await register(page);
  const other = await createProject(page, unique("Elsewhere"));
  const name = unique("Crash");
  const projectId = await createProject(page, name);
  await page.setViewportSize({ width: 390, height: 780 });

  await page.route(`**/api/projects/${projectId}/board*`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/json", body: '{"tasks":[]}' })
      : route.continue(),
  );
  await page.reload();
  await expect(page.getByText("Something broke")).toBeVisible();
  const bar = page.getByTestId("crash-bar");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText(name);
  await page.screenshot({ path: testInfo.outputPath("seen-page-crash-phone.png") });

  await bar.getByRole("button", { name: "Projects" }).click();
  const sheet = page.getByTestId("sidebar-sheet");
  await expect(sheet).toBeVisible();
  await sheet.locator(`[href="/p/${other}"]`).click();
  await page.waitForURL(`**/p/${other}`);
});

/* A throw no boundary catches is reported from instrumentation-client.ts. */
test.describe("A throw nothing catches", () => {
  test.use({ pageErrorsAllowed: "the test throws from a timer on purpose" });

  test("is reported to the server", async ({ page }) => {
    await register(page);
    await createProject(page, unique("Thrower"));
    const reported = page.waitForResponse(
      (res) => res.url().endsWith("/api/client-errors") && res.request().method() === "POST",
    );
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error("thrown from a timer");
      });
    });
    const report = await reported;
    expect(report.status()).toBe(204);
    expect(report.request().postDataJSON()).toMatchObject({ message: "thrown from a timer" });
  });
});
