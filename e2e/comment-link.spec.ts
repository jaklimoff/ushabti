import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  addTask,
  card,
  createProject,
  gotoSettings,
  holdsStill,
  register,
  unique,
} from "./helpers";

/** The calls an agent makes, each token from an address of its own. */
function agentApi(request: APIRequestContext, token: string) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "x-forwarded-for": unique("198.51.100"),
  };
  return {
    get: (path: string) => request.get(path, { headers }),
    post: (path: string, data: unknown = {}) => request.post(path, { headers, data }),
  };
}

async function agentToken(page: Page, projectId: string, name: string): Promise<string> {
  await gotoSettings(page, projectId, "people");
  await page.getByLabel("Name of the new agent").fill(name);
  await page.getByRole("button", { name: "Add agent" }).click();
  const agentBox = page.getByTestId("agent-box").filter({ hasText: name });
  await agentBox.getByRole("button", { name: "Connect" }).click();
  await agentBox.getByRole("button", { name: "Make token" }).click();
  return (
    (await page.getByTestId("agent-secret").first().locator("code").first().textContent()) ?? ""
  ).trim();
}

const commentOf = (page: Page, id: string) =>
  page.locator(`[data-testid="comment"][data-comment-id="${id}"]`);
const tab = (page: Page, name: string) =>
  page.getByTestId("task-panel").getByRole("tab", { name: new RegExp(`^${name}`) });

/*
 * A link to one comment: copied from any comment's head, it opens the task on
 * Comments with that comment in view and marked, even while an agent works,
 * and the comment leaves the address with the panel.
 */
test.describe("A link to a comment", () => {
  test("is copied from any comment and opens the task at it", async ({
    page,
    context,
    request,
  }, testInfo) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await register(page, "Link Owner");
    const projectId = await createProject(page, unique("Comment links"));
    await addTask(page, "Todo", "A long talk");
    await page.getByRole("button", { name: "Close task" }).click();
    await addTask(page, "Todo", "Somewhere else");
    await page.getByRole("button", { name: "Close task" }).click();

    const api = agentApi(request, await agentToken(page, projectId, "Imhotep"));
    const board = await (await api.get(`/api/projects/${projectId}/board`)).json();
    const task = board.tasks.find((t: { title: string }) => t.title === "A long talk") as {
      id: string;
      key: string;
    };

    // Enough words above and below that the comment starts out of sight.
    const say = async (body: string) => {
      const res = await page.request.post(`/api/tasks/${task.id}/comments`, { data: { body } });
      expect(res.ok()).toBe(true);
      return ((await res.json()) as { comment: { id: string } }).comment.id;
    };
    for (let i = 1; i <= 18; i++) await say(`Filler ${i}\n\nA second line to take up room.`);
    const target = await say("Look here");
    for (let i = 19; i <= 24; i++) await say(`Filler ${i}`);
    const doomed = await say("Soon gone");
    const asked = await api.post(`/api/tasks/${task.id}/comments`, { body: "Agent note" });
    expect(asked.ok()).toBe(true);
    const agentNote = ((await asked.json()) as { comment: { id: string } }).comment.id;
    // A run is going, so a plain open of the task lands on the Agent tab.
    expect(
      (await api.post(`/api/tasks/${task.id}/run`, { goal: "Work", step: "Working" })).ok(),
    ).toBe(true);

    await page.goto(`/p/${projectId}?task=${task.key}`);
    await expect(tab(page, "Agent")).toHaveAttribute("aria-selected", "true");
    // The page is drawn on the server, so a press may land before it listens.
    await expect(async () => {
      await tab(page, "Comments").click();
      await expect(tab(page, "Comments")).toHaveAttribute("aria-selected", "true", {
        timeout: 1000,
      });
    }).toPass();

    /* ---- every comment has the button: the agent's one too ------------- */

    const origin = new URL(page.url()).origin;
    const linkTo = (id: string) => `${origin}/p/${projectId}?task=${task.key}&comment=${id}`;
    const theirs = commentOf(page, agentNote);
    await theirs.hover();
    await theirs.getByRole("button", { name: "Copy link to this comment" }).click();
    await expect(page.getByTestId("toast")).toHaveText("Link copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(linkTo(agentNote));
    await expect(page.getByRole("button", { name: "Copy link to this comment" })).toHaveCount(27);

    const mine = commentOf(page, target);
    await mine.scrollIntoViewIfNeeded();
    await mine.hover();
    await mine.getByRole("button", { name: "Copy link to this comment" }).click();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toBe(linkTo(target));

    /* ---- the link opens Comments, while the run goes on, at the comment - */

    await page.goto("about:blank");
    await page.goto(link);
    await expect(page.getByTestId("task-title")).toHaveText("A long talk");
    await expect(tab(page, "Comments")).toHaveAttribute("aria-selected", "true");
    await expect(mine).toHaveAttribute("data-marked", "");
    await expect(mine).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("seen-comment-marked.png") });
    // The mark is for a moment.
    await expect(mine).not.toHaveAttribute("data-marked", /.*/, { timeout: 6000 });

    /* ---- closing, and another task, take the comment out of the address -- */

    const steps = await page.evaluate(() => history.length);
    await page.getByRole("button", { name: "Close task" }).click();
    await expect(page.getByTestId("task-panel")).toBeHidden();
    expect(new URL(page.url()).searchParams.has("comment")).toBe(false);
    expect(new URL(page.url()).searchParams.has("task")).toBe(false);
    expect(await page.evaluate(() => history.length)).toBe(steps + 1);

    // Back reads the link again, as it reads a plain task link.
    await page.goBack();
    await expect(page.getByTestId("task-title")).toHaveText("A long talk");
    await expect(tab(page, "Comments")).toHaveAttribute("aria-selected", "true");
    expect(new URL(page.url()).searchParams.get("comment")).toBe(target);

    await page.goto("about:blank");
    await page.goto(link);
    await expect(mine).toHaveAttribute("data-marked", "");
    const before = await page.evaluate(() => history.length);
    await card(page, "Somewhere else").first().click();
    await expect(page.getByTestId("task-title")).toHaveText("Somewhere else");
    const url = new URL(page.url());
    expect(url.searchParams.has("comment")).toBe(false);
    expect(url.searchParams.get("task")).not.toBe(task.key);
    expect(await page.evaluate(() => history.length)).toBe(before + 1);

    /* ---- a comment that was deleted ----------------------------------- */

    expect((await page.request.delete(`/api/comments/${doomed}`)).ok()).toBe(true);
    await page.goto("about:blank");
    await page.goto(linkTo(doomed));
    await expect(page.getByTestId("task-title")).toHaveText("A long talk");
    await expect(tab(page, "Comments")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("toast")).toHaveText("That comment was deleted.");
    // It is said once, and a second one never follows.
    const said = page.getByTestId("toast").filter({ hasText: "That comment was deleted." });
    expect(await holdsStill(page, () => said.count(), 500)).toBe(1);
    await page.screenshot({ path: testInfo.outputPath("seen-comment-deleted.png") });
  });
});
