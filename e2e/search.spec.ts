import { expect, test } from "@playwright/test";
import { addTask, createProject, register, unique } from "./helpers";

type Page = import("@playwright/test").Page;

function box(page: Page) {
  return page.getByTestId("search-box");
}

/** The rows the palette is offering, top to bottom. */
function hits(page: Page) {
  return page.getByTestId("search-hit");
}

async function find(page: Page, words: string) {
  if (!(await box(page).isVisible())) await page.getByTestId("search-button").click();
  await expect(box(page)).toBeFocused();
  await box(page).fill(words);
  await expect(page.getByTestId("search-hits")).toBeVisible();
}

/*
 * The two walks with `@smoke` on them. The words, the arrows, the description,
 * a hidden hit and the keys are `src/components/board/Search.test.tsx`.
 */
test.describe("Finding a task", () => {
  test("finds a task by words in its title and opens it", { tag: "@smoke" }, async ({ page }) => {
    await register(page);
    await createProject(page, unique("Finding"));

    await addTask(page, "Todo", "Rate limit the sign-in route");
    await page.getByRole("button", { name: "Close task" }).click();
    await addTask(page, "Backlog", "Ship the release image");
    await page.getByRole("button", { name: "Close task" }).click();

    await find(page, "release");
    await expect(hits(page)).toHaveCount(1);
    await expect(hits(page).first()).toContainText("Ship the release image");

    await box(page).press("Enter");
    await expect(page.getByTestId("task-panel")).toBeVisible();
    await expect(page.getByTestId("task-title")).toHaveText("Ship the release image");
    // The palette goes when a task is opened; the words stay, so the next
    // hit is one press away.
    await expect(box(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    await expect(box(page)).toBeFocused();
    await expect(box(page)).toHaveValue("release");
    await expect(hits(page)).toHaveCount(1);
  });

  test("finds a task by its key, and by the number alone", { tag: "@smoke" }, async ({ page }) => {
    await register(page);
    await createProject(page, unique("Keys"));

    await addTask(page, "Todo", "The one we want");
    const key = await page.getByTestId("task-key").innerText();
    await page.getByRole("button", { name: "Close task" }).click();

    await find(page, key.toLowerCase());
    await expect(hits(page)).toHaveCount(1);
    await expect(hits(page).first()).toContainText("The one we want");

    await find(page, key.split("-")[1]);
    await expect(hits(page).first()).toContainText("The one we want");
  });
});

/*
 * The board read carries an archived task without its description, and the
 * server looks through those words instead. Only a real database runs the
 * query, so this one stays end to end.
 */
/*
 * The palette as somebody meets it: the slash, the marks on a hit, Enter,
 * Escape over an open task, the words kept, and a narrow screen.
 */
test("search opens as a palette in the middle of the board", async ({ page }, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Palette"));
  for (const [title, description] of [
    ["Rate limit the sign-in route", ""],
    ["Ship the release image", "Tag it after the sign-in tests pass."],
    ["Write the release notes", ""],
  ]) {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, description, values: {} },
    });
    expect(made.ok()).toBeTruthy();
  }
  await page.reload();

  await page.getByTestId("task-count").click();
  await page.keyboard.press("/");
  const dialog = page.getByRole("dialog", { name: "Search or jump to" });
  await expect(dialog).toBeVisible();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue("");

  await page.keyboard.type("sign-in");
  await expect(hits(page)).toHaveCount(2);
  await expect(dialog).toContainText("Tasks");
  await expect(page.getByTestId("search-found")).toHaveText("2");
  const marks = hits(page).locator("mark");
  await expect(marks).toHaveText(["sign-in", "sign-in"]);
  await expect(hits(page).nth(1)).toContainText("Tag it after the sign-in tests pass.");
  await expect(dialog).toContainText("move");
  await page.screenshot({ path: testInfo.outputPath("seen-palette.png") });

  // The palette is as wide as it was drawn, with the pane beside the hits,
  // and sits 80 px down. Polled, because it opens with a short grow.
  const edge = async () => (await dialog.boundingBox())!;
  await expect.poll(async () => Math.round((await edge()).width)).toBe(940);
  await expect.poll(async () => Math.round((await edge()).y)).toBe(80);

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("task-title")).toHaveText("Ship the release image");
  await expect(dialog).toHaveCount(0);

  // Over an open task, Escape closes the palette and nothing else.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(box(page)).toBeFocused();
  // The last words are there, chosen, so typing replaces them.
  await expect(box(page)).toHaveValue("sign-in");
  expect(
    await box(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]),
  ).toEqual([0, 7]);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("task-panel")).toBeVisible();
  await expect(page.getByTestId("task-title")).toHaveText("Ship the release image");
  await page.getByRole("button", { name: "Close task" }).click();

  // Under 900 px it takes the width of the screen, and `/` drops a pick first.
  await page.setViewportSize({ width: 600, height: 820 });
  const card = page.getByTestId("card").filter({ hasText: "Write the release notes" });
  await card.hover();
  await card.getByTestId("card-pick").click();
  await expect(page.getByTestId("pick-bar")).toBeVisible();
  await page.getByTestId("task-count").click();
  await page.keyboard.press("/");
  await expect(page.getByTestId("pick-bar")).toHaveCount(0);
  await expect(box(page)).toBeFocused();
  await expect
    .poll(async () => Math.round((await dialog.boundingBox())!.width))
    .toBe(await page.evaluate(() => document.documentElement.clientWidth - 24));
  await page.screenshot({ path: testInfo.outputPath("seen-palette-narrow.png") });
});

test("finds an archived task by a word in its description", async ({ page }, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Shelf"));

  const make = async (title: string, description: string) => {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, description, values: {} },
    });
    expect(made.ok()).toBeTruthy();
    return (await made.json()).task as { id: string };
  };
  await make("Open work on the queue", "");
  const old = await make("Long gone", "First line.\nThe queue survives a reload.");
  await make("Also gone", "Nothing to see.");
  expect((await page.request.post(`/api/tasks/${old.id}/archive`)).ok()).toBeTruthy();

  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const shelved = board.archived.find((t: { id: string }) => t.id === old.id);
  expect(shelved.title).toBe("Long gone");
  expect(shelved).not.toHaveProperty("description");

  await page.reload();
  await find(page, "queue survives");
  await expect(hits(page)).toHaveCount(1);
  await expect(hits(page).first()).toContainText("Long gone");
  await expect(hits(page).first()).toContainText("archived");
  await expect(hits(page).first()).toContainText("The queue survives a reload.");

  // The open task the title answers comes first; the archived one joins below.
  await find(page, "queue");
  await expect(hits(page)).toHaveCount(2);
  await expect(hits(page).nth(0)).toContainText("Open work on the queue");
  await expect(hits(page).nth(1)).toContainText("Long gone");
  await page.screenshot({ path: testInfo.outputPath("seen-archived-search.png") });

  await hits(page).nth(1).click();
  await expect(page.getByTestId("task-title")).toHaveText("Long gone");
});
