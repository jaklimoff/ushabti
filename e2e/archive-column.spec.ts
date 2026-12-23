import { expect, test, type Page } from "@playwright/test";
import { addMember, card, column as named, createProject, register, unique } from "./helpers";

/**
 * Archiving a column takes every card the board draws in it: the question
 * names a count, and the count comes true. The server reads which column a
 * card is in by the board's own rule, `drawnColumnId`.
 */

type Board = {
  properties: { id: string; name: string; type: string; options: { id: string; name: string }[] }[];
  views: { id: string; isDefault: boolean }[];
  members: { id: string; name: string }[];
};

/* A column's name is read as a pattern, and "(left)" holds two of its signs. */
function column(page: Page, name: string) {
  return named(page, name.replace(/[()]/g, "\\$&"));
}

async function readBoard(page: Page, projectId: string): Promise<Board> {
  return (await page.request.get(`/api/projects/${projectId}/board`)).json();
}

async function groupBy(page: Page, projectId: string, propertyId: string) {
  const main = (await readBoard(page, projectId)).views.find((v) => v.isDefault)!;
  const res = await page.request.patch(`/api/views/${main.id}`, {
    data: { groupById: propertyId },
  });
  expect(res.ok()).toBeTruthy();
}

async function addTaskWith(page: Page, projectId: string, title: string, values: object) {
  const res = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title, values },
  });
  expect(res.ok()).toBeTruthy();
}

/** Asks to archive the column, checks the count it names, and says yes. */
async function archiveColumn(page: Page, name: string, count: number) {
  const head = column(page, name);
  await head.getByTestId("column-archive").click();
  await expect(page.getByTestId("column-confirm")).toContainText(
    `Archive ${count} tasks in ${name}?`,
  );
  const answer = page.waitForResponse((res) => res.url().endsWith("/archive"));
  await page.getByRole("button", { name: "Yes, archive" }).click();
  const res = await answer;
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ archived: count });
}

test("archiving the column of somebody who left archives their cards", async ({
  page,
  browser,
}, testInfo) => {
  await register(page, "Owner Person");
  const projectId = await createProject(page, unique("Former column"));

  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  const account = await register(guest, "Gone Person");
  await addMember(page, projectId, guest, account.email);

  const made = await page.request.post(`/api/projects/${projectId}/properties`, {
    data: { name: "Owner", type: "person" },
  });
  expect(made.ok()).toBeTruthy();
  const board = await readBoard(page, projectId);
  const owner = board.properties.find((p) => p.name === "Owner")!;
  const gone = board.members.find((m) => m.name === "Gone Person")!;
  await addTaskWith(page, projectId, "Left behind one", { [owner.id]: gone.id });
  await addTaskWith(page, projectId, "Left behind two", { [owner.id]: gone.id });

  const left = await guest.request.delete(`/api/projects/${projectId}/members/${gone.id}`);
  expect(left.ok()).toBeTruthy();
  await guestContext.close();

  await groupBy(page, projectId, owner.id);
  await page.goto(`/p/${projectId}`);
  await expect(column(page, "Gone Person (left)").getByTestId("card")).toHaveCount(2);
  await archiveColumn(page, "Gone Person (left)", 2);

  await expect(card(page, "Left behind one")).toHaveCount(0);
  await expect(card(page, "Left behind two")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("seen-former-column-archived.png") });
});

test("archiving No open release takes a card that names a shipped release", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("No release"));

  const made = await page.request.post(`/api/projects/${projectId}/properties`, {
    data: { name: "Release", type: "select", options: ["R1", "R2"] },
  });
  expect(made.ok()).toBeTruthy();
  const release = (await readBoard(page, projectId)).properties.find((p) => p.name === "Release")!;
  const [r1] = release.options;
  expect(
    (await page.request.patch(`/api/properties/${release.id}`, { data: { dated: true } })).ok(),
  ).toBeTruthy();

  await addTaskWith(page, projectId, "Shipped but open", { [release.id]: r1.id });
  await addTaskWith(page, projectId, "In no release", {});

  /* Leave keeps the open card on R1, which then has no column. */
  expect(
    (
      await page.request.patch(`/api/options/${r1.id}`, {
        data: { targetAt: new Date().toISOString().slice(0, 10) },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (await page.request.post(`/api/options/${r1.id}/ship`, { data: { rest: "leave" } })).ok(),
  ).toBeTruthy();

  await groupBy(page, projectId, release.id);
  await page.goto(`/p/${projectId}`);
  const none = column(page, "No open release");
  await expect(none.getByTestId("card")).toHaveCount(2);
  await archiveColumn(page, "No open release", 2);

  await expect(card(page, "Shipped but open")).toHaveCount(0);
  await expect(card(page, "In no release")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("seen-no-release-archived.png") });
});
