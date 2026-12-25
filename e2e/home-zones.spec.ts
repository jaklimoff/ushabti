import { expect, test } from "@playwright/test";
import { addTask, createProject, inDatabase, register, unique } from "./helpers";

/*
 * Home and its charts open whatever zone a project uses. Postgres knows its
 * own list of zone names, and the image refuses some that Settings offers,
 * Europe/Kiev and Asia/Calcutta among them; one such project once took Home
 * down for all its members. This runs against the real image.
 */

test("Home opens with projects set to Europe/Kiev and Asia/Calcutta", async ({
  page,
}, testInfo) => {
  await register(page, "Zone Person");
  const names = [unique("Kyiv"), unique("India")];
  const zones = ["Europe/Kiev", "Asia/Calcutta"];
  for (const [i, name] of names.entries()) {
    const id = await createProject(page, name);
    await addTask(page, "Todo", `Something in ${zones[i]}`);
    const patched = await page.request.patch(`/api/projects/${id}`, {
      data: { timeZone: zones[i] },
    });
    expect(patched.ok()).toBe(true);
    const [option] = await inDatabase(async (db) => {
      const { rows } = await db.query<{ propertyId: string; optionId: string }>(
        `select p.id as "propertyId", o.id as "optionId"
           from properties p join property_options o on o.property_id = p.id
          where p.project_id = $1 and p.name = 'Status' and o.name = 'Todo'`,
        [id],
      );
      return rows;
    });
    const chart = await page.request.post("/api/charts", { data: { projectId: id, ...option } });
    expect(chart.ok()).toBe(true);
  }

  await page.goto("/projects");
  for (const name of names) {
    await expect(page.getByRole("link", { name }).first()).toBeVisible();
  }
  await expect(page.getByTestId("chart")).toHaveCount(2);
  await expect(page.getByTestId("project-activity").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("seen-home-zones.png") });
});
