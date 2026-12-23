import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

/* Strings that survive minifying, one from each library the lazy Markdown loads. */
const MARKED = "input parameter is undefined or null";
const DOMPURIFY = "uponSanitizeElement";

/*
 * The board's first load carries neither marked nor DOMPurify: the pane's
 * description comes through the lazy Markdown, so they arrive only once it
 * draws. Only the production build has the chunks to read. What the pane
 * draws, the hits beside it, the description, the run and the parent are
 * `src/components/board/SearchPane.test.tsx`.
 */
test("the pane's description arrives with its libraries, and the first load stays light", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Pane words"));
  const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: {
      title: "Passkey login",
      values: {},
      description: "Sign in with a **passkey** on every device.",
    },
  });
  expect(res.ok()).toBeTruthy();
  const part = (await res.json()).task as { key: string };

  // The first load, read script by script.
  const scripts: Promise<string>[] = [];
  const onScript = (r: import("@playwright/test").Response) => {
    if (r.request().resourceType() === "script") scripts.push(r.text().catch(() => ""));
  };
  page.on("response", onScript);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/p/${projectId}`);
  await expect(page.getByText("Passkey login").first()).toBeVisible();
  await page.waitForLoadState("load");
  const first = await Promise.all(scripts);
  expect(first.length).toBeGreaterThan(0);
  expect(first.filter((b) => b.includes(MARKED))).toHaveLength(0);
  expect(first.filter((b) => b.includes(DOMPURIFY))).toHaveLength(0);

  await page.getByTestId("search-button").click();
  await page.getByTestId("search-box").fill("passkey");
  await expect(page.getByTestId("search-pane")).toHaveAttribute("data-task", part.key);
  const md = page.getByTestId("search-pane-markdown");
  await expect(md).toHaveAttribute("data-rendered", "true");
  await expect(md.locator("strong mark")).toHaveText("passkey");

  // The library came once the pane asked for it: the reading above is not blind.
  await expect
    .poll(async () => (await Promise.all(scripts)).some((b) => b.includes(DOMPURIFY)))
    .toBe(true);
  page.off("response", onScript);
  await page.screenshot({ path: testInfo.outputPath("seen-pane-description.png") });
});
