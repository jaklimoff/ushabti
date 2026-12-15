import { expect, test, type Page } from "@playwright/test";
import { addTask, createProject, fillBox, register, unique } from "./helpers";

/**
 * A link drawn in the description's box carries a bubble with Open and Edit.
 * Each case is `LinkBubble.test.tsx`; this sees it on the production build,
 * with a mouse and with a finger.
 */

async function taskWithLinks(page: Page) {
  await register(page);
  await createProject(page, unique("Bubble"));
  await addTask(page, "Todo", "Pointed at");
  const first = (await page.getByTestId("task-key").textContent())!.trim();
  await addTask(page, "Todo", "Points out");
  await expect(page.getByTestId("task-title")).toHaveText("Points out");
  const editor = page.getByTestId("live-editor");
  await fillBox(editor, `Related: ${first} and [the docs](https://example.com/docs).\nlast line`);
  return { editor, first };
}

test("hovering a link shows Open and Edit, and Edit opens its source", async ({
  page,
  context,
}, testInfo) => {
  await context.route("https://example.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Outside</p>" }),
  );
  const { editor, first } = await taskWithLinks(page);
  const key = editor.locator("[data-lp-open]", { hasText: first });
  await key.hover();
  const bubble = page.getByTestId("link-bubble");
  await expect(bubble).toBeVisible();
  await expect(bubble.getByRole("button")).toHaveText(["Open", "Edit"]);
  await page.screenshot({ path: testInfo.outputPath("seen-link-bubble.png") });

  await bubble.getByRole("button", { name: "Edit" }).click();
  await expect(bubble).toBeHidden();
  // The line shows its source, and the caret stands after the key.
  await expect(editor.locator(".cm-line").first()).toContainText("](https://example.com/docs)");
  await page.keyboard.type("9");
  await expect(editor.locator(".cm-line").first()).toContainText(`${first}9 and`);
  await page.screenshot({ path: testInfo.outputPath("seen-link-bubble-edit.png") });

  // Back to the last line, and Open on the link opens it outside.
  await page.keyboard.press("ControlOrMeta+End");
  const docs = editor.locator("[data-lp-open]", { hasText: "the docs" });
  await docs.hover();
  await expect(bubble).toBeVisible();
  const tab = context.waitForEvent("page");
  await bubble.getByRole("button", { name: "Open" }).click();
  expect((await tab).url()).toBe("https://example.com/docs");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a tap shows the bubble and opens nothing", async ({ page, context }, testInfo) => {
    const { editor, first } = await taskWithLinks(page);
    await page.keyboard.press("ControlOrMeta+End");
    let tabs = 0;
    context.on("page", () => tabs++);

    await editor.locator("[data-lp-open]", { hasText: first }).tap();
    const bubble = page.getByTestId("link-bubble");
    await expect(bubble).toBeVisible();
    // Past the wait a plain press holds before it opens, so an open would have happened.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 600)));
    await expect(page.getByTestId("task-title")).toHaveText("Points out");
    expect(tabs).toBe(0);
    await page.screenshot({ path: testInfo.outputPath("seen-link-bubble-tap.png") });

    await bubble.getByRole("button", { name: "Open" }).tap();
    await expect(page.getByTestId("task-title")).toHaveText("Pointed at");
  });
});
