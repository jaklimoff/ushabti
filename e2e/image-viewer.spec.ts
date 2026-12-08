import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";
import { png, upload } from "./images";

test("a click on an image opens it over the page, steps, zooms and closes", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Owner Person");
  const projectId = await createProject(page, unique("Viewer"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Has pictures" },
  });
  expect(made.ok()).toBeTruthy();
  const { task } = (await made.json()) as { task: { id: string; key: string } };

  const big = await upload(page.request, task.id, "big.png", png(2400, 1600, [200, 80, 60]));
  // CI sets a bucket, so a missing one there fails above rather than skips.
  // eslint-disable-next-line playwright/no-skipped-test -- no bucket, nothing to upload to
  test.skip(big === null, "This server has no bucket, so the viewer is not tested.");
  const said = (await upload(page.request, task.id, "said.png", png(40, 30, [60, 140, 200])))!;
  const strip = (await upload(page.request, task.id, "strip.png", png(30, 30, [90, 180, 90])))!;

  expect(
    (
      await page.request.patch(`/api/tasks/${task.id}`, {
        data: { description: `The big one:\n\n![big](/api/attachments/${big})\n\nThe end.` },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (
      await page.request.post(`/api/tasks/${task.id}/comments`, {
        data: { body: `And this: ![said](/api/attachments/${said})` },
      })
    ).ok(),
  ).toBeTruthy();

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");
  const viewer = page.getByTestId("image-viewer");
  const count = page.getByTestId("image-viewer-count");
  const shownImage = page.getByTestId("image-viewer-image");

  // In the description box: the viewer opens, and the caret stays out of the source.
  const inBox = panel.locator(".cm-lp-image");
  await expect(inBox).toBeVisible();
  await inBox.click();
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveAttribute("role", "dialog");
  await expect(viewer).toHaveAttribute("aria-modal", "true");
  await expect(count).toHaveText("1 of 3");
  await expect(shownImage).toHaveAttribute("src", `/api/attachments/${big}`);
  await expect(page.getByTestId("image-viewer-original")).toHaveAttribute(
    "href",
    `/api/attachments/${big}`,
  );
  await expect(page.getByTestId("image-viewer-original")).toHaveAttribute("target", "_blank");

  // Fitted, it is no larger than the window.
  const fitted = await shownImage.boundingBox();
  expect(fitted!.width).toBeLessThanOrEqual(1280);
  expect(fitted!.height).toBeLessThanOrEqual(800);

  // A click zooms to 100%, and the larger image pans in its stage.
  const stage = page.getByTestId("image-viewer-stage");
  await shownImage.click();
  await expect(stage).toHaveAttribute("data-zoomed", "true");
  await expect.poll(async () => (await shownImage.boundingBox())!.width).toBe(2400);
  const pans = await stage.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(pans).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("seen-image-viewer-zoomed.png") });
  await page.keyboard.press("-");
  await expect(stage).toHaveAttribute("data-zoomed", "false");
  await page.keyboard.press("+");
  await expect(stage).toHaveAttribute("data-zoomed", "true");
  await page.keyboard.press("-");
  await expect(stage).toHaveAttribute("data-zoomed", "false");
  await page.screenshot({ path: testInfo.outputPath("seen-image-viewer.png") });

  // The arrows step: the comment's image, then the strip's, then round again.
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2 of 3");
  await expect(shownImage).toHaveAttribute("src", `/api/attachments/${said}`);
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("3 of 3");
  await expect(shownImage).toHaveAttribute("src", `/api/attachments/${strip}`);
  await page.keyboard.press("ArrowLeft");
  await expect(count).toHaveText("2 of 3");

  // Escape closes the viewer and leaves the panel open, the address too.
  const address = page.url();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(panel).toBeVisible();
  expect(page.url()).toBe(address);
  // The description box is no source: the line still draws the image.
  await expect(inBox).toBeVisible();

  // In a comment.
  await panel.getByTestId("comment-markdown").locator("img").click();
  await expect(count).toHaveText("2 of 3");
  await page.getByTestId("image-viewer-close").click();
  await expect(viewer).toBeHidden();
  await expect(panel).toBeVisible();

  // On the strip; the focus comes back to the link that opened it.
  const stripLink = panel.getByTestId("file").filter({ hasText: "strip.png" }).locator("a");
  await stripLink.click();
  await expect(count).toHaveText("3 of 3");
  // A click on the dark around the image closes it.
  await stage.click({ position: { x: 10, y: 10 } });
  await expect(viewer).toBeHidden();
  await expect(stripLink).toBeFocused();
  await expect(panel).toBeVisible();
});
