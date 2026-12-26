import { expect, test, type Browser, type Page } from "@playwright/test";
import { addMember, card, createProject, holdsStill, register, unique } from "./helpers";

/*
 * A browser opens six HTTP/1.1 connections to one host, and every tab's stream
 * held one, so the seventh tab of a local board hung and took the others with
 * it. A tab hidden for ten seconds gives its stream back, and a tab opened in
 * the background opens none until it is shown.
 *
 * Playwright calls every page visible, so each page here is told what it is,
 * and hears `visibilitychange` from the test.
 */

const GIVE_BACK_MS = 10_000;
const PAST_GIVE_BACK_MS = GIVE_BACK_MS + 1_500;
/* How often a tab with a task open says so again: `LISTEN_TOUCH_MS`. */
const LISTEN_TOUCH_MS = 25_000;

type Seen = { url: string; open: boolean };

/** Counts the streams of a page, and lets the test hide and show it. */
async function tab(page: Page, start: "visible" | "hidden" = "visible") {
  await page.addInitScript((first) => {
    let state = first;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => state === "hidden",
    });
    (window as unknown as { look: (to: string) => void }).look = (to) => {
      state = to as typeof first;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    const Real = window.EventSource;
    const seen: Seen[] = [];
    (window as unknown as { streams: Seen[] }).streams = seen;
    window.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        const one = { url: new URL(String(url), location.href).pathname, open: true };
        seen.push(one);
        const close = this.close.bind(this);
        this.close = () => {
          one.open = false;
          close();
        };
      }
    };
  }, start);
  const look = (to: "visible" | "hidden") =>
    page.evaluate((state) => (window as unknown as { look: (s: string) => void }).look(state), to);
  const streams = () => page.evaluate(() => (window as unknown as { streams: Seen[] }).streams);
  const open = async () => (await streams()).filter((s) => s.open).map((s) => s.url);
  return { look, streams, open };
}

async function freshPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

function boardReads(page: Page) {
  const reads: string[] = [];
  page.on("request", (req) => {
    if (/\/api\/projects\/[^/]+\/board$/.test(new URL(req.url()).pathname)) reads.push(req.url());
  });
  return () => reads.length;
}

async function addTaskBy(page: Page, projectId: string, title: string) {
  const res = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
  expect(res.ok()).toBe(true);
}

test.describe("A hidden tab", () => {
  test("seven hidden tabs leave room for an eighth, whose card opens", async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(120_000);
    await register(page, "Many Tabs");
    const projectId = await createProject(page, unique("Tabs"));
    await addTaskBy(page, projectId, "Pressed in the eighth");
    /* The page that made the project holds a stream of its own. */
    await page.close();
    const board = `/p/${projectId}`;

    const tabs: ({ page: Page } & Awaited<ReturnType<typeof tab>>)[] = [];
    const openTab = async () => {
      const next = await context.newPage();
      const seen = await tab(next);
      await next.goto(board);
      await expect(next.getByTestId("live-dot")).toBeVisible();
      tabs.push({ page: next, ...seen });
      return seen;
    };

    /* Six fill the browser's six connections to this host. */
    for (let i = 0; i < 6; i++) await openTab();
    for (const t of tabs) await t.look("hidden");
    for (const t of tabs) await expect.poll(t.open, { timeout: PAST_GIVE_BACK_MS }).toEqual([]);

    const seventh = await openTab();
    await seventh.look("hidden");
    for (const t of tabs) await expect.poll(t.open, { timeout: PAST_GIVE_BACK_MS }).toEqual([]);
    expect(tabs).toHaveLength(7);

    const eighth = await context.newPage();
    await tab(eighth);
    await eighth.goto(board);
    await expect(eighth.getByTestId("live-dot")).toBeVisible({ timeout: 5_000 });
    await card(eighth, "Pressed in the eighth").click();
    await expect(eighth.getByTestId("task-key")).toBeVisible({ timeout: 5_000 });
    await expect(eighth.getByRole("button", { name: "Close task" })).toBeVisible();
    await eighth.screenshot({ path: testInfo.outputPath("seen-eighth-tab.png") });
  });

  test("opened in the background opens no stream until it is shown", async ({ page, context }) => {
    await register(page, "Background Tab");
    const projectId = await createProject(page, unique("Background"));

    const behind = await context.newPage();
    const seen = await tab(behind, "hidden");
    await behind.goto(`/p/${projectId}`);
    await expect(behind.getByTestId("board-canvas")).toBeVisible();
    expect(await holdsStill(behind, seen.streams, 2_000)).toEqual([]);

    await seen.look("visible");
    await expect.poll(seen.open).toEqual([`/api/projects/${projectId}/stream`]);
    await expect(behind.getByTestId("live-dot")).toBeVisible();
    expect((await seen.streams()).map((s) => s.url)).toEqual([`/api/projects/${projectId}/stream`]);
  });

  test("shown again after its stream went reads the board once, with the change made meanwhile, and opens no Home stream", async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    const seen = await tab(page);
    const reads = boardReads(page);
    await register(page, "Comes Back");
    const projectId = await createProject(page, unique("Back"));
    const stream = `/api/projects/${projectId}/stream`;
    await page.goto(`/p/${projectId}`);
    await expect(page.getByTestId("live-dot")).toBeVisible();
    await expect.poll(reads).toBeGreaterThan(0);
    const before = await holdsStill(page, async () => reads(), 1_500);
    const held = (await seen.streams()).length;

    await seen.look("hidden");
    await expect.poll(seen.open, { timeout: PAST_GIVE_BACK_MS }).toEqual([]);
    /* A hidden tab reads nothing, and its sidebar opens no stream of its own. */
    await addTaskBy(page, projectId, "Made while away");
    expect(await holdsStill(page, async () => [reads(), await seen.open()], 2_500)).toEqual([
      before,
      [],
    ]);
    /* Giving the stream back is not being offline. */
    await expect(page.getByTestId("live-dot")).toBeVisible();

    await seen.look("visible");
    await expect.poll(seen.open).toEqual([stream]);
    await expect(card(page, "Made while away")).toBeVisible();
    await expect(page.getByTestId("live-dot")).toBeVisible();
    expect(await holdsStill(page, async () => reads(), 2_000)).toBe(before + 1);
    /* One new stream, the board's, and never Home's. */
    expect((await seen.streams()).slice(held).map((s) => s.url)).toEqual([stream]);
    await page.screenshot({ path: testInfo.outputPath("seen-back.png") });
  });

  test("hidden for less than ten seconds keeps its stream and opens no other", async ({ page }) => {
    test.setTimeout(60_000);
    const seen = await tab(page);
    await register(page, "Back Soon");
    const projectId = await createProject(page, unique("Soon"));
    await page.goto(`/p/${projectId}`);
    await expect(page.getByTestId("live-dot")).toBeVisible();
    const first = await seen.streams();
    expect(first.filter((s) => s.open)).toHaveLength(1);

    await seen.look("hidden");
    await holdsStill(page, seen.streams, GIVE_BACK_MS - 3_000);
    await seen.look("visible");
    expect(await holdsStill(page, seen.streams, GIVE_BACK_MS)).toEqual(first);
  });

  test("takes its face from the panel of the others, and brings it back when shown", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const owner = await freshPage(browser);
    const friend = await freshPage(browser);
    const seen = await tab(owner.page);
    await register(owner.page, "Owner Person");
    const projectId = await createProject(owner.page, unique("Faces"));
    const friendAccount = await register(friend.page, "Friend Person");
    await addMember(owner.page, projectId, friend.page, friendAccount.email);
    await addTaskBy(owner.page, projectId, "Looked at");

    for (const p of [friend.page, owner.page]) {
      await p.goto(`/p/${projectId}`);
      await expect(p.getByTestId("live-dot")).toBeVisible();
      await card(p, "Looked at").click();
      await expect(p.getByTestId("task-key")).toBeVisible();
    }
    const faces = friend.page.getByTestId("panel-present-face");
    await expect(faces).toHaveCount(1);
    await expect(faces).toHaveAttribute("data-name", "Owner Person");

    await seen.look("hidden");
    await expect(faces).toHaveCount(0, { timeout: PAST_GIVE_BACK_MS });
    /* A touch of the lease would bring it back; a quiet tab sends none. */
    await holdsStill(friend.page, () => faces.count(), LISTEN_TOUCH_MS + 2_000);

    await seen.look("visible");
    await expect(faces).toHaveCount(1, { timeout: 5_000 });
    /* The open task stands as it was left. */
    await expect(owner.page.getByTestId("task-key")).toBeVisible();

    await owner.context.close();
    await friend.context.close();
  });
});
