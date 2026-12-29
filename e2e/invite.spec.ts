import { createHash } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import {
  createProject,
  gotoSettings,
  inDatabase,
  register,
  reloadSettings,
  test,
  unique,
  type Account,
} from "./helpers";

/**
 * An invite is a link. The email alone opens nothing, because nothing in
 * Ushabti proves that somebody owns an address; only the link the owner sent
 * there does. Sign-up closed is the server's environment, so that half is
 * `register.test.ts`.
 */

const DEAD = "This invite does not work any more.";

function freshEmail(prefix: string) {
  return `${unique(prefix).toLowerCase().replace(/\s+/g, "-")}@example.com`;
}

/** An owner on the People page of a project of their own. */
async function ownerOnPeople(page: Page, prefix: string) {
  const owner = await register(page, "Owner Person");
  const projectName = unique(prefix);
  const projectId = await createProject(page, projectName);
  await gotoSettings(page, projectId, "people");
  return { owner, projectId, projectName };
}

/** Adds somebody by email, and answers what the route said. */
async function add(page: Page, email: string) {
  const answer = page.waitForResponse(
    (res) => res.request().method() === "POST" && /\/members$/.test(new URL(res.url()).pathname),
  );
  await page.getByLabel("Email of the new member").fill(email);
  await page.getByRole("button", { name: "Add member" }).click();
  const res = await answer;
  return { status: res.status(), ...((await res.json()) as { link?: string; error?: string }) };
}

/* A dead link counts against the sign-up limit of the calling address, as a
   refused sign-up does, and every spec signs up from 127.0.0.1. An address of
   its own per test keeps these dead links out of everybody else's count. */
let address = "";

test.beforeEach(async ({ page }) => {
  address = unique("198.51.100");
  await page.setExtraHTTPHeaders({ "x-forwarded-for": address });
});

/** Somebody in a browser of their own. */
async function stranger(browser: Browser) {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address } });
  return { context, page: await context.newPage() };
}

async function signUpOn(page: Page, url: string, email: string | null, name: string) {
  await page.goto(url);
  // An invite opens on making an account, for every email, with no switch.
  await page.getByLabel("Your name").fill(name);
  if (email !== null) await page.getByLabel("Your email").fill(email);
  await page.getByLabel("Your password").fill("password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  // With a link it opens the project; without one, the list.
  await page.waitForURL(/\/(projects|p\/[\w-]+)$/);
}

test.describe("Invites", () => {
  test("the link lets its email in once, and the database keeps only its hash", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId, projectName } = await ownerOnPeople(page, "Invites");
    const email = freshEmail("guest");

    const invited = await add(page, email);
    expect(invited.status).toBe(201);
    const link = invited.link!;
    expect(link).toMatch(/\/invite\/ushi_[\w-]{43}$/);
    // The owner has the link on screen, to hand over by whatever channel.
    await expect(page.locator("code", { hasText: link })).toBeVisible();
    await expect(page.getByText("It works once, for 7 days.")).toBeVisible();
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    await expect(row.getByText("invited")).toBeVisible();
    // The invite wears the palette's grey, filled, with ink worked out from it.
    const face = row.locator("[data-face]");
    await expect(face).toHaveCSS("background-color", "rgb(139, 143, 152)");
    await expect(face).toHaveCSS("color", "rgb(246, 248, 250)");
    await face.screenshot({ path: testInfo.outputPath("seen-invite-face.png") });

    const token = link.split("/invite/")[1];
    const stored = await inDatabase(async (client) => {
      const { rows } = await client.query(
        "select row_to_json(i)::text as row, hash from project_invites i where project_id = $1 and email = $2",
        [projectId, email],
      );
      return rows[0] as { row: string; hash: string };
    });
    expect(stored.hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(stored.row).not.toContain(token);

    // A wrong address is refused before it is remembered.
    await page.getByLabel("Email of the new member").fill("not an address");
    await page.getByRole("button", { name: "Add member" }).click();
    await expect(page.getByText("That email address does not look correct.")).toBeVisible();

    const guest = await stranger(browser);
    await guest.page.goto(link);
    await expect(guest.page.getByRole("heading", { name: `Join ${projectName}` })).toBeVisible();
    await expect(guest.page.getByTestId("invite-tagline")).toHaveText(
      `Invited as ${email}. Your account opens ${projectName} at once.`,
    );
    await expect(guest.page.getByLabel("Your name")).toBeFocused();
    await expect(guest.page.getByRole("button", { name: "Create account and join" })).toBeVisible();
    await expect(guest.page.getByText("Have an account? Sign in instead")).toBeVisible();
    await expect(guest.page.getByLabel("Your email")).toHaveValue(email);
    await expect(guest.page.getByLabel("Your email")).not.toBeEditable();
    await guest.page.screenshot({ path: testInfo.outputPath("seen-invite-page.png") });
    await signUpOn(guest.page, link, null, "Guest Person");
    await expect(guest.page.getByTestId("board-crumb")).toHaveText(projectName);
    await guest.context.close();

    // The owner's page follows: the invite is a member now.
    await expect(row).toBeHidden();
    await expect(page.getByText("Guest Person")).toBeVisible();

    // The link is spent.
    const late = await stranger(browser);
    await late.page.goto(link);
    await expect(late.page.getByTestId("invite-dead")).toContainText(DEAD);
    await expect(late.page.getByLabel("Your password")).toHaveCount(0);
    await late.context.close();

    // An invite can be withdrawn, and the row asks first.
    const second = freshEmail("second");
    await add(page, second);
    const secondRow = page.getByTestId("invite-row").filter({ hasText: second });
    await expect(secondRow).toBeVisible();
    await secondRow.getByRole("button", { name: `Withdraw the invite for ${second}` }).click();
    await page.getByRole("button", { name: "Yes, withdraw" }).click();
    await expect(secondRow).toBeHidden();
  });

  test("an invite as an admin shows its role, and its person joins as an admin", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId, projectName } = await ownerOnPeople(page, "Invite admin");
    const email = freshEmail("admin");

    // The table reads Person and Role, and the owner's own row says "you".
    await expect(page.getByText("Person", { exact: true })).toBeVisible();
    await expect(page.getByText("You", { exact: true })).toBeVisible();

    await page.getByLabel("Role of the new member").click();
    await page.getByRole("option", { name: "Admin", exact: true }).click();
    const invited = await add(page, email);
    expect(invited.status).toBe(201);
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    await expect(row.getByText("Admin", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-members-table.png") });

    const guest = await stranger(browser);
    await signUpOn(guest.page, invited.link!, null, "Admin Person");
    await expect(guest.page.getByTestId("board-crumb")).toHaveText(projectName);
    await guest.context.close();

    // The owner's page follows: the invite is an admin now.
    await expect(row).toBeHidden();
    await expect(page.getByLabel("Role of Admin Person")).toContainText("Admin");
    const role = await inDatabase(async (client) => {
      const { rows } = await client.query(
        "select m.role from project_members m join users u on u.id = m.user_id where m.project_id = $1 and u.email = $2",
        [projectId, email],
      );
      return rows[0]?.role as string;
    });
    expect(role).toBe("admin");
  });

  test("an account made with an invited email but without the link joins nothing", async ({
    page,
    browser,
  }) => {
    const { projectId, projectName } = await ownerOnPeople(page, "Squatted");
    const email = freshEmail("squat");
    await add(page, email);

    const squatter = await stranger(browser);
    await signUpOn(squatter.page, "/register", email, "Not Them");
    await expect(squatter.page.getByText(projectName)).toHaveCount(0);
    const members = await inDatabase(async (client) => {
      const { rows } = await client.query(
        "select 1 from project_members m join users u on u.id = m.user_id where m.project_id = $1 and u.email = $2",
        [projectId, email],
      );
      return rows.length;
    });
    expect(members).toBe(0);
    await squatter.context.close();

    // The invite is still the owner's to withdraw; nothing was spent.
    await reloadSettings(page);
    await expect(page.getByTestId("invite-row").filter({ hasText: email })).toBeVisible();
  });

  test("a link older than 7 days is refused, and inviting again gives a new one", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId, projectName } = await ownerOnPeople(page, "Old invite");
    const email = freshEmail("late");
    const old = (await add(page, email)).link!;

    // A week and a minute ago.
    await inDatabase((client) =>
      client.query(
        `update project_invites set created_at = now() - interval '7 days 1 minute',
           expires_at = now() - interval '1 minute' where project_id = $1 and email = $2`,
        [projectId, email],
      ),
    );

    const them = await stranger(browser);
    await them.page.goto(old);
    await expect(them.page.getByTestId("invite-dead")).toHaveText(
      "This invite does not work any more. An invite works once, for 7 days. Ask the person who invited you for a new invite.",
    );
    // The way back to sign in is the same for every token, so it says nothing.
    await expect(them.page.getByRole("link", { name: "Back to sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    await them.page.screenshot({ path: testInfo.outputPath("seen-invite-dead.png") });

    await reloadSettings(page);
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    const expired = row.getByText("Link expired", { exact: true });
    await expect(expired).toBeVisible();
    // A tag is a word in the sans, and a state tag wears its status's colour.
    await expect(expired).toHaveCSS("text-transform", "none");
    await expect(expired).toHaveCSS("border-radius", "999px");
    await page.screenshot({ path: testInfo.outputPath("seen-invite-tags.png") });
    const again = await add(page, email);
    expect(again.status).toBe(201);
    expect(again.link).not.toBe(old);
    await expect(row.getByText("invited")).toBeVisible();

    // The old link stays dead; the new one opens the project.
    await them.page.goto(old);
    await expect(them.page.getByTestId("invite-dead")).toBeVisible();
    await signUpOn(them.page, again.link!, null, "Late Person");
    await expect(them.page.getByTestId("board-crumb")).toHaveText(projectName);
    await them.context.close();
  });

  test("an invite made before links opens nothing, and People invites the email again", async ({
    page,
    browser,
  }) => {
    const { owner, projectId, projectName } = await ownerOnPeople(page, "Legacy");
    const email = freshEmail("legacy");
    // The row an older release wrote: no hash, no expiry.
    await inDatabase((client) =>
      client.query(
        `insert into project_invites (project_id, email, invited_by)
           select $1, $2, id from users where email = $3`,
        [projectId, email, owner.email],
      ),
    );

    // Its email alone joins nothing.
    const squatter = await stranger(browser);
    await signUpOn(squatter.page, "/register", email, "Legacy Squatter");
    await expect(squatter.page.getByText(projectName)).toHaveCount(0);
    await squatter.context.close();
    await inDatabase((client) => client.query("delete from users where email = $1", [email]));

    await reloadSettings(page);
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    await expect(row.getByText("link expired")).toBeVisible();
    const again = await add(page, email);
    expect(again.status).toBe(201);
    await expect(row.getByText("invited")).toBeVisible();

    const them = await stranger(browser);
    await signUpOn(them.page, again.link!, null, "Legacy Person");
    await expect(them.page.getByTestId("board-crumb")).toHaveText(projectName);
    await them.context.close();
  });

  test("an account is invited as a new email is, and joins only from the link as itself", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId, projectName } = await ownerOnPeople(page, "Known");
    const guest = await stranger(browser);
    const account: Account = await register(guest.page, "Known Guest");

    // The answer has the same shape for an account and for a new email.
    const known = await add(page, account.email);
    const fresh = await add(page, freshEmail("fresh"));
    expect(known.status).toBe(201);
    expect(Object.keys(known).sort()).toEqual(Object.keys(fresh).sort());
    expect(JSON.stringify(known)).not.toContain("Known Guest");
    const row = page.getByTestId("invite-row").filter({ hasText: account.email });
    await expect(row.getByText("invited")).toBeVisible();

    // Not in yet: the project is not theirs to open.
    await guest.page.goto(`/p/${projectId}`);
    await expect(guest.page.getByText("This page is not here")).toBeVisible();

    // Signed in as the invited email, the link asks, and a press joins.
    await guest.page.goto(known.link!);
    await expect(guest.page.getByRole("heading", { name: `Join ${projectName}` })).toBeVisible();
    await expect(guest.page.getByTestId("invite-tagline")).toHaveText(
      `Invited as ${account.email}. You are signed in as that email.`,
    );
    await guest.page.screenshot({ path: testInfo.outputPath("seen-invite-join.png") });
    await guest.page.getByRole("button", { name: `Join ${projectName}` }).click();
    await guest.page.waitForURL(new RegExp(`/p/${projectId}$`));
    await expect(guest.page.getByTestId("live-dot")).toBeVisible();
    await guest.context.close();

    // The owner's page follows: the invite is a member now.
    await expect(row).toBeHidden();
    await expect(page.getByText("Known Guest")).toBeVisible();
  });

  test("an invite opened by another account joins nothing and says whom it is for", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId } = await ownerOnPeople(page, "Other account");
    const invited = await stranger(browser);
    const account = await register(invited.page, "Invited Person");
    await invited.context.close();
    const { link } = await add(page, account.email);

    const other = await stranger(browser);
    const otherAccount = await register(other.page, "Other Person");
    await other.page.goto(link!);
    await expect(other.page.getByTestId("invite-other")).toHaveText(
      `This invite is for ${account.email}. Sign in with that email to join. You are signed in as ${otherAccount.email}, so this account does not join.`,
    );
    await expect(other.page.getByRole("button", { name: /^Join / })).toHaveCount(0);
    await other.page.screenshot({ path: testInfo.outputPath("seen-invite-other.png") });
    // The button's route says the same to a hand-made press.
    const pressed = await other.page.request.post("/api/invites/accept", {
      data: { token: link!.split("/invite/")[1] },
    });
    expect(pressed.status()).toBe(403);
    await other.context.close();

    const joined = await inDatabase(async (client) => {
      const { rows } = await client.query(
        "select 1 from project_members m join users u on u.id = m.user_id where m.project_id = $1 and u.email = any($2)",
        [projectId, [account.email, otherAccount.email]],
      );
      return rows.length;
    });
    expect(joined).toBe(0);
    await reloadSettings(page);
    await expect(page.getByTestId("invite-row").filter({ hasText: account.email })).toBeVisible();
  });

  test("signed out, an account is offered sign in from the refused create, and joins from the link", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId, projectName } = await ownerOnPeople(page, "Sign in");
    const before = await stranger(browser);
    const account = await register(before.page, "Returning Person");
    await before.context.close();
    const { link } = await add(page, account.email);

    /* The inviter holds the link too, so the signed-out page must draw the
       same form for an email with an account and one without. */
    const nobody = freshEmail("nobody");
    const freshLink = (await add(page, nobody)).link!;
    const seen = async (url: string, email: string) => {
      const them = await stranger(browser);
      await them.page.goto(url);
      await expect(them.page.getByLabel("Your name")).toBeFocused();
      const form = {
        heading: await them.page.getByRole("heading").allInnerTexts(),
        tagline: (await them.page.getByTestId("invite-tagline").innerText()).replace(email, "@"),
        buttons: await them.page.getByRole("button").allInnerTexts(),
        boxes: await them.page.getByRole("textbox").count(),
        below: await them.page.getByText("Have an account?").innerText(),
        focus: await them.page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
      };
      await them.context.close();
      return form;
    };
    const registered = await seen(link!, account.email);
    expect(registered).toEqual(await seen(freshLink, nobody));
    expect(registered.buttons).toContain("Create account and join");
    expect(registered.focus).toBe("Your name");

    // On a phone, so the refused form is seen where it is narrowest.
    const guest = await stranger(browser);
    await guest.page.setViewportSize({ width: 390, height: 844 });
    await guest.page.goto(link!);
    await expect(guest.page.getByRole("heading", { name: `Join ${projectName}` })).toBeVisible();
    await guest.page.getByLabel("Your name").fill("Returning Person");
    await guest.page.getByLabel("Your password").fill(account.password);
    await guest.page.getByRole("button", { name: "Create account and join" }).click();

    const taken = guest.page.getByRole("alert").filter({ hasText: "already exists" });
    await expect(taken).toHaveText("An account with that email already exists. Sign in instead");
    const signIn = taken.getByRole("button", { name: "Sign in instead" });
    await expect(signIn).toBeFocused();
    // It wraps inside the card, and the page does not scroll sideways.
    const card = guest.page.locator("section", { has: guest.page.getByRole("heading") });
    const inside = (await card.boundingBox())!;
    for (const box of [(await taken.boundingBox())!, (await signIn.boundingBox())!]) {
      expect(box.x).toBeGreaterThanOrEqual(inside.x);
      expect(box.x + box.width).toBeLessThanOrEqual(inside.x + inside.width);
    }
    expect(
      await guest.page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await guest.page.screenshot({ path: testInfo.outputPath("seen-invite-taken-390.png") });

    // Enter goes on: the sign-in form, the error gone, the password kept and selected.
    await guest.page.keyboard.press("Enter");
    await expect(guest.page.getByRole("button", { name: "Sign in and join" })).toBeVisible();
    await expect(guest.page.getByTestId("invite-tagline")).toHaveText(
      `Invited as ${account.email}. Sign in to join ${projectName}.`,
    );
    await expect(guest.page.getByText("already exists")).toHaveCount(0);
    await expect(guest.page.getByLabel("Your name")).toHaveCount(0);
    const password = guest.page.getByLabel("Your password");
    await expect(password).toBeFocused();
    await expect(password).toHaveValue(account.password);
    expect(
      await password.evaluate((box: HTMLInputElement) => [box.selectionStart, box.selectionEnd]),
    ).toEqual([0, account.password.length]);
    await guest.page.screenshot({ path: testInfo.outputPath("seen-invite-sign-in.png") });

    // The refused create spent nothing: Enter signs in and joins from the same link.
    await guest.page.keyboard.press("Enter");
    await guest.page.waitForURL(new RegExp(`/p/${projectId}$`));
    await expect(guest.page.getByTestId("live-dot")).toBeVisible();
    await guest.context.close();
  });

  test("an email already a member is refused, and no invite is written", async ({ page }) => {
    const { owner, projectId } = await ownerOnPeople(page, "Already");
    const answer = await add(page, owner.email.toUpperCase());
    expect(answer.status).toBe(409);
    expect(answer.error).toBe("That person is already a member.");
    await expect(page.getByText("That person is already a member.")).toBeVisible();
    const invites = await inDatabase(async (client) => {
      const { rows } = await client.query("select 1 from project_invites where project_id = $1", [
        projectId,
      ]);
      return rows.length;
    });
    expect(invites).toBe(0);
  });

  test("removing an admin says how many of their invites stop, and their link is dead", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectId } = await ownerOnPeople(page, "Removed admin");
    await page.getByLabel("Role of the new member").click();
    await page.getByRole("option", { name: "Admin", exact: true }).click();
    const asAdmin = await add(page, freshEmail("admin"));
    const admin = await stranger(browser);
    await signUpOn(admin.page, asAdmin.link!, null, "Ada Admin");

    // The admin sends an invite of their own; the owner sends one too.
    const theirs = await admin.page.request.post(`/api/projects/${projectId}/members`, {
      data: { email: freshEmail("theirs"), role: "admin" },
    });
    expect(theirs.status()).toBe(201);
    const theirLink = ((await theirs.json()) as { link: string }).link;
    const mine = await add(page, freshEmail("mine"));
    await admin.context.close();

    await reloadSettings(page);
    await page.getByRole("button", { name: "Remove Ada Admin" }).click();
    await expect(page.getByText(/^Remove Ada Admin\?/)).toHaveText(
      "Remove Ada Admin? They lose the board; their tasks and comments stay. The invite they sent stops working.",
    );
    await page.screenshot({ path: testInfo.outputPath("seen-remove-invites.png") });
    await page.getByRole("button", { name: "Yes, remove" }).click();
    await expect(page.getByLabel("Role of Ada Admin")).toBeHidden();

    const them = await stranger(browser);
    await them.page.goto(theirLink);
    await expect(them.page.getByTestId("invite-dead")).toContainText(DEAD);
    await them.page.screenshot({ path: testInfo.outputPath("seen-removed-admin-link.png") });
    // The owner's own invite still opens the project.
    await them.page.goto(mine.link!);
    await expect(them.page.getByTestId("invite-dead")).toHaveCount(0);
    await expect(them.page.getByRole("button", { name: "Create account and join" })).toBeVisible();
    await them.context.close();
  });

  test("an invite sent while its sender is removed leaves no open invite", async ({
    page,
    browser,
  }) => {
    const { projectId } = await ownerOnPeople(page, "Race");
    await page.getByLabel("Role of the new member").click();
    await page.getByRole("option", { name: "Admin", exact: true }).click();
    const adminEmail = freshEmail("racer");
    const asAdmin = await add(page, adminEmail);
    const admin = await stranger(browser);
    await signUpOn(admin.page, asAdmin.link!, null, "Racing Admin");
    const adminId = await inDatabase(async (client) => {
      const { rows } = await client.query("select id from users where email = $1", [adminEmail]);
      return rows[0].id as string;
    });

    const [sent, removed] = await Promise.all([
      admin.page.request.post(`/api/projects/${projectId}/members`, {
        data: { email: freshEmail("late") },
      }),
      page.request.delete(`/api/projects/${projectId}/members/${adminId}`),
    ]);
    expect(removed.status()).toBe(200);
    expect([201, 403, 404]).toContain(sent.status());
    const open = await inDatabase(async (client) => {
      const { rows } = await client.query(
        "select 1 from project_invites where project_id = $1 and invited_by = $2 and expires_at > now()",
        [projectId, adminId],
      );
      return rows.length;
    });
    expect(open).toBe(0);
    await admin.context.close();
  });
});

/* USH-748. A lost link is made again on the invite's own row. The words of
   each case and the link that only opens here are `PeoplePanel.test.tsx`. */
test.describe("New link", () => {
  /** Presses New link on a row, says yes when it asks, and answers what the route said. */
  async function newLink(page: Page, email: string, asks: boolean) {
    const answer = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" && /\/invites\/[^/]+$/.test(new URL(res.url()).pathname),
    );
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    await row.getByRole("button", { name: `New link for ${email}` }).click();
    if (asks) {
      await expect(page.getByText(/The old link stops working\.$/)).toBeVisible();
      await page.getByRole("button", { name: "Yes, make a link" }).click();
    } else {
      await expect(page.getByRole("button", { name: "Yes, make a link" })).toHaveCount(0);
    }
    const res = await answer;
    expect(res.status()).toBe(201);
    return ((await res.json()) as { link: string }).link;
  }

  test("after a reload, an invited row asks, then shows a link that opens the project, and the old one is dead", async ({
    page,
    browser,
  }, testInfo) => {
    const { projectName } = await ownerOnPeople(page, "New link");
    const email = freshEmail("lost-link");
    const old = (await add(page, email)).link!;

    // The link of the add is gone with the reload; the row makes a new one.
    await reloadSettings(page);
    await expect(page.locator("code", { hasText: old })).toHaveCount(0);
    const fresh = await newLink(page, email, true);
    expect(fresh).not.toBe(old);
    expect(fresh).toMatch(/\/invite\/ushi_[\w-]{43}$/);

    const box = page.getByTestId("invite-link");
    await expect(box.locator("code", { hasText: fresh })).toBeVisible();
    await expect(
      box.getByText(/The old link does not work any more\. This one works once, for 7 days\.$/),
    ).toBeVisible();
    // The test server is on localhost, so the link says where it opens.
    await expect(
      box.getByText(
        "This link opens only on this computer: first give the board an address your team can reach.",
      ),
    ).toBeVisible();
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    await expect(row.getByText("Invited", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("seen-new-link-1440.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row.getByRole("button", { name: `New link for ${email}` })).toBeInViewport();
    await expect(row.getByText("Invited", { exact: true })).toBeInViewport();
    await box.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("seen-new-link-390.png") });
    await page.setViewportSize({ width: 1440, height: 900 });

    const them = await stranger(browser);
    await them.page.goto(old);
    await expect(them.page.getByTestId("invite-dead")).toContainText(DEAD);
    await signUpOn(them.page, fresh, null, "Found Person");
    await expect(them.page.getByTestId("board-crumb")).toHaveText(projectName);
    await them.context.close();
  });

  test("an expired invite gets a new link in one press, and its tag turns to Invited", async ({
    page,
  }) => {
    const { projectId } = await ownerOnPeople(page, "Expired link");
    const email = freshEmail("expired");
    await add(page, email);
    await inDatabase((client) =>
      client.query(
        `update project_invites set expires_at = now() - interval '1 minute'
           where project_id = $1 and email = $2`,
        [projectId, email],
      ),
    );

    await reloadSettings(page);
    const row = page.getByTestId("invite-row").filter({ hasText: email });
    await expect(row.getByText("Link expired", { exact: true })).toBeVisible();
    await newLink(page, email, false);
    await expect(row.getByText("Invited", { exact: true })).toBeVisible();
    await expect(row.getByText("Link expired", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("invite-link").locator("code")).toBeVisible();
  });
});
