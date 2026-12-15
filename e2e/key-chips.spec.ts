import { expect, test } from "@playwright/test";
import { createProject, fillBox, register, unique } from "./helpers";

/**
 * A key of a task on the board reads as a chip with its title, in the
 * description's box away from the caret and in a comment. Each state is
 * `KeyChips.test.tsx`; this sees them on the production build.
 */

type Board = {
  properties: { id: string; name: string; options: { id: string; name: string }[] }[];
};

const LONG = `The empty screen of Home says what to do first${" and a lot more".repeat(10)}`;

test("a key reads as a chip with the task's title, and plain on the caret's line", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Keys"));
  const board: Board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const option = (property: string, name: string) => {
    const p = board.properties.find((x) => x.name === property)!;
    return [p.id, p.options.find((o) => o.name === name)!.id] as const;
  };
  const task = async (title: string, values: Array<readonly [string, string]> = []) => {
    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values: Object.fromEntries(values) },
    });
    expect(res.ok()).toBeTruthy();
    return ((await res.json()) as { task: { id: string; key: string } }).task;
  };
  const todo = option("Status", "Todo");
  const host = await task("Onboarding in one sitting", [todo]);
  const open = await task("New folder is not obvious", [todo, option("Priority", "High")]);
  const over = await task("Sign-up asks for the name last", [
    option("Status", "Done"),
    option("Priority", "Low"),
  ]);
  const gone = await task("Onboarding with five questions", [todo]);
  const long = await task(LONG, [todo, option("Priority", "Medium")]);
  expect((await page.request.post(`/api/tasks/${gone.id}/archive`)).ok()).toBeTruthy();

  await page.goto(`/p/${projectId}?task=${host.key}`);
  await expect(page.getByTestId("task-title")).toHaveText("Onboarding in one sitting");
  const editor = page.getByTestId("live-editor");
  await fillBox(
    editor,
    [
      `- Related: ${open.key}`,
      `- Comes after ${over.key}, which is over.`,
      `- Replaces ${gone.key}`,
      `- Split from ${long.key}`,
      `- See ${open.key.split("-")[0]}-9999 for the old plan, and run \`board.mjs task ${open.key}\``,
      "- Plain words",
      "",
    ].join("\n"),
  );
  await editor.blur();

  const chip = (key: string) => editor.locator(`[data-key-chip][data-task-key="${key}"]`);
  await expect(chip(open.key)).toHaveAttribute("data-key-chip", "open");
  await expect(chip(open.key).locator("[data-key-title]")).toHaveText("New folder is not obvious");
  await expect(chip(open.key).locator("[data-key-square]")).toHaveCSS(
    "background-color",
    "rgb(209, 145, 58)",
  );
  await expect(chip(over.key)).toHaveAttribute("data-key-chip", "over");
  await expect(chip(over.key).locator("[data-key-title]")).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  await expect(chip(gone.key)).toHaveAttribute("data-key-chip", "archived");
  await expect(chip(gone.key).locator("[data-key-archived]")).toHaveText("archived");
  await expect(chip(long.key)).toHaveAttribute("title", `${long.key} ${LONG}`);
  const cut = await chip(long.key)
    .locator("[data-key-title]")
    .evaluate((el) => [el.getBoundingClientRect().width, el.scrollWidth > el.clientWidth]);
  expect(cut[0]).toBeLessThanOrEqual(300);
  expect(cut[1]).toBe(true);
  // An unknown key and a key in code stay words.
  await expect(editor.locator("[data-key-chip]")).toHaveCount(4);

  // A chip keeps the line's height: a line of one with a chip is a line of plain words.
  const heights = await editor
    .locator(".cm-line")
    .evaluateAll((lines) => lines.map((l) => l.getBoundingClientRect().height));
  expect(heights[0]).toBe(heights[5]);
  await page.screenshot({ path: testInfo.outputPath("seen-key-chips.png") });

  // Hover rings it in the accent and brings the bubble.
  await chip(over.key).hover();
  await expect(chip(over.key)).toHaveCSS("box-shadow", /rgba\(63, 176, 200, 0\.55\)/);
  const bubble = page.getByTestId("link-bubble");
  await expect(bubble).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("seen-key-chips-bubble.png") });

  // Edit puts the caret after the key: the line shows it plain, to be typed into.
  await bubble.getByRole("button", { name: "Edit" }).click();
  const line = editor.locator(".cm-line").nth(1);
  await expect(line.locator("[data-key-chip]")).toHaveCount(0);
  await expect(line.locator(".cm-lp-link")).toHaveText(over.key);
  await expect(chip(open.key)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("seen-key-chips-caret.png") });
  await page.keyboard.press("Backspace");
  await page.keyboard.type(over.key.slice(-1));
  await page.keyboard.press("ControlOrMeta+End");
  await expect(chip(over.key)).toBeVisible();

  // A comment draws the same chip, and a press on it opens the task.
  await fillBox(page.getByTestId("comment-box"), `Waits on ${open.key}, after ${over.key}.`);
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  const comment = page.getByTestId("comment-markdown");
  await expect(comment.locator(`a[data-key-chip][data-task-key="${open.key}"]`)).toContainText(
    "New folder is not obvious",
  );
  await expect(comment.locator(`a[data-task-key="${over.key}"]`)).toHaveAttribute(
    "data-key-chip",
    "over",
  );
  await comment.screenshot({ path: testInfo.outputPath("seen-key-chips-comment.png") });
  await comment.locator(`a[data-task-key="${open.key}"]`).click();
  await expect(page.getByTestId("task-title")).toHaveText("New folder is not obvious");
});
