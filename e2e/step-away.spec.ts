import { expect } from "@playwright/test";
import {
  addTask,
  card,
  createProject,
  gotoSettings,
  descriptionBox,
  expectBoxValue,
  fillBox,
  register,
  test,
  unique,
} from "./helpers";

/*
 * Back takes a box away with the focus still in it. A removed box raises no
 * blur and a step inside the app raises no `pagehide`, so the words were
 * lost. Now the step blurs the box first, and the box saves as it would.
 */

test.describe("Back keeps what a box was typing", () => {
  test("a description typed and left with Back is saved", async ({ page }, testInfo) => {
    await register(page, "Stepper");
    const projectId = await createProject(page, unique("Steps"));
    await addTask(page, "Todo", "Alpha");
    await addTask(page, "Todo", "Bravo");
    const bravo = await page.getByTestId("task-key").innerText();
    await page.getByRole("button", { name: "Close task" }).click();

    await card(page, "Alpha").click();
    await expect(page.getByTestId("task-title")).toHaveText("Alpha");
    await card(page, "Bravo").click();
    await expect(page.getByTestId("task-title")).toHaveText("Bravo");

    await fillBox(descriptionBox(page), "Typed, then Back.");
    const saved = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && /\/api\/tasks\/[0-9a-f-]+$/.test(r.url()),
    );
    await page.goBack();
    await expect(page.getByTestId("task-title")).toHaveText("Alpha");
    expect((await saved).status()).toBe(200);

    /* The panel's own read of the task has landed before the picture, so a
       panel that shut on its answer would show here. */
    const read = page.waitForResponse(
      (r) => r.request().method() === "GET" && /\/api\/tasks\/[0-9a-f-]+$/.test(r.url()),
    );
    await page.goto(`/p/${projectId}?task=${bravo}`);
    expect((await read).status()).toBe(200);
    await expect(page.getByTestId("task-title")).toHaveText("Bravo");
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await expect(descriptionBox(page)).toBeVisible();
    await expect(descriptionBox(page)).toContainText("Typed, then Back.");
    await expectBoxValue(descriptionBox(page), "Typed, then Back.");
    await page.screenshot({ path: testInfo.outputPath("seen-description-after-back.png") });
  });

  test("a property name in Settings left with Back is saved", async ({ page }, testInfo) => {
    await register(page, "Renamer");
    const projectId = await createProject(page, unique("Names"));
    await page.getByTestId("top-bar").getByRole("link", { name: "Settings", exact: true }).click();
    await page.waitForURL(`**/p/${projectId}/settings/properties**`);

    const name = page.getByRole("textbox", { name: "Name of the Status property" });
    await name.fill("Stage");
    const saved = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && /\/api\/properties\/[0-9a-f-]+$/.test(r.url()),
    );
    await page.goBack();
    await page.waitForURL((url) => url.pathname === `/p/${projectId}`);
    expect((await saved).status()).toBe(200);

    await gotoSettings(page, projectId, "properties");
    await expect(page.getByRole("textbox", { name: "Name of the Stage property" })).toHaveValue(
      "Stage",
    );
    await page.screenshot({ path: testInfo.outputPath("seen-property-after-back.png") });
  });
});
