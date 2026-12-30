import {
  test as base,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { Client } from "pg";
import type { SmtpReceiver } from "../src/lib/__tests__/smtp";

/**
 * The `test` of every spec. It fails a test at its end when a page of the
 * test's own context threw an error nothing caught, a hydration error among
 * them: the screen often looks right all the same, so nothing else says it.
 * Lint refuses Playwright's own `test` in `e2e/`.
 *
 * A spec that breaks the page on purpose switches this off with the reason,
 * on one line: `test.use({ pageErrorsAllowed: "the page is broken on purpose" })`.
 * A context a spec opens with `browser.newContext` is not watched.
 */
export const test = base.extend<{ pageErrorsAllowed: string }>({
  pageErrorsAllowed: ["", { option: true }],
  context: async ({ context, pageErrorsAllowed }, run) => {
    const thrown: string[] = [];
    context.on("weberror", (webError) => {
      const error = webError.error();
      const where = webError.page()?.url() ?? "a closed page";
      /* The message comes first: the check prints only the first line. */
      thrown.push(`${error.message}\n  on ${where}\n${error.stack ?? ""}`);
    });
    await run(context);
    if (thrown.length > 0 && !pageErrorsAllowed.trim()) {
      throw new Error(`Uncaught error in the page: ${thrown.join("\n\nand then: ")}`);
    }
  },
});

/**
 * Opens one client, runs the query, and closes it again.
 *
 * A few tests have to reach past the screen to set up a state no button can
 * reach: an old run, a saved lens, an aged link. They all want the same
 * database, so the address is read in one place. Written out twice it drifts,
 * and a spec then talks to a database nobody else is using.
 */
export async function inDatabase<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    connectionString:
      process.env.DATABASE_URL ?? "postgres://ushabti:ushabti@localhost:5435/ushabti",
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export function unique(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export type Account = { email: string; password: string; name: string };

export async function register(page: Page, name = "Test Person"): Promise<Account> {
  const email = `${unique("user")}@example.com`;
  const password = "ushabti-secret";
  await page.goto("/register");
  await page.getByPlaceholder("Ada Lovelace").fill(name);
  await page.getByPlaceholder("you@example.com").fill(email);
  await page.getByLabel("Your password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/projects");
  return { email, password, name };
}

export async function signIn(page: Page, account: Account) {
  await page.goto("/login");
  await page.getByPlaceholder("you@example.com").fill(account.email);
  await page.getByLabel("Your password").fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/projects");
}

export async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/projects/new");
  const input = page.getByPlaceholder("Project name");
  await input.fill(name);
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/p\/[0-9a-f-]{36}/);
  /* By a column and not by the words: a phone draws only one, and its name
     twice, once on the column and once on its pill above. Backlog is on
     screen at every width: a phone opens on the first column that is not
     folded, and a new board starts with Later folded. */
  await expect(column(page, "Backlog")).toBeVisible();
  return page.url().split("/p/")[1].split("?")[0];
}

/** Settings is a rail of pages now, so a test says which one it wants. */
export async function gotoSettings(
  page: Page,
  projectId: string,
  section:
    | "properties"
    | "types"
    | "card"
    | "views"
    | "people"
    | "webhooks"
    | "import"
    | "project" = "properties",
) {
  await page.goto(`/p/${projectId}/settings/${section}`);
  await settled(page);
}

/** A reload of a Settings page, with the same wait as `gotoSettings`. */
export async function reloadSettings(page: Page) {
  await page.reload();
  await settled(page);
}

/**
 * Waits until React has put every streamed part of the page in its place.
 * For a moment after the load it holds the server's copy of a part in a
 * `<div hidden id="S:1">` beside the live one, so a locator finds two boxes
 * where a person sees one. React reveals them in a batch, after `load`.
 */
export async function settled(page: Page) {
  await expect(page.locator('div[hidden][id^="S:"]')).toHaveCount(0);
}

/**
 * Waits for a box to belong to React. A fill before that lands in the page
 * and nowhere else, so the blur that follows has nothing to save. A busy
 * machine hydrates late enough for a test to get there first.
 */
export async function hydrated(box: Locator) {
  await expect
    .poll(() => box.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactFiber"))))
    .toBe(true);
}

/**
 * The next letter to `to`. Every spec shares the one test SMTP port, and the
 * files around a mail spec run at the same time and send mail of their own, so
 * a mail spec reads only the letters to its own address.
 */
export async function letterTo(mail: SmtpReceiver, to: string) {
  for (;;) {
    const letter = await mail.next(45_000);
    if (letter.to.includes(to)) return letter;
  }
}

/** A destructive control asks in its own row before it does anything. */
export async function confirmDelete(page: Page, label = /^Yes, /) {
  await page.getByRole("button", { name: label }).click();
}

/** The board column whose header carries this name. */
export function column(page: Page, name: string) {
  return page.getByTestId("column").filter({
    has: page.getByTestId("column-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
  });
}

export function card(page: Page, title: string) {
  return page.getByTestId("card").filter({ hasText: title });
}

/** The pill of one column in the strip a phone board draws above its column. */
export function columnPill(page: Page, name: string) {
  return page.getByRole("button", { name: `Show the column ${name}` });
}

/**
 * Puts a column on screen.
 *
 * A board wider than 560 px draws every column, so there is no pill and there
 * is nothing to do. A phone draws one, and the column has to be the one on
 * screen before anything in it can be pressed.
 */
export async function showColumn(page: Page, name: string) {
  const pill = columnPill(page, name);
  if (await pill.isVisible()) await pill.click();
  await expect(column(page, name)).toBeVisible();
}

export async function addTask(page: Page, columnName: string, title: string) {
  await showColumn(page, columnName);
  await page
    .getByRole("button", { name: `Add a task to ${columnName}` })
    .first()
    .click();
  const input = page.getByPlaceholder("What needs doing?");
  await input.fill(title);
  await input.press("Enter");
  await expect(card(page, title).first()).toBeVisible();
}

/**
 * Adds a rule: pick the property, then say what about it. Picking the property
 * on its own writes nothing, which is the point of the two steps.
 *
 * A rule added here is this person's own, so it lands on their lens. Nobody
 * else's board moves until somebody presses "Save for everyone".
 */
export async function addFilter(page: Page, property: string, value: string) {
  await page.getByTestId("filter-button").click();
  const search = page.getByTestId("filter-search");
  await search.fill(property);
  await search.press("Enter");

  const box = page.getByTestId("filter-box");
  await box.fill(value);
  await settles(page, /\/api\/views\/[0-9a-f-]+\/lens$/, () => box.press("Enter"));
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("filter-menu")).toHaveCount(0);
}

/** Puts the rules this person added on the view, for everybody. */
export async function putFilterOnView(page: Page) {
  await settles(page, /\/api\/views\/[0-9a-f-]+\/lens\/promote$/, () =>
    page.getByTestId("filter-promote").click(),
  );
  await expect(page.getByTestId("filter-promote")).toHaveCount(0);
}

/* ------------------------------------------------------------------ */
/* A list view                                                         */
/* ------------------------------------------------------------------ */

/** The two chips that say what a new view shows. A view may share their name. */
export function viewKind(page: Page, kind: "Board" | "List") {
  return page
    .getByRole("group", { name: "What the new view shows" })
    .getByRole("button", { name: kind, exact: true });
}

/** Makes a list view from the `+` in the view strip and switches to it. */
export async function addListView(page: Page, name: string) {
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByLabel("Name of the new view").fill(name);
  await viewKind(page, "List").click();
  await page.getByRole("button", { name: "Create view" }).click();
  await expect(page.getByTestId("list-view")).toBeVisible();
}

/** The list row whose title carries these words. */
export function listRow(page: Page, title: string) {
  return page.getByTestId("list-row").filter({ hasText: title });
}

/**
 * The heading of a list column, which is also the button that orders it. It is
 * found by its name and not by its whole text, because a sorted heading grows
 * an arrow.
 */
export function listHead(page: Page, name: string) {
  return page.getByTestId("list-head-cell").filter({
    has: page.getByTestId("list-head-name").filter({ hasText: new RegExp(`^${name}$`, "i") }),
  });
}

/**
 * The titles of the list, top to bottom. Scoped to the rows themselves: the
 * drag overlay draws a row of its own and would otherwise join the answer.
 */
export async function listOrder(page: Page): Promise<string[]> {
  return page.getByTestId("list-row").getByTestId("list-row-title").allInnerTexts();
}

/**
 * dnd-kit listens to pointer events and needs real movement, so the drag runs
 * as a sequence of small steps rather than one jump.
 */
export async function dragCard(
  page: Page,
  title: string,
  target: { x: number; y: number },
  /**
   * What the drop is expected to write. A card carried across a column writes
   * its value instead of a rank, and a card put back inside a sorted column
   * writes nothing at all — so a test can say what it is waiting for, and
   * `null` says there is nothing to wait for.
   */
  wrote: RegExp | null = /\/api\/tasks\/[0-9a-f-]+\/move$/,
) {
  const source = card(page, title).first();
  const box = await source.boundingBox();
  if (!box) throw new Error(`No card called ${title}`);

  const from = { x: box.x + box.width / 2, y: box.y + 18 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 5 });

  const steps = 22;
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      from.x + ((target.x - from.x) * i) / steps,
      from.y + ((target.y - from.y) * i) / steps,
    );
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the pointer moves at a hand's pace, so the drag sees each step
    if (i % 6 === 0) await page.waitForTimeout(24);
  }
  // eslint-disable-next-line playwright/no-wait-for-timeout -- a drag has an animation, and nothing says the card stopped
  await page.waitForTimeout(140);

  // The board updates the moment the card is dropped, so a test that reloads
  // straight afterwards can outrun the write. Wait for the server to answer.
  if (wrote) await settles(page, wrote, () => page.mouse.up());
  else await page.mouse.up();
  // eslint-disable-next-line playwright/no-wait-for-timeout -- a drag has an animation, and nothing says the card stopped
  await page.waitForTimeout(220);
}

/**
 * Asks a board for an order, from the Sort button beside Filter.
 *
 * The same press twice turns the order around and a third gives the board its
 * own order back, exactly as a list heading does.
 */
export async function sortBoard(page: Page, columnName: string) {
  await page.getByTestId("sort-button").click();
  // Not by its whole name: the row of the order that is on says which way it
  // runs, and every row carries the tick that says whether it is the one.
  // The order is this person's own, so it lands on their lens.
  await settles(page, /\/api\/views\/[0-9a-f-]+\/lens$/, () =>
    page.getByTestId("sort-menu").getByRole("option", { name: columnName }).click(),
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("sort-menu")).toHaveCount(0);
}

/** The titles of one column's cards, top to bottom. */
export async function columnOrder(page: Page, columnName: string): Promise<string[]> {
  /* By the words in the page and not by what is drawn: a card off screen is
     skipped in layout (USH-655), and `innerText` reads a skipped card as
     empty. */
  const titles = await column(page, columnName).getByTestId("card-title").allTextContents();
  return titles.map((t) => t.trim());
}

/**
 * Runs `action` and waits for the write it starts to come back ok.
 *
 * A write that never comes, or that answers an error, fails the test here:
 * a broken drag or save must not let the spec go on to check that nothing
 * moved. A caller that means to be refused passes `{ refused: true }` and says
 * why beside the call. A caller that means no write at all does not call this;
 * it proves the quiet with `holdsStill`.
 */
export async function settles(
  page: Page,
  url: RegExp,
  action: () => Promise<void>,
  { refused = false }: { refused?: boolean } = {},
) {
  const timeout = 15_000;
  const response = page
    .waitForResponse((r) => url.test(new URL(r.url()).pathname) && r.request().method() !== "GET", {
      timeout,
    })
    .catch(() => {
      throw new Error(`No write to ${url} came back within ${timeout / 1000} s`);
    });
  const [answer] = await Promise.all([response, action()]);
  const said = `${answer.request().method()} ${new URL(answer.url()).pathname} answered ${answer.status()}`;
  if (refused) expect(answer.ok(), `${said}, and it should have been refused`).toBe(false);
  else expect(answer.ok(), said).toBe(true);
}

/**
 * Proves that something does not happen: reads `read` again and again for
 * `ms` and fails the moment it differs from the first reading.
 *
 * An absence has no event to wait for, so this is the one honest fixed wait:
 * a board that must not move is watched for a window, never slept through.
 * It hands back the reading, which held the whole time.
 */
export async function holdsStill<T>(page: Page, read: () => Promise<T>, ms = 1_000): Promise<T> {
  const first = await read();
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // eslint-disable-next-line playwright/no-wait-for-timeout -- an absence has no event; this is the one window that watches for it
    await page.waitForTimeout(100);
    expect((await read()) as unknown, "it should not have changed").toEqual(first);
  }
  return first;
}

export async function centreOf(page: Page, columnName: string) {
  const box = await column(page, columnName).boundingBox();
  if (!box) throw new Error(`No column called ${columnName}`);
  return { x: box.x + box.width / 2, y: box.y + 140 };
}

/** The settings card that belongs to one property. */
export function propertyBox(page: Page, propertyName: string) {
  return page.getByTestId("property-box").filter({
    has: page.getByLabel(`Name of the ${propertyName} property`),
  });
}

/**
 * How close the nearest drawn thing in a settings card comes to the card's
 * left or right edge. Only what draws counts: an element with no element
 * inside it, or with words of its own. A row's own box spans the card on
 * purpose, and a pixel-wide live region is not seen.
 */
export async function edgeRoom(box: Locator): Promise<number> {
  return box.evaluate((root) => {
    const edge = root.getBoundingClientRect();
    let left = Infinity;
    let right = Infinity;
    for (const el of root.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      const words = [...el.childNodes].some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== "",
      );
      if (el.children.length > 0 && !words) continue;
      left = Math.min(left, r.left - edge.left);
      right = Math.min(right, edge.right - r.right);
    }
    if (left === Infinity) throw new Error("The card draws nothing");
    return Math.min(left, right);
  });
}

/**
 * How far `line` starts from the words of the property's name in `box`: the
 * name box draws its words inside its own padding.
 */
export async function fromName(box: Locator, line: Locator): Promise<number> {
  const name = await box
    .locator('input[aria-label^="Name of the "][aria-label$=" property"]')
    .evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        el.getBoundingClientRect().left +
        parseFloat(style.paddingLeft) +
        parseFloat(style.borderLeftWidth)
      );
    });
  const at = await line.boundingBox();
  return at ? Math.abs(at.x - name) : Infinity;
}

/** Runs `action` and waits until the value it writes has reached the server. */
export async function saved(page: Page, action: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        /\/api\/(tasks|checklist|comments|options|properties|views)|\/card-view/.test(r.url()) &&
        r.request().method() !== "GET",
    ),
    action(),
  ]);
  expect(response.ok()).toBeTruthy();
}

/**
 * Moves a run back in time.
 *
 * The board closes a run that reports nothing for half an hour, and calls one
 * quiet after six minutes. A test cannot wait that long and must not be able
 * to shorten the rule, because the rule is the thing under test. So it moves
 * the clock the run carries instead, which is what a killed agent looks like
 * from the outside: a row nobody wrote again.
 *
 * A run whose last report said when the next one is due carries that moment
 * too, so it moves by the same amount. A step that asked for forty-five
 * minutes and was reported forty minutes ago has five minutes left.
 */
export async function backdateRun(runId: string, minutes: number): Promise<void> {
  await inDatabase(async (client) => {
    await client.query(
      `update agent_runs
          set updated_at    = now() - ($2 || ' minutes')::interval,
              beat_at       = now() - ($2 || ' minutes')::interval,
              report_due_at = report_due_at - ($2 || ' minutes')::interval
        where id = $1`,
      [runId, String(minutes)],
    );
  });
}

/**
 * The lens row of a view as it is stored, or null when there is none.
 *
 * The board reads a lens afresh before it hands it out, so the answer cannot
 * say what was written down. This asks the table, which is the only way to see
 * that the write did its own reading rather than saving a rule whole.
 *
 * A project made by a test has one person in it, so the view says enough.
 */
export async function savedLens(viewId: string): Promise<{ rules: unknown[] } | null> {
  return inDatabase(async (client) => {
    const { rows } = await client.query<{ filters: { rules: unknown[] } }>(
      "select filters from view_lenses where view_id = $1",
      [viewId],
    );
    return rows[0]?.filters ?? null;
  });
}

/**
 * Drags one element onto another, then waits for the write to come back.
 *
 * dnd-kit listens to pointer events and needs real movement, so this walks
 * there in small steps, exactly as `dragCard` does. The mouse presses only what
 * the window shows, and a box measured below the fold is pressed on nothing,
 * so the handle is scrolled into view before either box is measured.
 */
export async function dragOnto(page: Page, handle: Locator, target: Locator, wrote: RegExp) {
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Nothing to drag, or nowhere to drop it.");

  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 6, start.y + 6, { steps: 4 });

  const steps = 20;
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      start.x + ((end.x - start.x) * i) / steps,
      start.y + ((end.y - start.y) * i) / steps,
    );
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the pointer moves at a hand's pace, so the drag sees each step
    if (i % 5 === 0) await page.waitForTimeout(24);
  }
  // eslint-disable-next-line playwright/no-wait-for-timeout -- a drag has an animation, and nothing says the card stopped
  await page.waitForTimeout(140);
  await settles(page, wrote, () => page.mouse.up());
  // eslint-disable-next-line playwright/no-wait-for-timeout -- a drag has an animation, and nothing says the card stopped
  await page.waitForTimeout(220);
}

/** The names of the views in the strip, left to right. */
export async function viewOrder(page: Page): Promise<string[]> {
  return (await page.getByTestId("view-pill").allInnerTexts()).map((t) => t.trim().toUpperCase());
}

/** The names of the views on the settings page, top to bottom. */
export async function viewRowOrder(page: Page): Promise<string[]> {
  return page
    .locator('input[aria-label^="Name of the view"]')
    .evaluateAll((boxes) => boxes.map((b) => (b as HTMLInputElement).value.toUpperCase()));
}

/**
 * The names of the properties on the settings page, top to bottom.
 *
 * The label ends in "property", which the option boxes in the same card do
 * not, so this reads the rows and never their options.
 */
export async function propertyRowOrder(page: Page): Promise<string[]> {
  return page
    .locator('input[aria-label$=" property"]')
    .evaluateAll((boxes) => boxes.map((b) => (b as HTMLInputElement).value));
}

/* ------------------------------------------------------------------ */
/* A phone                                                             */
/* ------------------------------------------------------------------ */

/*
 * Three pull requests in a row moved a page at phone width, and each one was
 * checked by a screenshot somebody looked at once. These measure it instead:
 * the page holds still sideways, and a finger has something to press.
 */

/** How far the page can be pushed sideways. A phone has nowhere to push it. */
export async function overflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return Math.max(doc.scrollWidth - doc.clientWidth, 0);
  });
}

/**
 * How far anything on the board's top bar reaches past the bar's own padding.
 *
 * `overflow()` cannot see this one. The shell hides its overflow, so a bar
 * that is too long is clipped in silence rather than scrolled, and the page
 * answers 0 while a name sits off the side. Every box inside the bar is
 * measured, not only the bar's own children: a button wider than the item
 * holding it is off the bar just the same.
 */
export async function pastTheBar(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-testid="top-bar"]')!;
    const style = getComputedStyle(bar);
    const box = bar.getBoundingClientRect();
    const left = box.left + parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.paddingRight);
    let past = 0;
    for (const el of bar.querySelectorAll("*")) {
      const at = el.getBoundingClientRect();
      if (at.width <= 0) continue;
      past = Math.max(past, at.right - right, left - at.left);
    }
    return Math.max(Math.round(past), 0);
  });
}

/** A finger needs 24 px each way, whatever a mouse would settle for. */
export async function forAFinger(targets: Locator, count: number) {
  await expect(targets).toHaveCount(count);
  for (const target of await targets.all()) {
    const label = await target.getAttribute("aria-label");
    const box = await target.boundingBox();
    expect(box, `${label} is not on the screen`).not.toBeNull();
    expect(box!.width, `${label} is ${box!.width} px wide`).toBeGreaterThanOrEqual(24);
    expect(box!.height, `${label} is ${box!.height} px tall`).toBeGreaterThanOrEqual(24);
  }
}

/**
 * The description's box. It is the live editor now, and a textarea before
 * it; the specs ask for it here, so they read the same either way.
 */
export function descriptionBox(page: Page): Locator {
  return page.getByTestId("live-editor").or(page.getByPlaceholder("Write in markdown…"));
}

/** Puts these words in a box in place of what it held, as `fill` does for a textarea. */
export async function fillBox(box: Locator, text: string) {
  if ((await box.evaluate((el) => el.tagName)) === "TEXTAREA") return box.fill(text);
  await box.focus();
  await box.press("ControlOrMeta+a");
  if (text === "") await box.press("Backspace");
  else await box.page().keyboard.insertText(text);
  await expect.poll(() => boxValue(box)).toBe(text);
}

/**
 * The words a box holds, as they will be saved. A live box draws them
 * rendered, so its text on screen is not its value; the editor's own state
 * is, reached through the node CodeMirror ties it to.
 */
export async function boxValue(box: Locator): Promise<string> {
  return box.evaluate((el) => {
    if (el instanceof HTMLTextAreaElement) return el.value;
    const tile = (el as unknown as { cmTile?: { root?: { view?: unknown } } }).cmTile;
    const view = tile?.root?.view as { state: { doc: { toString(): string } } } | undefined;
    if (!view) throw new Error("This box is neither a textarea nor a CodeMirror editor.");
    return view.state.doc.toString();
  });
}

/** Waits until a box holds these words, as `toHaveValue` does for a textarea. */
export async function expectBoxValue(box: Locator, want: string | RegExp) {
  if (typeof want === "string") await expect.poll(() => boxValue(box)).toBe(want);
  else await expect.poll(() => boxValue(box)).toMatch(want);
}

/**
 * Picks an option of a settings `Select` by its words, as a person does: open
 * it, click the row. It stands where `selectOption` stood on the native one.
 */
export async function choose(select: Locator, label: string): Promise<void> {
  const list = await select.getAttribute("aria-controls");
  await select.click();
  await select
    .page()
    .locator(`[id="${list}"]`)
    .getByRole("option", { name: label, exact: true })
    .click();
}

/** The words of every option of a settings `Select`, read with it open. */
export async function optionsOf(select: Locator): Promise<string[]> {
  const list = await select.getAttribute("aria-controls");
  await select.click();
  const words = await select.page().locator(`[id="${list}"]`).getByRole("option").allInnerTexts();
  await select.press("Escape");
  return words.map((w) => w.replace("✓", "").trim());
}

/**
 * How a column header holds its own box, measured. The name gives way before
 * anything else, so a header that grows can leave it a few pixels wide and
 * still pass a test that only looks for the words. Every box in the header
 * counts, as in `pastTheBar`: a button past the column's edge is clipped by
 * the column in silence.
 */
export async function headerRoom(
  header: Locator,
): Promise<{ past: number; nameCut: number; nameWidth: number }> {
  return header.evaluate((el) => {
    const head = el.querySelector('[class*="colHead"]') ?? el;
    const edge = (el.closest('[data-testid="column"]') ?? el).getBoundingClientRect().right;
    const name = head.querySelector('[data-testid="column-name"]') as HTMLElement;
    let past = 0;
    for (const child of head.querySelectorAll("*")) {
      const at = child.getBoundingClientRect();
      if (at.width > 0) past = Math.max(past, at.right - edge);
    }
    return {
      past: Math.max(Math.round(past), 0),
      nameCut: name.scrollWidth - name.clientWidth,
      nameWidth: Math.round(name.getBoundingClientRect().width),
    };
  });
}

/**
 * Puts somebody with an account in a project as a person does: the owner
 * invites the email, and the guest opens the link signed in and says yes.
 * `invite.spec.ts` walks the same through the screens.
 */
export async function addMember(
  owner: Page,
  projectId: string,
  guest: Page,
  email: string,
  role: "member" | "admin" = "member",
) {
  const res = await owner.request.post(`/api/projects/${projectId}/members`, {
    data: { email, role },
  });
  expect(res.status()).toBe(201);
  const { link } = (await res.json()) as { link: string };
  const accepted = await guest.request.post("/api/invites/accept", {
    data: { token: link.split("/invite/")[1] },
  });
  expect(accepted.status()).toBe(200);
}

/** Waits for the animations of the page, or under one element, that end. A
    pulse is infinite, so its `finished` never settles and is left out, and a
    cancelled animation rejects its `finished`, which is no failure here. */
export async function animationsEnd(target: Page | Locator) {
  const under = (el: Element | null) =>
    Promise.all(
      (el ? el.getAnimations({ subtree: true }) : document.getAnimations())
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ).then(() => undefined);
  if ("goto" in target) await target.evaluate(under, null);
  else await target.evaluate(under);
}

/**
 * Makes an agent on the project and a token for it, through the API, as the
 * person `page` is signed in as. Only agents.spec.ts walks the screen for it.
 */
export async function makeAgent(
  page: Page,
  projectId: string,
  name: string,
): Promise<{ id: string; token: string }> {
  const made = await page.request.post(`/api/projects/${projectId}/agents`, { data: { name } });
  expect(made.ok()).toBeTruthy();
  const { agent } = (await made.json()) as { agent: { id: string } };
  const minted = await page.request.post(`/api/projects/${projectId}/agents/${agent.id}/tokens`, {
    data: {},
  });
  expect(minted.ok()).toBeTruthy();
  const { secret } = (await minted.json()) as { secret: string };
  expect(secret).toMatch(/^ush_/);
  return { id: agent.id, token: secret };
}

/** The token of a new agent on the project. */
export async function connectAgent(page: Page, projectId: string, name: string): Promise<string> {
  return (await makeAgent(page, projectId, name)).token;
}

/**
 * The calls an agent makes with its token. The limiter counts a bad token per
 * address, the address is what `x-forwarded-for` says, so each token takes an
 * address of its own and a few runs in a row never meet the limit.
 */
export function agentApi(request: APIRequestContext, token: string) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "x-forwarded-for": unique("198.51.100"),
  };
  return {
    headers,
    get: (path: string) => request.get(path, { headers }),
    post: (path: string, data: unknown = {}) => request.post(path, { headers, data }),
    patch: (path: string, data: unknown = {}) => request.patch(path, { headers, data }),
    put: (path: string, data: unknown = {}) => request.put(path, { headers, data }),
    del: (path: string) => request.delete(path, { headers }),
  };
}
