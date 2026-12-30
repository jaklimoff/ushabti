import { expect } from "@playwright/test";
import {
  createProject,
  reloadSettings,
  gotoSettings,
  hydrated,
  register,
  test,
  unique,
} from "./helpers";

/*
 * Two tabs of one admin on Settings. A box shows what is saved now, so the
 * tab that typed nothing writes nothing back, and a save from an old text of
 * the agent rules is refused with both texts on screen.
 */

test.describe("A box in Settings and another tab", () => {
  test("agent rules changed in another tab show at once, and an old base is refused", async ({
    page,
    context,
  }, testInfo) => {
    await register(page, "Two Tabs");
    const projectId = await createProject(page, unique("Stale"));
    const url = `/api/projects/${projectId}`;
    const other = await context.newPage();
    await gotoSettings(page, projectId, "people");
    await gotoSettings(other, projectId, "people");
    const mine = page.getByLabel("Agent rules", { exact: true }).filter({ visible: true });
    const theirs = other.getByLabel("Agent rules", { exact: true }).filter({ visible: true });
    /* The router can keep a hidden copy of a page, so only the box on
       screen counts. */
    await hydrated(mine);
    await hydrated(theirs);

    // The other tab adds a rule; this untouched box shows it at once.
    await theirs.fill("Done means merged.");
    await theirs.blur();
    await expect(mine).toHaveValue("Done means merged.");

    // This tab types, and the other saves again before it leaves the box.
    await mine.fill("Done means merged. Ask before you estimate.");
    await theirs.fill("Done means merged and deployed.");
    const refused = page.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().endsWith(url),
    );
    const saved = other.waitForResponse(
      (r) => r.request().method() === "PATCH" && r.url().endsWith(url),
    );
    await theirs.blur();
    expect((await saved).ok()).toBe(true);
    await mine.blur();
    expect((await refused).status()).toBe(409);

    await expect(page.getByTestId("changed-theirs")).toHaveText("Done means merged and deployed.");
    await expect(page.getByTestId("changed-mine")).toHaveText(
      "Done means merged. Ask before you estimate.",
    );
    await page.screenshot({ path: testInfo.outputPath("seen-rules-changed.png"), fullPage: true });

    // Nothing was written over the other admin's rules.
    const read = await page.request.get(`${url}/agent-rules`);
    expect((await read.json()).rules.text).toBe("Done means merged and deployed.");
  });

  test("a view renamed in another tab keeps its new name after somebody walks through its box", async ({
    page,
    context,
  }, testInfo) => {
    await register(page, "Walker");
    const projectId = await createProject(page, unique("Walk"));
    const made = await page.request.post(`/api/projects/${projectId}/views`, {
      data: { name: "Night shift", kind: "list" },
    });
    expect(made.status()).toBe(201);
    const viewId = ((await made.json()) as { view: { id: string } }).view.id;

    await gotoSettings(page, projectId, "views");
    const old = page.getByLabel("Name of the view Night shift").filter({ visible: true });
    await hydrated(old);

    // Another tab renames it.
    const other = await context.newPage();
    const renamed = await other.request.patch(`/api/views/${viewId}`, {
      data: { name: "Day shift" },
    });
    expect(renamed.ok()).toBe(true);
    const box = page.getByLabel("Name of the view Day shift").filter({ visible: true });
    await expect(box).toHaveValue("Day shift");

    // Walking through the box writes nothing back.
    let patches = 0;
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().endsWith(`/api/views/${viewId}`)) patches++;
    });
    await box.click();
    await page.keyboard.press("Tab");
    await expect(box).not.toBeFocused();
    await page.screenshot({ path: testInfo.outputPath("seen-view-walked.png"), fullPage: true });

    /* What the server holds is the proof: a write the blur sent lands
       before the read the reload makes. */
    await reloadSettings(page);
    await expect(
      page.getByLabel("Name of the view Day shift").filter({ visible: true }),
    ).toHaveValue("Day shift");
    expect(patches).toBe(0);
  });
});
