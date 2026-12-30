import { expect } from "@playwright/test";
import { createProject, gotoSettings, register, test, unique, connectAgent } from "./helpers";

/*
 * Settings -> People follows whether an agent listens while it is open. The
 * lease runs out with nothing ringing, so the page looks again on its own:
 * `USHABTI_SILENCE_CHECK_MS`, which playwright.config.ts makes short.
 */
const LOOK = Number(process.env.USHABTI_SILENCE_CHECK_MS) || 30_000;

test("People says an agent listens when it starts and is silent when it stops, with no reload", async ({
  page,
}, testInfo) => {
  test.setTimeout(4 * LOOK + 60_000);
  await register(page, "People Watcher");
  const projectId = await createProject(page, unique("People"));
  const token = await connectAgent(page, projectId, "Listener");
  await gotoSettings(page, projectId, "people");

  /* A fresh page, so only the page's own look can notice what follows. */
  await page.reload();
  const head = page
    .getByTestId("agent-box")
    .filter({ hasText: "Listener" })
    .locator("button[aria-expanded]")
    .first();
  await expect(head).toContainText("Not listening");

  const base = (testInfo.project.use.baseURL ?? "").replace(/\/$/, "");
  const socket = new AbortController();
  const stream = await fetch(`${base}/api/projects/${projectId}/stream`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: socket.signal,
  });
  expect(stream.ok).toBeTruthy();
  try {
    await expect(head).toContainText("Listening", { timeout: 2 * LOOK });
    await page.screenshot({ path: testInfo.outputPath("seen-people-live.png") });
  } finally {
    socket.abort();
  }

  /* Closing the stream clears the lease. */
  await expect(head).toContainText("Not listening", { timeout: 2 * LOOK });
  await page.screenshot({ path: testInfo.outputPath("seen-people-silent.png") });
});
