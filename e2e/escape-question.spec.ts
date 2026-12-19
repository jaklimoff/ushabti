import { expect, test } from "@playwright/test";
import { addListView, addTask, card, createProject, fillBox, register, unique } from "./helpers";

/**
 * Escape answers the nearest thing. A question a row is asking is nearer than
 * the drawer around it, so the key cancels the question, keeps the drawer and
 * hands the focus back to the control that asked.
 */
test.describe("Escape on a question", () => {
  test("cancels a comment's delete question and keeps the task panel open", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Escape"));
    await page.goto(`/p/${projectId}`);
    await addTask(page, "Todo", "Asked and taken back");
    const panel = page.getByTestId("task-panel");
    await expect(panel).toBeVisible();
    await fillBox(page.getByTestId("comment-box"), "Keep me");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await expect(page.getByTestId("comment-markdown")).toHaveText("Keep me");

    const remove = panel.getByRole("button", { name: "Delete comment" });
    await page.getByTestId("comment").hover();
    await remove.focus();
    await page.keyboard.press("Enter");
    const question = panel.getByRole("alertdialog");
    await expect(question).toBeVisible();
    await expect(question.getByRole("button", { name: "Yes, delete" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("comment-markdown")).toHaveText("Keep me");
    await expect(remove).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("seen-escape-question.png") });

    // With no question in front of it, Escape closes the drawer as it did.
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  test("cancels a column's archive question and leaves the column as it was", async ({ page }) => {
    await register(page);
    const projectId = await createProject(page, unique("Escape"));
    await page.goto(`/p/${projectId}`);
    await addTask(page, "Todo", "Stays put");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("task-panel")).toHaveCount(0);

    const archive = page.getByRole("button", { name: "Archive everything in Todo" });
    await archive.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("column-confirm")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("column-confirm")).toHaveCount(0);
    await expect(archive).toBeFocused();
  });

  test("cancels the view menu's delete question and keeps the menu open", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Escape"));
    await page.goto(`/p/${projectId}`);
    await addListView(page, "Phases");

    await page.getByTestId("view-pill").filter({ hasText: "Phases" }).hover();
    await page.getByRole("button", { name: "More for Phases" }).click();
    const menu = page.locator("[data-view-menu]");
    await menu.getByRole("menuitem", { name: "Delete", exact: true }).click();
    const question = menu.getByRole("alertdialog");
    await expect(question.getByRole("button", { name: "Yes, delete" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(menu.getByRole("menuitem", { name: "Delete", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-escape-view-menu.png") });

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId("view-pill").filter({ hasText: "Phases" })).toBeVisible();
  });

  test("closes a dropdown in the pick bar and keeps the bar's menu open", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Escape"));
    await page.goto(`/p/${projectId}`);
    await addTask(page, "Todo", "Picked one");
    await page.getByRole("button", { name: "Close task" }).click();
    await card(page, "Picked one").getByTestId("card-pick").click();

    await page.getByTestId("pick-set").click();
    const search = page.getByTestId("pick-search");
    await search.fill("Status");
    await search.press("Enter");
    const menu = page.getByTestId("pick-menu");
    await menu.getByRole("button", { name: "No status" }).first().click();
    const choices = menu.getByRole("option", { name: "Done" });
    await expect(choices.first()).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(choices).toHaveCount(0);
    await expect(menu).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-escape-pick-dropdown.png") });

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.getByTestId("pick-count")).toHaveText("1 selected");
  });

  test("the board names its main area, its bar and its project", async ({ page }) => {
    await register(page);
    const name = unique("Landmarks");
    const projectId = await createProject(page, name);
    await page.goto(`/p/${projectId}`);
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("main").getByTestId("board-canvas")).toBeVisible();
    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(page.getByRole("banner")).toHaveAttribute("data-testid", "top-bar");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  });
});
