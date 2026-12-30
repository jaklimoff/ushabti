import { expect, type Page } from "@playwright/test";
import {
  card,
  choose,
  column,
  columnOrder,
  createProject,
  gotoSettings,
  holdsStill,
  register,
  settles,
  showColumn,
  test,
  unique,
} from "./helpers";

/**
 * Bringing a board in from Trello.
 *
 * The file is the same one the unit tests read, so the mapping proved without
 * a server is the mapping a browser walks through. What this spec is for is
 * the half a pure test cannot reach: the page is the flow, the owner can
 * point a list somewhere else before anything is written, and pressing the
 * button twice makes nothing twice. What a card brings and what a rule keeps
 * out are `import-route.test.ts`; the page on a phone is `ImportPanel.test.tsx`.
 */
const FIXTURE = "src/test/fixtures/trello-small.json";

/**
 * Opens the page and waits until it can take a file.
 *
 * The box is drawn on the server as well, and a file picked before React has
 * taken the page over goes nowhere. So the page shuts the box until then and
 * says why, and the test waits for it to open rather than for a stream or a
 * clock — the thing on screen is the thing to wait for.
 */
async function openImport(page: Page, projectId: string) {
  await gotoSettings(page, projectId, "import");
  await expect(page.getByLabel("The export to bring in")).toBeEnabled();
}

/** Puts the file in the box and waits for the preview to come back. */
async function pick(page: Page) {
  await settles(page, /\/import\/preview$/, async () => {
    await page.getByLabel("The export to bring in").setInputFiles(FIXTURE);
  });
  await expect(page.getByText("Launch board")).toBeVisible();
}

/** The mapping row of one list or label. */
function mapping(page: Page, name: string) {
  return page.getByLabel(`Where ${name} goes`);
}

test("a Trello export becomes columns and cards, and only once", async ({ page }) => {
  /* The person is called Ada, because one card on the Trello board is Ada's:
     a member is matched by name and never made, and this is the only place
     that can be seen end to end. */
  await register(page, "Ada Lovelace");
  const projectId = await createProject(page, unique("Import"));

  await openImport(page, projectId);
  // The export sits first, above the import, and the rail names both.
  const rail = page.getByRole("navigation", { name: "Settings sections" });
  await expect(rail.getByRole("link", { name: "Import and export" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Import and export" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Export", "Import a board"]);
  await expect(page.getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    `/api/projects/${projectId}/export`,
  );
  await page.screenshot({ path: test.info().outputPath("seen-import-and-export.png") });
  await pick(page);

  // The preview says what will happen, in numbers.
  await expect(page.getByText("4 coming")).toBeVisible();
  await expect(page.getByText("1 attachment is left behind.")).toBeVisible();
  await expect(page.getByText("1 archived card stays behind", { exact: false })).toBeVisible();

  // A list whose name matches an option is proposed against it, either case.
  await expect(mapping(page, "in progress")).toHaveAttribute("data-value", /[0-9a-f-]{36}/);
  // "To do" meets Todo, as a name without case, spaces and hyphens.
  const todo = await mapping(page, "To do").getAttribute("data-value");
  expect(todo).toMatch(/[0-9a-f-]{36}/);

  /* The owner points that list at another option the board has. This is
     the one thing the preview exists for. */
  await settles(page, /\/import\/preview$/, async () => {
    await choose(mapping(page, "To do"), "Backlog");
  });
  await expect(mapping(page, "To do")).toHaveAttribute("data-value", /[0-9a-f-]{36}/);
  await expect(mapping(page, "To do")).not.toHaveAttribute("data-value", todo!);

  await settles(page, /\/import$/, () =>
    page.getByRole("button", { name: "Import 4 tasks" }).click(),
  );
  await expect(page.getByText("4 tasks and 1 option are on the board.")).toBeVisible();

  // The board has the columns and the cards, in the order the file had them.
  await page.goto(`/p/${projectId}`);
  await expect(column(page, "Done")).toBeVisible();
  await showColumn(page, "Backlog");
  expect(await columnOrder(page, "Backlog")).toEqual(["Write the launch note", "Talk to the team"]);
  await showColumn(page, "In Progress");
  await expect(card(page, "Fix the sign-in loop")).toBeVisible();
  await showColumn(page, "Done");
  await expect(card(page, "Ship the changelog")).toBeVisible();
  // The archived card stayed behind: the switch was off.
  await expect(card(page, "Old idea nobody took")).toHaveCount(0);

  // The same file again makes nothing.
  await openImport(page, projectId);
  await pick(page);
  await expect(page.getByText("4 already here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nothing new to bring in" })).toBeDisabled();

  await page.goto(`/p/${projectId}`);
  await showColumn(page, "Backlog");
  await expect(card(page, "Write the launch note")).toHaveCount(1);
  await expect(page.getByTestId("card")).toHaveCount(4);
});

test("a GitHub project comes in through the same box, and says what it leaves", async ({
  page,
}) => {
  await register(page, "Ada Lovelace");
  const projectId = await createProject(page, unique("GitHub import"));

  await openImport(page, projectId);
  await expect(page.getByText("gh auth refresh -s read:project")).toBeVisible();
  await expect(page.getByText('--query "is:issue"')).toBeVisible();

  await settles(page, /\/import\/preview$/, async () => {
    await page
      .getByLabel("The export to bring in")
      .setInputFiles("src/test/fixtures/github-small.json");
  });
  await expect(page.getByRole("heading", { name: "A GitHub project" })).toBeVisible();

  // The file is short of the project, and that is said before anything else.
  const warning = page.getByRole("status").filter({ hasText: "--limit 2000" });
  await expect(warning).toHaveText(
    "This file holds 5 of the project's 8 items. Export it again with --limit 2000 to bring them all.",
  );
  await expect(page.getByText("4 coming")).toBeVisible();
  await expect(page.getByText("1 with no Status")).toBeVisible();
  await expect(
    page.getByText("Milestone, Priority and Iteration are not brought in."),
  ).toBeVisible();
  await expect(page.getByText("1 item this token could not read is left behind.")).toBeVisible();
  await expect(page.getByText("comments, open or closed state", { exact: false })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("seen-github-preview.png") });

  await settles(page, /\/import$/, () =>
    page.getByRole("button", { name: "Import 4 tasks" }).click(),
  );
  await expect(page.getByText("4 tasks and", { exact: false })).toBeVisible();

  await page.goto(`/p/${projectId}`);
  await showColumn(page, "Done");
  await expect(card(page, "Speed up the board")).toBeVisible();
  await showColumn(page, "In Progress");
  await expect(card(page, "Fix the sign-in loop")).toBeVisible();
  await showColumn(page, "Todo");
  await expect(card(page, "Write the launch note")).toBeVisible();
});

test("a GitHub project export brings its sub-issues under their parents", async ({ page }) => {
  await register(page, "Ada Lovelace");
  const projectId = await createProject(page, unique("GitHub parents"));

  await openImport(page, projectId);
  await expect(page.getByText("gh api graphql --paginate --slurp", { exact: false })).toBeVisible();

  await settles(page, /\/import\/preview$/, async () => {
    await page
      .getByLabel("The export to bring in")
      .setInputFiles("src/lib/import/__tests__/fixtures/github-project.json");
  });
  await expect(page.getByRole("heading", { name: "Platform" })).toBeVisible();
  await expect(page.getByText("72 coming")).toBeVisible();
  await expect(page.getByText("59 parts under 11 parents")).toBeVisible();
  await expect(page.getByLabel("Where Done goes")).toBeVisible();

  /* A new project already has a Priority of Urgent to Low, so GitHub's P0 to
     P2 are offered a place in it rather than added beside it. */
  await expect(page.getByRole("heading", { name: "Priority" })).toBeVisible();
  await expect(page.getByText("Each option becomes an option of Priority.")).toBeVisible();
  for (const [from, to] of [
    ["P0", "Urgent"],
    ["P1", "High"],
    ["P2", "Medium"],
  ]) {
    await expect(mapping(page, from)).toBeVisible();
    await settles(page, /\/import\/preview$/, () => choose(mapping(page, from), to));
  }
  await expect(page.getByText("Title is not brought in")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("seen-github-parents-preview.png") });

  await settles(page, /\/import$/, () =>
    page.getByRole("button", { name: "Import 72 tasks" }).click(),
  );
  await expect(page.getByText("72 tasks and", { exact: false })).toBeVisible();
});

/*
 * The import writes the board past the store, so the store counts it as a
 * write of this tab: a board read that crossed it answers with the board from
 * before it, and must not land. The read here is doctored so that landing
 * would show.
 */
test("a board read that crosses the import is not drawn", async ({ page }, testInfo) => {
  await register(page, "Ada Lovelace");
  const name = unique("Crossed");
  const projectId = await createProject(page, name);
  await openImport(page, projectId);
  await pick(page);

  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/import$/, async (route) => {
    await held;
    await route.continue();
  });
  /* Only a read that goes out after the import does is doctored: one from
     before it, as the stream's own read on connecting, may land. */
  let crossing = false;
  let crossed = 0;
  await page.route(/\/api\/projects\/[0-9a-f-]+\/(board|settings)(\?.*)?$/, async (route) => {
    if (!crossing || route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as { project: { name: string } };
    body.project.name = "From before the import";
    crossed += 1;
    await route.fulfill({ response, json: body });
  });

  const sent = page.waitForRequest((r) => r.method() === "POST" && /\/import$/.test(r.url()));
  await page.getByRole("button", { name: "Import 4 tasks" }).click();
  await sent;
  crossing = true;

  // Somebody else writes, so the stream rings and the store reads the board.
  await expect(async () => {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title: unique("Rings the board") },
    });
    expect(made.ok()).toBe(true);
    await expect.poll(() => crossed, { timeout: 2000 }).toBeGreaterThan(0);
  }).toPass();
  // The crossed read is thrown away, so the name never changes under it.
  expect(await holdsStill(page, () => page.getByTestId("project-crumb").innerText(), 300)).toBe(
    name,
  );
  await expect(page.getByText("From before the import")).toHaveCount(0);

  crossing = false;
  release();
  await expect(page.getByText("4 tasks and", { exact: false })).toBeVisible();
  await expect(page.getByTestId("project-crumb")).toHaveText(name);
  await page.screenshot({ path: testInfo.outputPath("seen-import-crossed.png") });
});

/*
 * The file goes up through the one request path the other writes take, so a
 * file the server refuses shows the server's own words, not a word of the
 * page's.
 */
test("a file the import does not know says the server's own words", async ({ page }) => {
  await register(page);
  const projectId = await createProject(page, unique("Import refused"));
  await openImport(page, projectId);
  await settles(
    page,
    /\/import\/preview$/,
    async () => {
      await page.getByLabel("The export to bring in").setInputFiles({
        name: "notes.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ hello: "world" })),
      });
      // The server refuses a file it cannot read, and that refusal is the test.
    },
    { refused: true },
  );
  await expect(page.getByText("That file is not an export the import knows.")).toBeVisible();
  await expect(page.getByText("Could not read that file.")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("seen-import-refused.png") });
});
