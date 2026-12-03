import { expect, test, type Page } from "@playwright/test";
import { addMember, createProject, register, unique } from "./helpers";

/**
 * A mention reaches the person it names: the sidebar counts it, the Inbox
 * draws it above the line, and opening the page moves the line. The rules of
 * the read and the cursor are inbox-route.test.ts.
 */
test.describe("The Inbox", () => {
  test("a mention arrives, is counted, sits above the line and opens its task", async ({
    page,
    browser,
  }, testInfo) => {
    await register(page, "Owen Owner");
    const projectId = await createProject(page, unique("Inbox"));

    const guest = await (await browser.newContext()).newPage();
    const reader = unique("Ida");
    const account = await register(guest, reader);
    await addMember(page, projectId, guest, account.email);

    const made = async (title: string) => {
      const res = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
      expect(res.ok()).toBeTruthy();
      return (await res.json()).task as { id: string; key: string };
    };
    const mention = async (taskId: string, words: string) => {
      const res = await page.request.post(`/api/tasks/${taskId}/comments`, {
        data: { body: `@${reader} ${words}` },
      });
      expect(res.ok()).toBeTruthy();
    };
    const count = (on: Page) => on.getByTestId("sidebar-inbox-count");
    const rows = guest.getByTestId("inbox-row");

    /* One project and nothing in the Inbox: no sidebar yet. A mention
       brings it, with the count, live on the tab's one stream. */
    await guest.goto("/projects");
    await expect(guest.getByTestId("sidebar-inbox")).toHaveCount(0);
    const first = await made("First mention");
    await mention(first.id, "please look at **this**");
    await expect(count(guest)).toHaveText("1");

    /* The first look: everything is new, and opening it moves the cursor. */
    await guest.getByTestId("sidebar-inbox").first().click();
    await guest.waitForURL("**/inbox");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("mentioned you");
    await expect(rows.first()).toContainText("please look at this");
    await expect(rows.first()).toContainText(first.key);
    await expect(guest.getByTestId("inbox-new")).toHaveText("1 new");
    await expect(count(guest)).toHaveCount(0);

    /* Away from the page, a second mention is counted again, right on a fresh paint. */
    await guest.goto("/projects");
    const second = await made("Second mention");
    await mention(second.id, "and this one");
    await expect(count(guest)).toHaveText("1");
    await guest.reload();
    await expect(count(guest)).toHaveText("1");

    /* The line sits under the new row, and stays put while a third arrives above it. */
    await guest.getByTestId("sidebar-inbox").first().click();
    await guest.waitForURL("**/inbox");
    await expect(rows).toHaveCount(2);
    const line = guest.getByTestId("inbox-line");
    await expect(line).toContainText("You last looked");
    await expect(guest.getByTestId("inbox-new")).toHaveText("1 new");
    await expect(count(guest)).toHaveCount(0);

    const third = await made("Third mention");
    await mention(third.id, "a third");
    await expect(rows).toHaveCount(3);
    const order = guest.locator("[data-testid=inbox-row], [data-testid=inbox-line]");
    await expect(order.nth(0)).toContainText(third.key);
    await expect(order.nth(1)).toContainText(second.key);
    await expect(order.nth(2)).toHaveAttribute("data-testid", "inbox-line");
    await expect(order.nth(3)).toContainText(first.key);
    await expect(guest.getByTestId("inbox-new")).toHaveText("2 new");
    await expect(count(guest)).toHaveCount(0);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox.png") });

    /* Read again, nothing is new, and the line leads the list. */
    await guest.reload();
    await expect(order.first()).toHaveAttribute("data-testid", "inbox-line");
    await expect(line).toContainText("Nothing new since you last looked");
    await expect(guest.getByTestId("inbox-new")).toHaveCount(0);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-nothing-new.png") });

    /* A row opens its task on its board. */
    await rows.filter({ hasText: third.key }).click();
    await guest.waitForURL(new RegExp(`/p/${projectId}\\?task=${third.key}`));
    await expect(guest.getByTestId("task-panel")).toBeVisible();
    await expect(guest.getByTestId("task-panel")).toContainText("Third mention");
  });
});
