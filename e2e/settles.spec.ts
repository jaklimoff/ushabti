import { expect, test, type Page } from "@playwright/test";
import { holdsStill, settles } from "./helpers";

/* The helpers every spec leans on. A wait that lets a broken write through
   passes a spec on a broken drag, so these hold the helpers to failing. The
   writes are answered in the browser by `page.route`, so no route of the app
   decides what they say. */

const PROBE = /^\/api\/settles-probe$/;

async function answering(page: Page, status: number) {
  await page.route("**/api/settles-probe", (route) =>
    route.fulfill({ status, contentType: "application/json", body: "{}" }),
  );
  await page.goto("/login");
}

const write = (page: Page) => async () => {
  await page.evaluate(() => fetch("/api/settles-probe", { method: "POST" }).then(() => undefined));
};

test("settles passes on a write that answers ok", async ({ page }) => {
  await answering(page, 200);
  const answered = page.waitForResponse("**/api/settles-probe");
  await settles(page, PROBE, write(page));
  expect((await answered).ok()).toBe(true);
});

test("settles fails on a write that answers an error", async ({ page }) => {
  await answering(page, 500);
  await expect(settles(page, PROBE, write(page))).rejects.toThrow(
    /POST \/api\/settles-probe answered 500/,
  );
});

test("settles passes an error only when it is asked for one", async ({ page }) => {
  await answering(page, 422);
  await settles(page, PROBE, write(page), { refused: true });

  await page.unroute("**/api/settles-probe");
  await answering(page, 200);
  await expect(settles(page, PROBE, write(page), { refused: true })).rejects.toThrow(
    /should have been refused/,
  );
});

test("settles fails, naming the URL, when no write comes", async ({ page }) => {
  await answering(page, 200);
  await expect(settles(page, PROBE, async () => {})).rejects.toThrow(
    "No write to /^\\/api\\/settles-probe$/ came back within 15 s",
  );
});

test("holdsStill fails the moment the reading changes", async ({ page }) => {
  await answering(page, 200);
  expect(await holdsStill(page, async () => "same", 400)).toBe("same");

  let reads = 0;
  await expect(holdsStill(page, async () => (reads += 1) > 2, 2_000)).rejects.toThrow(
    /should not have changed/,
  );
});
