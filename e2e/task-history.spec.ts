import { expect, test } from "@playwright/test";
import { addTask, card, createProject, register, unique } from "./helpers";

type Page = import("@playwright/test").Page;

/** What the address says about the open task, and the view. */
function address(page: Page) {
  const url = new URL(page.url());
  return { task: url.searchParams.get("task"), view: url.searchParams.get("view") };
}

const panel = (page: Page) => page.getByTestId("task-panel");
const title = (page: Page) => page.getByTestId("task-title");

/**
 * A board with two tasks and a second view, loaded fresh so the trail starts
 * at the board: making the tasks opened them, and that is not what is tested.
 */
async function twoTasks(page: Page) {
  await register(page);
  await createProject(page, unique("History"));
  await addTask(page, "Todo", "Alpha");
  const alpha = await page.getByTestId("task-key").innerText();
  await addTask(page, "Todo", "Bravo");
  const bravo = await page.getByTestId("task-key").innerText();
  await page.getByRole("button", { name: "Close task" }).click();

  await page.getByRole("button", { name: "New view" }).click();
  await page.getByPlaceholder("View name").fill("By owner");
  await page.getByRole("button", { name: "Assignee" }).click();
  await page.getByRole("button", { name: "Create view" }).click();
  await expect(page.getByTestId("view-pill").filter({ hasText: "By owner" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  const view = address(page).view;
  expect(view).not.toBeNull();

  const board = page.url();
  await page.goto("about:blank");
  await page.goto(board);
  await expect(card(page, "Alpha")).toBeVisible();
  expect(address(page)).toEqual({ task: null, view });
  return { alpha, bravo, view };
}

test.describe("Back and Forward on a board", () => {
  test("walk the tasks a person opened, and the close", async ({ page }, testInfo) => {
    const { alpha, bravo, view } = await twoTasks(page);
    const before = await page.evaluate(() => history.length);

    await card(page, "Alpha").click();
    await expect(title(page)).toHaveValue("Alpha");
    expect(address(page)).toEqual({ task: alpha, view });

    // The task that is already open takes no step.
    await card(page, "Alpha").click();
    await card(page, "Bravo").click();
    await expect(title(page)).toHaveValue("Bravo");
    expect(address(page)).toEqual({ task: bravo, view });

    await page.getByRole("button", { name: "Close task" }).click();
    await expect(panel(page)).toBeHidden();
    expect(address(page)).toEqual({ task: null, view });
    expect(await page.evaluate(() => history.length)).toBe(before + 3);

    await page.goBack();
    await expect(title(page)).toHaveValue("Bravo");
    expect(address(page)).toEqual({ task: bravo, view });

    await page.goBack();
    await expect(title(page)).toHaveValue("Alpha");
    expect(address(page)).toEqual({ task: alpha, view });

    await page.goBack();
    await expect(panel(page)).toBeHidden();
    expect(address(page)).toEqual({ task: null, view });
    await expect(page.getByTestId("view-pill").filter({ hasText: "By owner" })).toHaveAttribute(
      "aria-current",
      "true",
    );

    await page.goForward();
    await expect(title(page)).toHaveValue("Alpha");
    expect(address(page)).toEqual({ task: alpha, view });
    await page.goForward();
    await expect(title(page)).toHaveValue("Bravo");
    await page.goForward();
    await expect(panel(page)).toBeHidden();
    expect(address(page)).toEqual({ task: null, view });

    // Walking took no step of its own.
    expect(await page.evaluate(() => history.length)).toBe(before + 3);
    await page.screenshot({ path: testInfo.outputPath("seen-task-history.png") });

    // One more Back than the trail has leaves the board, as it always did.
    await page.goBack();
    await expect(title(page)).toHaveValue("Bravo");
    await page.goBack();
    await expect(title(page)).toHaveValue("Alpha");
    await page.goBack();
    await expect(panel(page)).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL("about:blank");
  });

  test("Back does not reopen a task that was deleted", async ({ page }) => {
    const { alpha, view } = await twoTasks(page);
    const bravoId = await card(page, "Bravo").getAttribute("data-task-id");

    await card(page, "Alpha").click();
    await card(page, "Bravo").click();
    await expect(title(page)).toHaveValue("Bravo");
    await page.getByRole("button", { name: "Close task" }).click();
    await expect(panel(page)).toBeHidden();

    // Somebody deletes Bravo, and the entry behind still names it.
    const gone = await page.request.delete(`/api/tasks/${bravoId}`);
    expect(gone.ok()).toBe(true);
    await expect(card(page, "Bravo")).toHaveCount(0);

    // Back opens nothing, and the address forgets the task in place.
    await page.goBack();
    await expect(card(page, "Alpha")).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await expect.poll(() => address(page)).toEqual({ task: null, view });

    await page.goBack();
    await expect(title(page)).toHaveValue("Alpha");
    expect(address(page)).toEqual({ task: alpha, view });
  });

  test("the open task that somebody deletes leaves the address", async ({ page }) => {
    const { view } = await twoTasks(page);
    const bravoId = await card(page, "Bravo").getAttribute("data-task-id");
    await card(page, "Alpha").click();
    await card(page, "Bravo").click();
    await expect(title(page)).toHaveValue("Bravo");

    const gone = await page.request.delete(`/api/tasks/${bravoId}`);
    expect(gone.ok()).toBe(true);
    await expect(panel(page)).toBeHidden();
    await expect.poll(() => address(page)).toEqual({ task: null, view });

    // Forward from Alpha lands where Bravo was, written over, so it opens nothing.
    await page.goBack();
    await expect(title(page)).toHaveValue("Alpha");
    await page.goForward();
    await expect(panel(page)).toBeHidden();
    expect(address(page)).toEqual({ task: null, view });
  });

  test("Back from another board gives this one back as it was", async ({ page }) => {
    await register(page);
    const other = await createProject(page, unique("Harbour"));
    const here = await createProject(page, unique("Lantern"));
    await addTask(page, "Todo", "Kestrel");
    const key = await page.getByTestId("task-key").innerText();
    await page.getByRole("button", { name: "Close task" }).click();
    await page.getByRole("button", { name: "New view" }).click();
    await page.getByPlaceholder("View name").fill("By owner");
    await page.getByRole("button", { name: "Assignee" }).click();
    await page.getByRole("button", { name: "Create view" }).click();
    await expect(page.getByTestId("view-pill").filter({ hasText: "By owner" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await card(page, "Kestrel").click();
    await expect(title(page)).toHaveValue("Kestrel");
    const view = address(page).view;
    expect(view).not.toBeNull();
    expect(address(page)).toEqual({ task: key, view });

    // The sidebar is a client step to the other board, which still listens
    // while the step back starts.
    await page
      .getByTestId("sidebar-project")
      .and(page.locator(`[href="/p/${other}"]`))
      .click();
    await page.waitForURL(new RegExp(`/p/${other}`));
    await expect(card(page, "Kestrel")).toHaveCount(0);

    await page.goBack();
    await page.waitForURL(new RegExp(`/p/${here}`));
    // The press on the sidebar was outside the drawer, so it closed the panel
    // first: a step of its own. The view is still this board's.
    await expect(card(page, "Kestrel")).toBeVisible();
    await expect(panel(page)).toBeHidden();
    expect(address(page)).toEqual({ task: null, view });

    await page.goBack();
    await expect(title(page)).toHaveValue("Kestrel");
    expect(address(page)).toEqual({ task: key, view });
  });
});
