import { expect } from "@playwright/test";
import { createProject, register, test, unique } from "./helpers";

/*
 * What a new board says, and where each of its three steps leads. Who sees
 * which step and when the box goes are `Board.test.tsx`.
 */
test("a new board leads to a task, a teammate and an agent", async ({ page }, testInfo) => {
  await register(page, "First Owner");
  const id = await createProject(page, unique("Fresh"));
  const box = page.getByTestId("first-steps");
  await expect(box).toContainText(
    "Each column is an option of Status. Every field on a task is yours to change in Settings.",
  );

  await box.getByRole("button", { name: "Add a task" }).click();
  await expect(page.getByPlaceholder("What needs doing?")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: testInfo.outputPath("seen-first-steps.png") });

  await box.getByRole("link", { name: "Invite a teammate" }).click();
  await expect(page).toHaveURL(`/p/${id}/settings/people`);
  await expect(page.getByLabel("Email of the new member")).toBeVisible();

  /* A short window, so the page has to go to the part by itself. */
  await page.goto(`/p/${id}`);
  await page.setViewportSize({ width: 1440, height: 480 });
  await box.getByRole("link", { name: "Connect an agent" }).click();
  await expect(page).toHaveURL(`/p/${id}/settings/people#agents`);
  await expect(page.getByLabel("Name of the new agent")).toBeInViewport();
  /* The heading too, and not under the bar that stays at the top. */
  const heading = page.getByRole("heading", { name: "Agents", exact: true });
  const bar = await page.getByRole("banner").first().boundingBox();
  await expect
    .poll(async () => (await heading.boundingBox())!.y)
    .toBeGreaterThanOrEqual(bar!.y + bar!.height);
  await expect(heading).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("seen-connect-an-agent.png") });
});
