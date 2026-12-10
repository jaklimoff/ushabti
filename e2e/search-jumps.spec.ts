import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

/*
 * The palette before any words, and its jumps, on a real server. What each
 * row says and which rows a name matches are
 * `src/components/board/SearchJumps.test.tsx` and `src/lib/jumps.ts`'s tests.
 */
test("the palette jumps to a view, a project and New task", async ({ page }, testInfo) => {
  await register(page);
  const harbour = unique("Harbour");
  const otherId = await createProject(page, harbour);
  const projectId = await createProject(page, unique("Lantern"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Write the release notes", description: "Say what changed.", values: {} },
  });
  expect(made.ok()).toBeTruthy();
  await page.reload();

  // Opening a task is what puts it under Opened lately.
  await page.getByTestId("card").filter({ hasText: "Write the release notes" }).click();
  await expect(page.getByTestId("task-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("task-panel")).toHaveCount(0);

  const box = page.getByTestId("search-box");
  const dialog = page.getByRole("dialog", { name: "Search or jump to" });
  const section = (id: string) => page.getByTestId(`search-section-${id}`);

  await page.getByTestId("search-button").click();
  await expect(box).toHaveAttribute("placeholder", "Search or jump to…");
  await expect(section("recent")).toContainText("Write the release notes");
  // When this browser opened it, kept beside the task.
  await expect(section("recent").getByTestId("search-opened")).toHaveText("now");
  // A view says its name, and the main one carries a tag; no kind word.
  await expect(section("views").getByTestId("search-jump").first()).toHaveText("Boardmain");
  await expect(section("views")).not.toContainText("the main view");
  // One rhythm: every row 32 px, and a rule above every heading but the first.
  // Measured once the palette has finished growing in.
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  for (const row of await dialog.getByRole("option").all()) {
    expect((await row.boundingBox())?.height).toBe(32);
  }
  await expect(section("views").locator("> div").first()).toHaveCSS("border-top-width", "1px");
  await expect(section("recent").locator("> div").first()).toHaveCSS("border-top-width", "0px");
  await expect(dialog.getByRole("option").first()).toHaveCSS("box-shadow", /2px 0px 0px 0px inset/);
  await expect(section("goto")).toContainText("Archived");
  await expect(section("goto")).toContainText("Settings");
  await expect(section("actions").getByTestId("search-jump")).toHaveText("New task");
  await expect(page.getByTestId("search-foot")).toContainText("Type to search this project");
  // The pane previews the task opened lately.
  await expect(page.getByTestId("search-pane")).toContainText("Write the release notes");
  await page.screenshot({
    path: testInfo.outputPath("seen-before-any-words.png"),
    animations: "disabled",
  });

  // A view's name and Enter opens it, as its pill does.
  await box.fill("list");
  await expect(section("views")).toContainText("List");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("view-pill").filter({ hasText: "List" })).toHaveAttribute(
    "aria-current",
    "true",
  );

  // New task opens the list's composer, where n would. The list is its own
  // chunk, so it is waited for, as a person would see it before pressing.
  await expect(page.getByTestId("list-add")).toBeVisible();
  await page.keyboard.press("/");
  await box.fill("new task");
  await expect(page.getByTestId("search-pane-jump")).toContainText("where the n key would");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByPlaceholder("What needs doing?")).toBeFocused();
  await page.keyboard.press("Escape");

  // Another project's name and Enter opens its board.
  await page.getByTestId("search-button").click();
  await box.fill(harbour.toLowerCase());
  await expect(section("goto")).toContainText(harbour);
  await page.screenshot({
    path: testInfo.outputPath("seen-jump-to-project.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Enter");
  await page.waitForURL(new RegExp(`/p/${otherId}`));
});

/*
 * The pane beside a view and a page, on a real server: a board drawn small,
 * a list's settings, and a page's one line, with no request on the way.
 */
test("the pane previews a view and a page, and asks the server nothing", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Preview"));
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  const status = board.properties.find((p: { name: string }) => p.name === "Status") as {
    id: string;
    options: { id: string; name: string }[];
  };
  const todo = status.options.find((o) => o.name === "Todo")!.id;
  for (const title of ["Draw the columns small", "Count the tasks"]) {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, description: "", values: { [status.id]: todo } },
    });
    expect(made.ok()).toBeTruthy();
  }
  await page.reload();

  const dialog = page.getByRole("dialog", { name: "Search or jump to" });
  const pane = page.getByTestId("search-pane-jump");
  const jump = (name: string) => page.getByTestId("search-jump").filter({ hasText: name });

  await page.getByTestId("search-button").click();
  await expect(dialog).toBeVisible();

  const asked: string[] = [];
  /* Only what a pane could ask for. The stream may ask for the board, the
     sidebar reads its projects on a ring, and Next prefetches its links;
     none of those is the cursor's. */
  const listen = (request: { url(): string }) => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith("/api/")) return;
    if (path.includes("/presence") || path.endsWith("/board") || path === "/api/home/projects")
      return;
    asked.push(path);
  };
  page.on("request", listen);

  // Nothing was opened lately, so the cursor starts on the main view.
  await expect(pane).toHaveAttribute("data-jump", "view");
  await expect(page.getByTestId("search-pane-kind")).toHaveText("View · a board");
  await expect(page.getByTestId("search-pane-name")).toHaveText("Board");
  await expect(page.getByTestId("search-pane-set")).toContainText("Status");
  await expect(page.getByTestId("search-pane-filters")).toHaveText("None");
  await expect(page.getByTestId("search-pane-sort")).toHaveText("By hand");
  await expect(page.getByTestId("search-pane-column")).toHaveCount(4);
  await expect(page.getByTestId("search-pane-bar")).toHaveCount(2);
  await expect(page.getByTestId("search-pane-more-columns")).toContainText("more column");
  await expect(page.getByTestId("search-pane-foot")).toContainText("2 tasks");
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.screenshot({
    path: testInfo.outputPath("seen-pane-view.png"),
    animations: "disabled",
  });

  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("search-pane-kind")).toHaveText("View · a list");
  await expect(page.getByTestId("search-pane-column")).toHaveCount(0);

  await jump("Inbox").hover();
  await expect(pane).toHaveAttribute("data-jump", "page");
  await expect(page.getByTestId("search-pane-line")).toHaveText(
    "Nothing new since you last looked.",
  );
  await jump("Archived").hover();
  await expect(page.getByTestId("search-pane-line")).toHaveText("Enter goes to Archived.");
  await page.screenshot({
    path: testInfo.outputPath("seen-pane-page.png"),
    animations: "disabled",
  });

  expect(asked).toEqual([]);
  page.off("request", listen);
});
