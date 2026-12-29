import { expect, type Route } from "@playwright/test";
import {
  addTask,
  animationsEnd,
  boxValue,
  createProject,
  fillBox,
  register,
  test,
  unique,
} from "./helpers";

/**
 * A description saved while the server is away, as during a deploy, used to
 * vanish from the box. Now the words stay where the box was, and Try again
 * sends them. The title, a checklist item and a comment are
 * `src/components/board/TextSaveFailed.test.tsx`.
 */

test("a description whose save answers 503 stays and can be sent again", async ({
  page,
}, testInfo) => {
  await register(page, "Ada Lovelace");
  await createProject(page, unique("Deploy"));
  await addTask(page, "Todo", "Written during a deploy");

  const editor = page.getByTestId("live-editor");
  await expect(editor).toBeVisible();

  // The server is restarting: the save answers 503.
  const away = (route: Route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 503, json: { error: "The server is restarting." } })
      : route.fallback();
  await page.route(/\/api\/tasks\/[0-9a-f-]+$/, away);

  await fillBox(editor, "Words typed while the server was away.");
  const refused = page.waitForResponse((r) => r.request().method() === "PATCH");
  await page.keyboard.press("ControlOrMeta+Enter");
  expect((await refused).status()).toBe(503);

  const block = page.getByTestId("save-failed");
  await expect(block).toContainText("This did not save");
  await expect(block.getByTestId("changed-mine")).toHaveText(
    "Words typed while the server was away.",
  );
  await animationsEnd(page);
  await page.screenshot({ path: testInfo.outputPath("seen-save-failed.png") });

  // The server is back, and the same words go again without typing.
  await page.unroute(/\/api\/tasks\/[0-9a-f-]+$/, away);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH");
  await block.getByRole("button", { name: "Try again" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(block).toHaveCount(0);
  await expect.poll(() => boxValue(editor)).toBe("Words typed while the server was away.");

  // A read from the server holds them too.
  await page.reload();
  await expect
    .poll(() => boxValue(page.getByTestId("live-editor")))
    .toBe("Words typed while the server was away.");
});
