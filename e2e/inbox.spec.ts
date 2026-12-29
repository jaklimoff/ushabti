import { expect, type Page } from "@playwright/test";
import {
  addMember,
  agentApi,
  choose,
  connectAgent,
  createProject,
  hydrated,
  optionsOf,
  overflow,
  register,
  signIn,
  test,
  unique,
} from "./helpers";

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

  test("a person follows a task from its menu, and unfollows it from the Inbox", async ({
    page,
    browser,
  }, testInfo) => {
    await register(page, "Olga Owner");
    const projectId = await createProject(page, unique("Follow"));
    const guest = await (await browser.newContext()).newPage();
    const account = await register(guest, unique("Fern"));
    await addMember(page, projectId, guest, account.email);

    const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title: "Watch this" },
    });
    const made = (await res.json()).task as { id: string; key: string };
    const say = async (body: string) =>
      expect(
        (await page.request.post(`/api/tasks/${made.id}/comments`, { data: { body } })).ok(),
      ).toBeTruthy();
    await say("Before anybody followed");

    /* The menu offers Follow on a task nobody named them on, and Unfollow after. */
    await guest.goto(`/p/${projectId}?task=${made.key}`);
    const panel = guest.getByTestId("task-panel");
    await expect(panel).toContainText("Watch this");
    const item = guest.getByTestId("follow-task");
    /* The page has just loaded: a click before React holds the button opens nothing. */
    await hydrated(panel.getByRole("button", { name: "Task menu" }));
    await panel.getByRole("button", { name: "Task menu" }).click();
    await expect(item).toHaveText("Follow");
    await item.click();
    await expect(item).toHaveCount(0);
    await panel.getByRole("button", { name: "Task menu" }).click();
    await expect(item).toHaveText("Unfollow");
    await guest.screenshot({ path: testInfo.outputPath("seen-panel-unfollow.png") });
    await guest.keyboard.press("Escape");

    /* Only a comment after the follow arrives, and it says why. */
    await say("After the follow");
    await guest.goto("/inbox");
    const rows = guest.getByTestId("inbox-row");
    await expect(rows).toHaveCount(1);
    const row = rows.first();
    await expect(row).toContainText("After the follow");
    await expect(row.getByTestId("inbox-more")).toHaveCount(0);
    await expect(row.getByTestId("inbox-why")).toHaveText("You follow this");

    /* Unfollow shows on hover and on focus, in room the row already kept. */
    const button = guest.getByTestId("inbox-follow");
    await expect(button).toHaveText("Unfollow");
    await guest.mouse.move(0, 0);
    await expect(button).toHaveCSS("opacity", "0");
    const resting = await row.boundingBox();
    const why = await row.getByTestId("inbox-why").boundingBox();
    await row.hover();
    await expect(button).toHaveCSS("opacity", "1");
    expect(await row.boundingBox()).toEqual(resting);
    expect(await row.getByTestId("inbox-why").boundingBox()).toEqual(why);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-unfollow-hover.png") });
    await guest.mouse.move(0, 0);
    await row.focus();
    await guest.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("opacity", "1");

    /* Unfollow: the row says so, with Follow in the same place, and no toast. */
    await guest.keyboard.press("Enter");
    await expect(row.getByTestId("inbox-why")).toHaveText("Unfollowed");
    await expect(button).toHaveText("Follow");
    await guest.mouse.move(0, 0);
    await expect(button).toHaveCSS("opacity", "1");
    expect(await row.boundingBox()).toEqual(resting);
    await expect(guest.getByRole("status").filter({ hasText: /follow/i })).toHaveCount(0);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-unfollowed.png") });

    /* A new comment no longer reaches them; the row already there stays. */
    await say("Nobody hears this");
    const read = async () =>
      (
        (await (await guest.request.get("/api/inbox")).json()) as {
          rows: { more: number; following: boolean }[];
        }
      ).rows;
    expect(await read()).toMatchObject([{ more: 0, following: false }]);
    await expect(row).toContainText("Unfollowed");

    /* Follow puts it back. */
    await button.click();
    await expect(button).toHaveText("Unfollow");
    await expect(row.getByTestId("inbox-why")).toHaveText("You follow this");
    expect(await read()).toMatchObject([{ following: true }]);
    await say("Heard again");
    await expect.poll(async () => (await read())[0]?.more).toBe(1);
  });

  test("the chips, the project and who acted narrow the Inbox and its count, and stick", async ({
    page,
    browser,
  }, testInfo) => {
    await register(page, "Otto Owner");
    const roadmap = unique("Roadmap");
    const docs = unique("Docs");
    const roadmapId = await createProject(page, roadmap);
    const docsId = await createProject(page, docs);
    const guest = await (await browser.newContext()).newPage();
    const reader = unique("Rhea");
    const account = await register(guest, reader);
    await addMember(page, roadmapId, guest, account.email);
    await addMember(page, docsId, guest, account.email);

    const made = async (projectId: string, title: string) => {
      const res = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
      expect(res.ok()).toBeTruthy();
      return (await res.json()).task as { id: string; key: string };
    };
    const say = async (taskId: string, body: string) =>
      expect(
        (await page.request.post(`/api/tasks/${taskId}/comments`, { data: { body } })).ok(),
      ).toBeTruthy();
    const board = await (await page.request.get(`/api/projects/${roadmapId}/board`)).json();
    const assignee = (board.properties as { id: string; type: string }[]).find(
      (x) => x.type === "person",
    )!;
    const me = (board.members as { id: string; name: string }[]).find((m) => m.name === reader)!;

    const mentioned = await made(roadmapId, "Mentioned here");
    await say(mentioned.id, `@${reader} look`);
    const set = await made(roadmapId, "Set on it");
    const value = await page.request.put(`/api/tasks/${set.id}/values/${assignee.id}`, {
      data: { value: me.id },
    });
    expect(value.ok()).toBeTruthy();
    const followed = await made(roadmapId, "Talked about");
    await say(followed.id, `@${reader} first`);
    await say(followed.id, "a plain comment after");
    const elsewhere = await made(docsId, "Over in docs");
    await say(elsewhere.id, `@${reader} in docs`);

    await guest.goto("/inbox");
    const rows = guest.getByTestId("inbox-row");
    const kind = (k: string) => guest.getByTestId(`inbox-kind-${k}`);
    const picker = guest.getByRole("combobox", { name: "Project", exact: true });
    const who = guest.getByTestId("inbox-who");
    const said = guest.getByTestId("inbox-narrowed");
    const count = guest.getByTestId("sidebar-inbox-count");

    /* No chip pressed: every kind shows, and nothing says it narrows. */
    for (const k of ["mention", "assigned", "comment", "ask"]) {
      await expect(kind(k)).toHaveAttribute("aria-pressed", "false");
    }
    await expect(rows).toHaveCount(4);
    await expect(said).toHaveCount(0);
    await expect(guest.getByRole("button", { name: "Save" })).toHaveCount(0);
    /* Home order: a project joined later leads, as on Home. */
    expect(await optionsOf(picker)).toEqual(["All projects", docs, roadmap]);

    /* Mentions: the comment after the mention is not counted in its row. */
    await kind("mention").click();
    await expect(kind("mention")).toHaveAttribute("aria-pressed", "true");
    await expect(said).toHaveText("Mentions only");
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: followed.key })).toContainText("mentioned you");
    await expect(rows.filter({ hasText: followed.key }).getByTestId("inbox-more")).toHaveCount(0);
    await kind("assigned").click();
    await expect(said).toHaveText("Mentions and Assigned to me only");
    await expect(rows).toHaveCount(4);
    await expect(rows.filter({ hasText: set.key })).toContainText("to you");

    /* The project and who acted narrow with the chips. */
    await choose(picker, docs);
    await expect(said).toHaveText(`Mentions and Assigned to me only, in ${docs}`);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(elsewhere.key);
    await who.getByRole("button", { name: "People" }).click();
    await expect(said).toHaveText(`Mentions and Assigned to me only, by people, in ${docs}`);
    await expect(rows).toHaveCount(1);
    await who.getByRole("button", { name: "Agents" }).click();
    await expect(who.getByRole("button", { name: "Agents" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(guest.getByText("Nothing here under this choice.")).toBeVisible();
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-choice-empty.png") });
    await who.getByRole("button", { name: "People" }).click();
    await expect(rows).toHaveCount(1);
    await expect(who.getByRole("button", { name: "Agents" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await guest.mouse.move(0, 0);
    /* The control is the shared one, and it reads as it did on the board's CSS. */
    await expect(who.getByRole("button", { name: "People" })).toHaveCSS(
      "background-color",
      "rgba(255, 255, 255, 0.055)",
    );
    await expect(who.getByRole("button", { name: "Everyone" })).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await expect(who.getByRole("button", { name: "Everyone" })).toHaveCSS("height", "24px");
    await who.screenshot({ path: testInfo.outputPath("seen-inbox-who.png") });
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-choice.png") });

    /* It survives a reload, and a second browser signed in as the same person. */
    await guest.reload();
    await expect(said).toHaveText(`Mentions and Assigned to me only, by people, in ${docs}`);
    await expect(kind("mention")).toHaveAttribute("aria-pressed", "true");
    await expect(kind("comment")).toHaveAttribute("aria-pressed", "false");
    await expect(picker).toHaveAttribute("data-value", docsId);
    await expect(rows).toHaveCount(1);
    const other = await (await browser.newContext()).newPage();
    await signIn(other, account);
    await other.goto("/inbox");
    await expect(other.getByTestId("inbox-narrowed")).toHaveText(
      `Mentions and Assigned to me only, by people, in ${docs}`,
    );
    await expect(other.getByTestId("inbox-row")).toHaveCount(1);
    /* An open Inbox moves the cursor, so it closes before the count is read. */
    await other.context().close();

    /* The count follows the choice: a mention on the roadmap is not counted,
       one in Docs is. */
    await guest.goto("/projects");
    const hidden = await made(roadmapId, "Hidden by the choice");
    await say(hidden.id, `@${reader} you narrowed me away`);
    const shown = await made(docsId, "Shown by the choice");
    await say(shown.id, `@${reader} but not me`);
    await expect(count).toHaveText("1");

    /* Opening the page passes the hidden line too: after Show everything it
       sits below the line, and only the shown one is new. */
    await guest.getByTestId("sidebar-inbox").first().click();
    await guest.waitForURL("**/inbox");
    await expect(rows).toHaveCount(2);
    await expect(guest.getByTestId("inbox-new")).toHaveText("1 new");
    await expect(count).toHaveCount(0);
    await guest.getByTestId("inbox-show-everything").click();
    await expect(said).toHaveCount(0);
    for (const k of ["mention", "assigned"]) {
      await expect(kind(k)).toHaveAttribute("aria-pressed", "false");
    }
    await expect(picker).toHaveText(/All projects/);
    await expect(who.getByRole("button", { name: "Everyone" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(rows).toHaveCount(6);
    const order = guest.locator("[data-testid=inbox-row], [data-testid=inbox-line]");
    await expect(order.first()).toHaveAttribute("data-testid", "inbox-line");
    await expect(rows.filter({ hasText: hidden.key })).not.toHaveAttribute("data-new", "true");
    await expect(guest.getByTestId("inbox-new")).toHaveCount(0);
    await expect(count).toHaveCount(0);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-everything.png") });
  });

  test("questions that wait stand on top, whatever came after or is hidden, until they are answered", async ({
    page,
    browser,
    request,
  }, testInfo) => {
    await register(page, "Ola Owner");
    const docs = unique("Docs");
    const projectId = await createProject(page, unique("Harbour"));
    const docsId = await createProject(page, docs);
    const guest = await (await browser.newContext()).newPage();
    const reader = unique("Wen");
    const account = await register(guest, reader);
    await addMember(page, projectId, guest, account.email);
    await addMember(page, docsId, guest, account.email);
    const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
    const assignee = (board.properties as { id: string; type: string }[]).find(
      (x) => x.type === "person",
    )!;
    const me = (board.members as { id: string; name: string }[]).find((m) => m.name === reader)!;
    const bot = agentApi(request, await connectAgent(page, projectId, "Asker"));

    const made = async (title: string) => {
      const res = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
      expect(res.ok()).toBeTruthy();
      return (await res.json()).task as { id: string; key: string };
    };
    const say = async (taskId: string, body: string) =>
      expect(
        (await page.request.post(`/api/tasks/${taskId}/comments`, { data: { body } })).ok(),
      ).toBeTruthy();
    const asks = async (title: string, step: string) => {
      const task = await made(title);
      const set = await page.request.put(`/api/tasks/${task.id}/values/${assignee.id}`, {
        data: { value: me.id },
      });
      expect(set.ok()).toBeTruthy();
      const started = await bot.post(`/api/tasks/${task.id}/run`, { goal: title });
      const run = (await started.json()).run.id as string;
      expect((await bot.patch(`/api/runs/${run}`, { status: "waiting", step })).ok()).toBeTruthy();
      return { ...task, run };
    };

    /* Each title is forty characters or a little more, as a phone must show. */
    const seen = await made("Rename the export button on the settings");
    await say(seen.id, `@${reader} an old one`);
    const older = await asks("Payments fail when the card has no expiry", "Which queue?");
    const newer = await asks("Move the nightly import to the new region", "Which region?");
    await say(older.id, "A comment after the question");
    const talked = await made("Live updates stop after the laptop sleeps");
    await say(talked.id, `@${reader} first`);
    await say(talked.id, "and a plain comment, newer than both questions");

    await guest.goto("/inbox");
    const group = guest.getByTestId("inbox-waiting").getByTestId("inbox-row");
    const list = guest.getByTestId("inbox-rows").getByTestId("inbox-row");
    const count = guest.getByTestId("sidebar-inbox-count");
    const line = guest.getByTestId("inbox-line");
    await expect(guest.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
    await expect(group).toHaveCount(2);
    await expect(group.nth(0)).toContainText(older.key);
    await expect(group.nth(0)).toContainText("Which queue?");
    await expect(group.nth(1)).toContainText(newer.key);
    await expect(list).toHaveCount(2);
    await expect(list.nth(0)).toContainText(talked.key);
    await expect(list.nth(1)).toContainText(seen.key);

    /* The look passed the group too, and the line stays under the heading. */
    await expect(count).toHaveCount(0);
    await say(talked.id, "one more");
    await guest.reload();
    await expect(line).toHaveCount(1);
    await expect(guest.getByTestId("inbox-rows").getByTestId("inbox-line")).toHaveCount(1);
    const order = guest.locator("[data-testid=inbox-row], [data-testid=inbox-line]");
    await expect(order.nth(0)).toContainText(older.key);
    await expect(order.nth(1)).toContainText(newer.key);
    await expect(order.nth(2)).toContainText(talked.key);
    await expect(order.nth(3)).toContainText("You last looked");
    await expect(count).toHaveCount(0);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-waiting.png") });

    /* A phone: each title is whole, and nothing is wider than the page. */
    await guest.setViewportSize({ width: 390, height: 844 });
    for (const title of [
      "Payments fail when the card has no expiry",
      "Move the nightly import to the new region",
      "Live updates stop after the laptop sleeps",
      "Rename the export button on the settings",
    ]) {
      const words = guest.getByText(title, { exact: true });
      await expect(words).toBeVisible();
      expect(
        await words.evaluate((el) => el.scrollWidth - el.clientWidth),
        title,
      ).toBeLessThanOrEqual(0);
    }
    expect(await overflow(guest)).toBeLessThanOrEqual(0);
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-phone.png") });
    await guest.setViewportSize({ width: 1440, height: 900 });

    /* Neither a kind nor another project hides a question. */
    await guest.getByTestId("inbox-kind-mention").click();
    await expect(guest.getByTestId("inbox-narrowed")).toHaveText("Mentions only");
    await expect(list).toHaveCount(2);
    await expect(group).toHaveCount(2);
    await choose(guest.getByRole("combobox", { name: "Project", exact: true }), docs);
    await expect(guest.getByText("Nothing here under this choice.")).toBeVisible();
    await expect(group).toHaveCount(2);
    await guest.getByTestId("inbox-show-everything").click();
    await expect(list).toHaveCount(2);

    /* Answered from its row, the question goes to its own place in the list. */
    await group.nth(0).click();
    const box = guest.getByTestId("comment-box");
    await expect(box).toBeFocused();
    await guest.keyboard.type("The fast one.");
    await guest.keyboard.press("ControlOrMeta+Enter");
    await expect(guest.getByTestId("comment").filter({ hasText: "The fast one." })).toBeVisible();
    await bot.patch(`/api/runs/${older.run}`, { status: "running", step: "On it" });
    await guest.goto("/inbox");
    await expect(group).toHaveCount(1);
    await expect(group).toContainText(newer.key);
    await expect(list).toHaveCount(3);

    /* The last one goes while the page is open, and the heading with it. */
    await bot.patch(`/api/runs/${newer.run}`, { status: "running", step: "On it" });
    await expect(group).toHaveCount(0);
    await expect(guest.getByRole("heading", { name: "Waiting for you" })).toHaveCount(0);
    await expect(list).toHaveCount(4);
    await expect(list.filter({ hasText: newer.key })).toContainText("asked you");
    await expect(list.filter({ hasText: older.key })).toContainText("A comment after the question");
  });

  test("a comment around a block of code shows its sentences, and a longer name is nobody's", async ({
    page,
    browser,
  }, testInfo) => {
    await register(page, "Owen Owner");
    const projectId = await createProject(page, unique("Code"));
    const guest = await (await browser.newContext()).newPage();
    const reader = unique("Ян");
    const account = await register(guest, reader);
    await addMember(page, projectId, guest, account.email);

    const made = async (title: string) => {
      const res = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
      expect(res.ok()).toBeTruthy();
      return (await res.json()).task as { id: string; key: string };
    };
    const comment = async (taskId: string, body: string) => {
      const res = await page.request.post(`/api/tasks/${taskId}/comments`, { data: { body } });
      expect(res.ok()).toBeTruthy();
    };

    /* A name with one more letter of the same alphabet names somebody else. */
    const longer = await made("Not for the reader");
    await comment(longer.id, `@${reader}а please look`);
    const code = await made("Code in a comment");
    await comment(
      code.id,
      `It breaks here:\n\n\`\`\`ts\nconst first = 1;\nconst second = 2;\n\`\`\`\n\n@${reader}, can you look?`,
    );

    await guest.goto("/inbox");
    const rows = guest.getByTestId("inbox-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(code.key);
    await expect(rows.first()).toContainText(`@${reader}, can you look?`);
    await expect(rows.first()).not.toContainText("const");
    await guest.screenshot({ path: testInfo.outputPath("seen-inbox-code.png") });
  });
});
