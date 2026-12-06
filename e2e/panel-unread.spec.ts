import { expect, test } from "@playwright/test";
import { addTask, card, createProject, register, unique } from "./helpers";

/*
 * A read of the open task that the server fails keeps the panel open
 * (USH-565). Only a task that is gone shuts it.
 */
test.describe("A failed read of the open task", () => {
  test("a first read that fails says so, and Try again reads it", async ({ page }, testInfo) => {
    await register(page);
    await createProject(page, unique("Unread"));
    await addTask(page, "Todo", "Hard to read");
    const key = await page.getByTestId("task-key").innerText();
    await page.getByRole("button", { name: "Close task" }).click();

    let failing = true;
    await page.route(/\/api\/tasks\/[0-9a-f-]+$/, (route) =>
      failing && route.request().method() === "GET"
        ? route.fulfill({ status: 500, json: { error: "Something broke." } })
        : route.fallback(),
    );
    await card(page, "Hard to read").click();

    const panel = page.getByTestId("task-panel");
    await expect(panel.getByTestId("panel-unread")).toContainText("This task could not be loaded.");
    await expect(page.getByTestId("task-title")).toHaveText("Hard to read");
    expect(new URL(page.url()).searchParams.get("task")).toBe(key);
    await page.screenshot({ path: testInfo.outputPath("seen-panel-unread.png") });

    failing = false;
    await panel.getByRole("button", { name: "Try again" }).click();
    await expect(panel.getByTestId("panel-unread")).toHaveCount(0);
    await expect(panel.getByTestId("comment-box")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("task")).toBe(key);
  });
});
