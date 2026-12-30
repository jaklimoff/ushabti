import { expect, type Page } from "@playwright/test";
import { addListView, createProject, listRow, register, test, unique } from "./helpers";

/*
 * A value changed in its own cell of a list is written, and is still there
 * after a reload. What the box does on each key and press is
 * `src/components/board/ListCell.test.tsx`; this is the whole round trip,
 * and the open box as a person sees it on a wide screen and on a phone.
 */

/** A project with one task, and a list of it. */
async function oneTaskList(page: Page): Promise<{ key: string }> {
  await register(page, "Backlog Tidier");
  const projectId = await createProject(page, unique("Tidy"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Pick my priority" },
  });
  expect(made.status()).toBe(201);
  const task = ((await made.json()) as { task: { key: string } }).task;
  await addListView(page, "Backlog");
  return task;
}

/**
 * The screen as a person sees it once the box and the cell's ground are
 * drawn. Both fade in, so a shot taken in the first frames shows neither.
 */
async function seen(page: Page, path: string) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    ),
  );
  await page.screenshot({ path, animations: "disabled" });
}

/** The open box lies whole inside the window. */
async function wholeIn(page: Page, width: number, height: number) {
  const at = (await page.getByTestId("cell-box").boundingBox())!;
  expect(at.x).toBeGreaterThanOrEqual(0);
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.x + at.width).toBeLessThanOrEqual(width);
  expect(at.y + at.height).toBeLessThanOrEqual(height);
}

test("a value picked in a list's cell is still there after a reload", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const task = await oneTaskList(page);

  const row = listRow(page, "Pick my priority");
  const cell = row.getByRole("button", { name: `Priority of ${task.key}, No priority` });
  await cell.click();
  const box = page.getByTestId("cell-box");
  await expect(box.getByRole("combobox")).toBeFocused();
  const written = page.waitForResponse(
    (res) => res.request().method() === "PUT" && /\/values\//.test(res.url()),
  );
  await box.getByRole("option", { name: /High/ }).click();
  expect((await written).ok()).toBe(true);
  await expect(box).toHaveCount(0);
  await expect(page.getByTestId("task-panel")).toHaveCount(0);
  await expect(row.getByRole("button", { name: `Priority of ${task.key}, High` })).toBeVisible();

  await page.reload();
  const again = listRow(page, "Pick my priority").getByRole("button", {
    name: `Priority of ${task.key}, High`,
  });
  await expect(again).toBeVisible();

  /* The box once more, open under its cell, as a person sees it. */
  await again.click();
  await expect(box.getByRole("combobox")).toBeFocused();
  await wholeIn(page, 1440, 900);
  await seen(page, testInfo.outputPath("seen-list-cell-1440.png"));
  await expect(box).toBeVisible();
});

test("on a phone the box of a cell at the right edge stays inside the window", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const task = await oneTaskList(page);

  /* The list scrolled to its end puts Due at the right edge. */
  const row = listRow(page, "Pick my priority");
  await expect(row).toBeVisible();
  await row.evaluate((el) => {
    const scroller = el.closest<HTMLElement>("[class*=listScroll]")!;
    scroller.scrollLeft = scroller.scrollWidth;
  });
  const due = row.getByRole("button", { name: `Due of ${task.key}, No due` });
  await expect(due).toBeInViewport();
  await due.click();
  const box = page.getByTestId("cell-box");
  await expect(box.getByLabel("Due")).toBeFocused();
  await wholeIn(page, 390, 780);
  await seen(page, testInfo.outputPath("seen-list-cell-390.png"));
  await expect(box).toBeVisible();
});
