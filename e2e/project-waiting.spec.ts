import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProject, gotoSettings, register, unique } from "./helpers";

/** The calls an agent makes, with the token in place of a session cookie. */
function agentApi(request: APIRequestContext, token: string) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  return {
    get: (url: string) => request.get(url, { headers }),
    post: (url: string, data: unknown = {}) => request.post(url, { headers, data }),
    patch: (url: string, data: unknown = {}) => request.patch(url, { headers, data }),
  };
}

async function connectAgent(page: Page, projectId: string, name: string): Promise<string> {
  await gotoSettings(page, projectId, "people");
  await page.getByLabel("Name of the new agent").fill(name);
  await page.getByRole("button", { name: "Add agent" }).click();
  const box = page.getByTestId("agent-box").filter({ hasText: name });
  await box.getByRole("button", { name: "Connect" }).click();
  await box.getByRole("button", { name: "Make token" }).click();
  const token = (
    (await page.getByTestId("agent-secret").first().locator("code").first().textContent()) ?? ""
  ).trim();
  expect(token).toMatch(/^ush_/);
  return token;
}

/**
 * A project where an agent asked three questions, then one of those tasks was
 * archived and one deleted. A fourth run handed its task over and a fifth
 * works. Only one question is still somebody's to answer.
 */
async function askInProject(page: Page, request: APIRequestContext, projectId: string) {
  const api = agentApi(request, await connectAgent(page, projectId, "Asker"));
  const run = async (title: string, status?: string) => {
    const made = await api.post(`/api/projects/${projectId}/tasks`, { title });
    const { task } = await made.json();
    const started = await api.post(`/api/tasks/${task.id}/run`, { goal: title });
    const id = (await started.json()).run.id as string;
    if (status) await api.patch(`/api/runs/${id}`, { status, step: "Which queue?" });
    return task.id as string;
  };
  const asks = await run("Asks", "waiting");
  const archived = await run("Asks, then archived", "waiting");
  const deleted = await run("Asks, then deleted", "waiting");
  await run("Hands it over", "handed_over");
  await run("Just works");
  expect((await page.request.post(`/api/tasks/${archived}/archive`)).ok()).toBeTruthy();
  expect((await page.request.delete(`/api/tasks/${deleted}`)).ok()).toBeTruthy();
  return { api, asks };
}

/* The count that changes live, in the sidebar. The numbers the list and the
   agent read are runs-route.test.ts. */
test.describe("How many tasks wait in each project", () => {
  test("reads the top bar's own count for the open project, live", async ({ page, request }) => {
    await register(page, "Two Projects");
    /* The sidebar comes with a second project. */
    await createProject(page, unique("Other"));
    const name = unique("Open");
    const projectId = await createProject(page, name);
    const { api, asks } = await askInProject(page, request, projectId);

    /* Home counts the question for you, and says the hand-over apart. */
    await page.goto("/projects");
    await expect(page.getByTestId("home-waiting")).toContainText("1 waiting for you");
    const card = page.locator(`[data-testid="project-card"] > a[href="/p/${projectId}"]`);
    await expect(card.getByTestId("project-waiting")).toHaveText("1 for you");
    await expect(card.getByTestId("project-handed")).toHaveText("1 handed over");

    await page.goto(`/p/${projectId}`);
    /* The top bar lists questions, and the sidebar counts the same ones. */
    await expect(page.getByTestId("waiting-count")).toHaveText("1 for you");
    const square = page
      .getByTestId("sidebar-project")
      .and(page.locator(`[href="/p/${projectId}"]`));
    const mine = square.getByTestId("sidebar-count");
    await expect(mine).toHaveText("1");
    await expect(square).toHaveAttribute("aria-label", `${name}: 1 waiting for you`);

    /* The answer comes from the agent. The board's own runs take the number
       down, so the sidebar and the top bar move together, and the hand-over
       is what the line says next. */
    const board = await (await api.get(`/api/projects/${projectId}/board`)).json();
    const open = board.runs.find((r: { taskId: string }) => r.taskId === asks);
    await api.patch(`/api/runs/${open.id}`, { status: "running", step: "Answered" });
    await expect(page.getByTestId("waiting-count")).toHaveCount(0);
    await expect(mine).toHaveCount(0);
    await expect(square).toHaveAttribute("aria-label", `${name}: 1 handed over`);
  });

  test("two hand-overs and no question are nothing for you", async ({
    page,
    request,
  }, testInfo) => {
    await register(page, "Handed Over");
    await createProject(page, unique("Other"));
    const name = unique("Handed");
    const projectId = await createProject(page, name);
    const api = agentApi(request, await connectAgent(page, projectId, "Hander"));
    for (const title of ["Review it", "Merge it"]) {
      const { task } = await (await api.post(`/api/projects/${projectId}/tasks`, { title })).json();
      const { run } = await (await api.post(`/api/tasks/${task.id}/run`, { goal: title })).json();
      await api.patch(`/api/runs/${run.id}`, { status: "handed_over", step: "Yuriy: review" });
    }

    await page.goto("/projects");
    const card = page.locator(`[data-testid="project-card"] > a[href="/p/${projectId}"]`);
    await expect(card.getByTestId("project-handed")).toHaveText("2 handed over");
    await expect(card.getByTestId("project-waiting")).toHaveCount(0);
    await expect(page.getByTestId("home-waiting")).toHaveCount(0);
    /* The plain text colour, not the amber of what is for you. */
    const colour = await card.getByTestId("project-handed").evaluate((el) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--text)";
      el.append(probe);
      const plain = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, plain];
    });
    expect(colour[0]).toBe(colour[1]);

    const square = page
      .getByTestId("sidebar-project")
      .and(page.locator(`[href="/p/${projectId}"]`));
    await expect(square).toHaveAttribute("aria-label", `${name}: 2 handed over`);
    await expect(square.getByTestId("sidebar-count")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("seen-handed-home.png") });

    /* The board agrees: its top bar has nothing for you either. */
    await page.goto(`/p/${projectId}`);
    await expect(page.getByTestId("card").first()).toBeVisible();
    await expect(page.getByTestId("waiting-count")).toHaveCount(0);
    await expect(square).toHaveAttribute("aria-label", `${name}: 2 handed over`);
    await expect(square.getByTestId("sidebar-count")).toHaveCount(0);
  });
});
