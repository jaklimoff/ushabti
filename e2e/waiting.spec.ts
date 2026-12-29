import { expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  addFilter,
  backdateRun,
  card,
  createProject,
  register,
  test,
  unique,
  connectAgent,
  agentApi,
} from "./helpers";

/**
 * A project where Asker asked two questions, the older one in Backlog, and
 * where one run handed the task over and one works. Answers the ids.
 */
async function askTwice(page: Page, request: APIRequestContext) {
  await register(page, "Waited On");
  const projectId = await createProject(page, unique("Waiting"));
  /* The tasks are made by the route the composer calls: the list is what
     this checks, and five trips through the composer were most of its time. */
  const made = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const status = made.properties.find((p: { name: string }) => p.name === "Status");
  const option = (name: string) =>
    status.options.find((o: { name: string }) => o.name === name).id as string;
  const columns: [string, string][] = [
    ["Older question", "Backlog"],
    ...["Newer question", "Hands it over", "Just works"].map((title): [string, string] => [
      title,
      "Todo",
    ]),
  ];
  for (const [title, column] of columns) {
    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values: { [status.id]: option(column) } },
    });
    expect(res.status()).toBe(201);
  }
  const api = agentApi(request, await connectAgent(page, projectId, "Asker"));
  const board = await (await api.get(`/api/projects/${projectId}/board`)).json();
  const idOf = (title: string) =>
    board.tasks.find((t: { title: string }) => t.title === title).id as string;
  const start = async (title: string) =>
    (await (await api.post(`/api/tasks/${idOf(title)}/run`, { goal: title })).json()).run
      .id as string;

  const older = await start("Older question");
  await api.patch(`/api/runs/${older}`, { status: "waiting", step: "Which queue?" });
  await backdateRun(older, 120);
  const newer = await start("Newer question");
  await api.patch(`/api/runs/${newer}`, { status: "waiting", step: "Which region?" });
  const hands = await start("Hands it over");
  await api.patch(`/api/runs/${hands}`, { status: "handed_over", step: "review" });
  await start("Just works");

  await page.goto(`/p/${projectId}`);
  const keyOf = (title: string) =>
    board.tasks.find((t: { title: string }) => t.title === title).key as string;
  return { api, older, newer, keyOf };
}

/* The walk through answering a question from the list, with the count
   following live. What the list draws for a view rule, a folded column, a
   list view and a phone is Waiting.test.tsx. */
test.describe("The questions that wait on a person", () => {
  test("are counted past the filter, listed oldest first, and answered from the list", async ({
    page,
    request,
  }) => {
    const { api, older, newer } = await askTwice(page, request);
    const count = page.getByTestId("waiting-count");

    /* Only an ask counts. A hand-over waits for nobody in particular. */
    await expect(count).toHaveText("2 for you");
    await expect(page).toHaveTitle(/^\(2\) /);

    /* A filter hides the older one, and the count still knows it. */
    await addFilter(page, "Status", "Todo");
    await expect(card(page, "Older question")).toHaveCount(0);
    await expect(count).toHaveText("2 for you");

    /* The keyboard opens the list, and the list has the arrows. */
    await count.focus();
    await page.keyboard.press("Enter");
    const rows = page.getByTestId("waiting-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Older question");
    await expect(rows.nth(0)).toContainText("Asker");
    await expect(rows.nth(0)).toContainText("Which queue?");
    await expect(rows.nth(0)).toContainText(/2h/);
    await expect(rows.nth(0)).toContainText("not in this view");
    await expect(rows.nth(1)).toContainText("Newer question");
    await expect(rows.nth(1)).toContainText("Which region?");
    await expect(rows.nth(1)).not.toContainText("not in this view");

    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");

    /* The panel opens with the focus in the answer box. */
    const box = page.getByTestId("comment-box");
    await expect(box).toBeFocused();
    await expect(box).toContainText("Answer Asker…");
    await expect(page.getByTestId("waiting-list")).toHaveCount(0);
    await page.keyboard.type("Europe.");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("comment").filter({ hasText: "Europe." })).toBeVisible();

    /* The agent reads the answer and works again: the row goes, live. */
    await api.patch(`/api/runs/${newer}`, { status: "running", step: "Reading the answer" });
    await expect(count).toHaveText("1 for you");
    await expect(page).toHaveTitle(/^\(1\) /);
    await count.click();
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText("Older question");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("waiting-list")).toHaveCount(0);
    await expect(count).toBeFocused();

    /* The last answer takes the count and the title's number away. */
    await api.patch(`/api/runs/${older}`, { status: "running", step: "Reading the answer" });
    await expect(count).toHaveCount(0);
    await expect(page).not.toHaveTitle(/^\(/);
  });

  test("read in amber in the Agent tab, with the head unbroken", async ({
    page,
    request,
  }, info) => {
    await askTwice(page, request);
    const amber = "rgb(227, 195, 160)";
    const teal = "rgb(159, 215, 227)";

    /* One line each: the word and the time are as tall as one line of text. */
    async function oneLine(title: string) {
      const run = page.getByTestId("panel-run");
      for (const part of [run.getByText(/^started /), run.locator("[class*='runState']")]) {
        const tall = await part.evaluate((el) => {
          const style = getComputedStyle(el);
          const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.3;
          return el.getBoundingClientRect().height / line;
        });
        expect(tall, title).toBeLessThan(1.5);
      }
    }

    async function open(title: string) {
      await card(page, title).first().click();
      await page.getByTestId("agent-tab").click();
      await expect(page.getByTestId("panel-run")).toBeVisible();
    }

    for (const title of ["Older question", "Hands it over"]) {
      await open(title);
      const run = page.getByTestId("panel-run");
      await expect(run.locator("[class*='runState']")).toHaveCSS("color", amber);
      await expect(run).toHaveCSS("border-top-color", "rgba(201, 146, 90, 0.4)");
      await oneLine(title);
      await page.getByRole("button", { name: "Close task" }).click();
    }

    await open("Just works");
    const run = page.getByTestId("panel-run");
    await expect(run.locator("[class*='runState']")).toHaveCSS("color", teal);
    await expect(run).toHaveCSS("border-top-color", "rgba(63, 176, 200, 0.3)");
    await oneLine("Just works");

    await open("Older question");
    await page.screenshot({ path: info.outputPath("seen-agent-tab-waiting.png") });
  });
});

/** Thirty lines of description, so the comments start well below a window. */
const LONG = Array.from(
  { length: 30 },
  (_, i) => `Line ${i + 1} of the description, long enough to read as a line.`,
).join("\n\n");

const QUESTION = [
  "Which store should the queue use? Both of the ones we run can carry the load we expect this year, so the choice is about what we keep up, and I would rather you choose it than guess.",
  "",
  "1. **Postgres**, with a table and `SKIP LOCKED`",
  "2. **SQLite**, in a file beside the server",
].join("\n");

/**
 * A task with a long description, where Asker asked QUESTION the way
 * `board.mjs ask` does: the comment, then the run waits with the step cut.
 */
async function askedOnLong(page: Page, request: APIRequestContext) {
  await register(page, "Answers It");
  const projectId = await createProject(page, unique("Answer"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Pick a queue" },
  });
  expect(made.status()).toBe(201);
  const task = (await made.json()).task as { id: string; key: string };
  const patched = await page.request.patch(`/api/tasks/${task.id}`, {
    data: { description: LONG },
  });
  expect(patched.ok()).toBe(true);
  const api = agentApi(request, await connectAgent(page, projectId, "Asker"));
  const run = (await (await api.post(`/api/tasks/${task.id}/run`, { goal: "Pick it" })).json()).run
    .id as string;
  await api.post(`/api/tasks/${task.id}/comments`, { body: "Starting on the queue." });
  await api.post(`/api/tasks/${task.id}/comments`, { body: QUESTION });
  const line = QUESTION.replace(/\s+/g, " ").trim();
  await api.patch(`/api/runs/${run}`, { status: "waiting", step: `${line.slice(0, 197)}…` });
  return { projectId, task, api, run };
}

/** The question and the whole box are inside the window, and the box has the focus. */
async function landsOnQuestion(page: Page) {
  const box = page.getByTestId("comment-box");
  await expect(box).toBeFocused();
  const question = page.getByTestId("comment").filter({ hasText: "Which store should" });
  await expect(question).toHaveAttribute("data-marked", "");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const inside = (el: Element | null) => {
          const at = el?.getBoundingClientRect();
          return !!at && at.top >= 0 && at.bottom <= window.innerHeight + 0.5;
        };
        return [
          inside(document.querySelector('[data-testid="comment-composer"]')),
          inside(
            [...document.querySelectorAll('[data-testid="comment"]')].find((c) =>
              c.textContent?.includes("Which store should"),
            ) ?? null,
          ),
        ];
      }),
    )
    .toEqual([true, true]);
}

for (const [name, use] of [
  ["a wide window", { viewport: { width: 1440, height: 900 } }],
  ["a phone", { viewport: { width: 390, height: 780 }, hasTouch: true }],
] as const) {
  test.describe(`Going to a question, on ${name}`, () => {
    test.use(use);

    test("from N for you and from the head strip lands on the question and the box", async ({
      page,
      request,
    }, info) => {
      await askedOnLong(page, request);
      await page.getByTestId("waiting-count").click();
      const row = page.getByTestId("waiting-row");
      if ("hasTouch" in use) await row.first().tap();
      else await row.first().click();
      await landsOnQuestion(page);

      /* From the Agent tab, the amber strip goes back to the question. */
      await page.getByTestId("agent-tab").click();
      await expect(page.getByTestId("comment-box")).toHaveCount(0);
      const address = page.url();
      const head = page.getByTestId("panel-head-run");
      if ("hasTouch" in use) await head.tap();
      else await head.click();
      await landsOnQuestion(page);
      expect(page.url()).toBe(address);
      await page.screenshot({ path: info.outputPath("seen-answer-box.png") });
    });
  });
}

test.describe("An address with answer=1", () => {
  test("lands in the answer box while the run waits, and opens plainly once it is answered", async ({
    page,
    request,
  }) => {
    const { projectId, task, api, run } = await askedOnLong(page, request);
    const link = `/p/${projectId}?task=${task.key}&answer=1`;
    await page.goto(link);
    await landsOnQuestion(page);

    /* Closing takes the parameter away, in one step Back can take again. */
    const steps = await page.evaluate(() => history.length);
    await page.getByRole("button", { name: "Close task" }).click();
    await expect(page.getByTestId("task-panel")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has("answer")).toBe(false);
    expect(new URL(page.url()).searchParams.has("task")).toBe(false);
    expect(await page.evaluate(() => history.length)).toBe(steps + 1);
    await page.goBack();
    expect(new URL(page.url()).searchParams.get("answer")).toBe("1");
    await landsOnQuestion(page);

    /* Answered: the same old link opens as the plain one does. */
    await api.patch(`/api/runs/${run}`, { status: "running", step: "Reading the answer" });
    await page.goto(link);
    await expect(page.getByTestId("agent-tab")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("comment-box")).toHaveCount(0);
    await expect(page.getByTestId("task-title")).toBeFocused();
  });
});
