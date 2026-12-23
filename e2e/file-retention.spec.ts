import { expect, test } from "@playwright/test";
import { createProject, reloadSettings, gotoSettings, hydrated, register, unique } from "./helpers";

/*
 * How long an archived task keeps each kind of file, in Settings → Project →
 * Files. The throwaway server has a bucket, so attachments are on. Who may
 * change it is `file-retention-route.test.ts`; this walks the screen and
 * reads back what the server kept.
 */
test.describe("File retention", () => {
  test("the owner sets the days for videos and deletes images, and both are kept", async ({
    page,
  }, testInfo) => {
    await register(page, "Retention Owner");
    const projectId = await createProject(page, unique("Retention"));
    await gotoSettings(page, projectId, "project");

    const files = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Files" }) });
    const videoDays = files.getByLabel("Days videos are kept after the task is archived");
    await expect(videoDays).toHaveValue("30");
    await expect(files.getByRole("combobox", { name: "Images: keep or delete" })).toHaveAttribute(
      "data-value",
      "keep",
    );
    await expect(
      files.getByRole("combobox", { name: "Other files: keep or delete" }),
    ).toHaveAttribute("data-value", "keep");

    await hydrated(videoDays);
    const saved = (fn: () => Promise<void>) =>
      Promise.all([
        page.waitForResponse(
          (r) => r.url().endsWith(`/api/projects/${projectId}`) && r.request().method() === "PATCH",
        ),
        fn(),
      ]);
    await saved(async () => {
      await videoDays.fill("90");
      await videoDays.blur();
    });
    await saved(async () => {
      await files.getByRole("combobox", { name: "Images: keep or delete" }).click();
      await page.getByRole("option", { name: "Delete after" }).click();
    });
    await expect(files.getByLabel("Days images are kept after the task is archived")).toHaveValue(
      "30",
    );

    await reloadSettings(page);
    await expect(videoDays).toHaveValue("90");
    await expect(files.getByLabel("Days images are kept after the task is archived")).toHaveValue(
      "30",
    );
    await files.screenshot({ path: testInfo.outputPath("seen-file-retention.png") });
  });
});
