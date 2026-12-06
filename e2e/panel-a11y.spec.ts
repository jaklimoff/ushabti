import { expect, test } from "@playwright/test";
import { addTask, createProject, register, unique } from "./helpers";

/*
 * The view strip, read by a screen reader. The task panel's focus, roles and
 * names are `src/components/board/PanelA11y.test.tsx`.
 */
test.describe("The panel and the view strip work without a mouse", () => {
  test("the view strip names the view it is on", { tag: "@smoke" }, async ({ page }) => {
    await register(page);
    await createProject(page, unique("Pills"));

    const pills = page.getByTestId("view-pill");
    const active = pills.and(page.locator('[aria-current="true"]'));
    await expect(active).toHaveCount(1);
    const name = ((await active.textContent()) ?? "").trim();
    await expect(active).toHaveAttribute("title", name);
    // The strip has no keyboard drag, so it does not offer one.
    await expect(active).not.toHaveAttribute("aria-roledescription", /./);
    await expect(active).not.toHaveAttribute("aria-describedby", /./);

    // The chips that pick the columns of a new view say which one is chosen.
    await page.getByRole("button", { name: "New view" }).click();
    const columnsBy = page.getByRole("group", { name: "Columns by" });
    const chips = columnsBy.getByRole("button");
    await expect(chips.first()).toHaveAttribute("aria-pressed", "true");
    await chips.nth(1).click();
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true");
    await expect(chips.first()).toHaveAttribute("aria-pressed", "false");
  });

  test("the composer and the checklist say what each box is for, and Space opens an item", async ({
    page,
  }, testInfo) => {
    await register(page);
    await createProject(page, unique("Named"));

    // The composer is named, not only placeheld.
    await page.getByRole("button", { name: "Add a task to Todo" }).first().click();
    await expect(page.getByRole("textbox", { name: "New task title" })).toBeFocused();
    await page.keyboard.press("Escape");

    await addTask(page, "Todo", "Ship the checklist");
    await page.getByRole("button", { name: "Add item" }).click();
    const added = page.getByRole("textbox", { name: "New checklist item", exact: true });
    await expect(added).toBeFocused();
    await added.fill("Read by a screen reader");
    await added.press("Enter");
    await added.press("Escape");

    // The words of an item are a button that Space opens, as Enter does.
    const words = page.getByRole("button", { name: "Read by a screen reader", exact: true });
    await words.focus();
    await page.keyboard.press(" ");
    const edit = page.getByRole("textbox", { name: "Checklist item", exact: true });
    await expect(edit).toBeFocused();
    await expect(edit).toHaveValue("Read by a screen reader");
    await page.screenshot({ path: testInfo.outputPath("seen-checklist-edit.png") });
  });
});
