import { expect, test, type Page } from "@playwright/test";
import { boxValue, card, createProject, fillBox, register, unique } from "./helpers";

/**
 * Read mode is the person's: a lock in the description's head draws the
 * words as the page does, so no stray key changes them and a link opens. It
 * holds for every task in the tab and through a reload, and a new tab starts
 * with the box open.
 */

const MARKED = "input parameter is undefined or null";
const DOMPURIFY = "uponSanitizeElement";

async function made(page: Page, projectId: string, data: Record<string, unknown>) {
  const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { description: "", values: {}, ...data },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).task as { id: string; key: string };
}

test("the lock holds the description still, on every task and through a reload", async ({
  page,
  context,
}, testInfo) => {
  await register(page, "Ada Lovelace");
  const projectId = await createProject(page, unique("Read mode"));
  const second = await made(page, projectId, { title: "The second one" });
  await made(page, projectId, { title: "Read me" });
  await made(page, projectId, { title: "Nothing written" });

  await page.goto(`/p/${projectId}`);
  await card(page, "Read me").click();
  const editor = page.getByTestId("live-editor");
  await expect(editor).toBeVisible();

  // The lock has a name and says whether it is pressed.
  const lock = page.getByRole("button", { name: "Read mode" });
  await expect(lock).toHaveAttribute("aria-pressed", "false");

  // Words typed and not yet saved are saved by the lock.
  const words = `## Plan\n\nShip the **first** part, after ${second.key}.`;
  await fillBox(editor, words);
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().includes("/api/tasks/"),
  );
  await lock.click();
  expect((await saved).ok()).toBe(true);
  await expect(lock).toHaveAttribute("aria-pressed", "true");

  // The lock sits right after the label, the word beside it, and the head's right end is empty.
  const head = page.getByText("Description", { exact: true });
  const word = page.getByTestId("read-mode-word");
  await expect(word).toHaveText("Read mode");
  const [label, lockBox, wordBox] = await Promise.all([
    head.boundingBox(),
    lock.boundingBox(),
    word.boundingBox(),
  ]);
  expect(lockBox!.x - (label!.x + label!.width)).toBeLessThan(16);
  expect(lockBox!.x).toBeGreaterThan(label!.x);
  expect(wordBox!.x).toBeGreaterThan(lockBox!.x + lockBox!.width - 1);
  expect(wordBox!.x - (lockBox!.x + lockBox!.width)).toBeLessThan(16);

  // Locked, the words are the page's Markdown, with no editor in them.
  const read = page.getByTestId("description-read");
  await expect(read.getByTestId("markdown")).toHaveAttribute("data-rendered", "true");
  await expect(read.locator("h2")).toHaveText("Plan");
  await expect(read.locator("strong")).toHaveText("first");
  await expect(editor).toHaveCount(0);
  await expect(read.locator("[contenteditable], textarea, input")).toHaveCount(0);

  // A stray click and stray keys change nothing, and the click says why.
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH") writes.push(r.url());
  });
  await read.locator("strong").click();
  await expect(read).not.toBeFocused();
  await page.keyboard.type("oops");
  await page.keyboard.press("Backspace");
  await expect(read.locator("strong")).toHaveText("first");
  const said = page.getByRole("status").filter({ hasText: "Read mode is on" });
  await expect(said).toHaveText(/Read mode is on, so this can.t be edited\.\s*Edit/);
  await expect(said).toHaveCSS("opacity", "1");
  await expect(said).toHaveCSS("animation-name", /.+/);
  const strip = (await said.boundingBox())!;
  const below = (await read.boundingBox())!;
  expect(strip.y + strip.height).toBeLessThanOrEqual(below.y + 1);
  await expect(said.getByRole("button", { name: "Edit" }).locator("svg")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("seen-read-mode-said.png") });

  // Escape on the strip takes it away and leaves the panel open.
  await said.getByRole("button", { name: "Edit" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("read-mode-said")).toHaveCount(0);
  await expect(page.getByTestId("task-title")).toHaveText("Read me");

  // Pressing the lock takes it away too.
  await read.locator("strong").click();
  await expect(page.getByTestId("read-mode-said")).toBeVisible();
  await lock.click();
  await expect(page.getByTestId("read-mode-said")).toHaveCount(0);
  await expect(page.getByTestId("read-mode-word")).toHaveCount(0);
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await read.locator("strong").click();
  await expect(page.getByTestId("read-mode-said")).toBeVisible();

  // A reload keeps it.
  await page.reload();
  await expect(page.getByRole("button", { name: "Read mode" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("description-read").locator("strong")).toHaveText("first");
  await expect(page.getByTestId("live-editor")).toHaveCount(0);

  // A link in the words opens on a click: here the key of another task, which reads locked too.
  // The strip a stray press drew does not follow it there.
  await page.getByTestId("description-read").locator("strong").click();
  await expect(page.getByTestId("read-mode-said")).toBeVisible();
  await page.getByTestId("description-read").getByRole("link", { name: second.key }).click();
  await expect(page.getByTestId("task-title")).toHaveText("The second one");
  await expect(page.getByRole("button", { name: "Read mode" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("description-read")).toBeVisible();
  await expect(page.getByTestId("read-mode-said")).toHaveCount(0);

  // An empty description stays empty and quiet.
  await page.keyboard.press("Escape");
  await card(page, "Nothing written").click();
  await expect(page.getByTestId("task-title")).toHaveText("Nothing written");
  const empty = page.getByTestId("description-read");
  await expect(empty).toHaveText("");
  await expect(page.getByText("Add a description…")).toHaveCount(0);
  expect(writes).toHaveLength(0);

  // Edit unlocks, with the caret in the box.
  await empty.click();
  await page.getByTestId("read-mode-said").getByRole("button", { name: "Edit" }).click();
  const box = page.getByTestId("live-editor");
  await expect(box).toBeFocused();
  await page.keyboard.type("Typed after Edit.");
  await expect.poll(() => boxValue(box)).toBe("Typed after Edit.");
  await expect(page.getByRole("button", { name: "Read mode" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  // Open, the save hint holds the right end of the head, away from the lock.
  const hint = page.getByTitle("Written in Markdown");
  const [lockOpen, hintBox] = await Promise.all([
    page.getByRole("button", { name: "Read mode" }).boundingBox(),
    hint.boundingBox(),
  ]);
  expect(hintBox!.x - (lockOpen!.x + lockOpen!.width)).toBeGreaterThan(100);
  await page.screenshot({ path: testInfo.outputPath("seen-read-mode-edit.png") });

  // A new tab starts unlocked, and its first load carries neither marked nor DOMPurify.
  await page.getByRole("button", { name: "Read mode" }).click();
  const other = await context.newPage();
  const scripts: Promise<string>[] = [];
  other.on("response", (res) => {
    if (res.request().resourceType() === "script") scripts.push(res.text().catch(() => ""));
  });
  await other.goto(`/p/${projectId}`);
  await expect(card(other, "Read me")).toBeVisible();
  await other.waitForLoadState("load");
  const first = await Promise.all(scripts);
  expect(first.length).toBeGreaterThan(0);
  expect(first.filter((b) => b.includes(MARKED))).toHaveLength(0);
  expect(first.filter((b) => b.includes(DOMPURIFY))).toHaveLength(0);
  await card(other, "Read me").click();
  await expect(other.getByRole("button", { name: "Read mode" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(other.getByTestId("live-editor")).toBeVisible();
});

test("locked, the first load still carries neither marked nor DOMPurify", async ({ page }) => {
  await register(page);
  const projectId = await createProject(page, unique("Read mode light"));
  await made(page, projectId, { title: "Light", description: "Some **words**." });
  await page.addInitScript(() => sessionStorage.setItem("ushabti.readMode", "1"));
  const scripts: Promise<string>[] = [];
  page.on("response", (res) => {
    if (res.request().resourceType() === "script") scripts.push(res.text().catch(() => ""));
  });
  await page.goto(`/p/${projectId}`);
  await expect(card(page, "Light")).toBeVisible();
  await page.waitForLoadState("load");
  const first = await Promise.all(scripts);
  expect(first.filter((b) => b.includes(MARKED))).toHaveLength(0);
  expect(first.filter((b) => b.includes(DOMPURIFY))).toHaveLength(0);
  await card(page, "Light").click();
  await expect(page.getByTestId("description-read").locator("strong")).toHaveText("words");
});
