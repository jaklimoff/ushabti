import { expect, test, type Page } from "@playwright/test";
import { createProject, register, unique } from "./helpers";
import { png, upload } from "./images";

/** The description as the server holds it. */
async function saved(page: Page, taskId: string): Promise<string> {
  const answer = await page.request.get(`/api/tasks/${taskId}`);
  return ((await answer.json()) as { task: { description: string } }).task.description;
}

/** The width the description writes for the image, or "own" for none. */
async function writtenWidth(page: Page, taskId: string): Promise<number | "own" | null> {
  const tag = /<img\b[^>]*>/.exec(await saved(page, taskId))?.[0];
  if (!tag) return null;
  const width = /\swidth="(\d+)"/.exec(tag)?.[1];
  return width ? Number(width) : "own";
}

test("a corner dragged, or the arrows, size an image of the description for every reader", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await register(page, "Owner Person");
  const projectId = await createProject(page, unique("Sizes"));
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Has a big screenshot" },
  });
  expect(made.ok()).toBeTruthy();
  const { task } = (await made.json()) as { task: { id: string; key: string } };

  const shot = await upload(page.request, task.id, "shot.png", png(600, 400, [200, 80, 60]));
  // CI sets a bucket, so a missing one there fails above rather than skips.
  // eslint-disable-next-line playwright/no-skipped-test -- no bucket, nothing to upload to
  test.skip(shot === null, "This server has no bucket, so sizing is not tested.");
  const src = `/api/attachments/${shot}`;
  const before = `Before.\n\n![shot](${src})\n\nAfter.`;
  expect(
    (await page.request.patch(`/api/tasks/${task.id}`, { data: { description: before } })).ok(),
  ).toBeTruthy();

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");
  const frame = panel.locator(".cm-lp-frame");
  const image = frame.locator("img");
  const handle = frame.getByTestId("image-handle");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(600);

  // The corner shows on a hover, and a drag to the left makes the image smaller.
  await expect(handle).toHaveCSS("opacity", "0");
  await frame.hover();
  await expect(handle).toHaveCSS("opacity", "1");
  const start = (await image.boundingBox())!;
  const corner = (await handle.boundingBox())!;
  const x = corner.x + corner.width / 2;
  const y = corner.y + corner.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y + 10, { steps: 4 });
  await page.mouse.move(x - 120, y + 20, { steps: 4 });
  // Nothing is written until the release.
  expect(await saved(page, task.id)).toBe(before);
  await page.mouse.up();

  const asked = Math.round(start.width - 120);
  await expect.poll(() => writtenWidth(page, task.id)).toBe(asked);
  expect(await saved(page, task.id)).toBe(
    `Before.\n\n<img src="${src}" alt="shot" width="${asked}">\n\nAfter.`,
  );
  // The box draws it at that width, keeping the shape.
  await expect(image).toHaveAttribute("width", String(asked));
  const sized = (await image.boundingBox())!;
  expect(Math.round(sized.width)).toBe(asked);
  expect(sized.height).toBeCloseTo((asked * 400) / 600, 0);
  // The line stays drawn: the press put no caret on it.
  await expect(panel.getByTestId("live-editor")).not.toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("seen-image-size-dragged.png") });

  // A reader of the page sees the same width, in a comment as in the description.
  const tag = `<img src="${src}" alt="shot" width="${asked}">`;
  expect(
    (
      await page.request.post(`/api/tasks/${task.id}/comments`, {
        data: { body: `As small as this: ${tag}` },
      })
    ).ok(),
  ).toBeTruthy();
  await page.reload();
  const onPage = panel.getByTestId("comment-markdown").locator("img");
  await expect(onPage).toBeVisible();
  await expect(onPage).toHaveAttribute("width", String(asked));
  expect(Math.round((await onPage.boundingBox())!.width)).toBe(asked);
  expect(Math.round((await image.boundingBox())!.width)).toBe(asked);

  // The keys: Tab from the words above reaches the image, the arrows show a
  // width, Escape puts it back, Enter writes one.
  await expect(frame).toHaveAttribute("role", "slider");
  await expect(frame).toHaveAttribute("aria-valuenow", String(asked));
  await expect(frame).toHaveAttribute("aria-valuemax", "600");
  await panel.getByTestId("live-editor").getByText("Before.").click();
  await expect(panel.getByTestId("live-editor")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(frame).toBeFocused();
  await expect(handle).toHaveCSS("opacity", "1");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(image).toHaveAttribute("width", String(asked - 20));
  await expect(frame).toHaveAttribute("aria-valuenow", String(asked - 20));
  await expect(frame).toHaveAttribute("aria-valuetext", `${asked - 20} px`);
  await page.keyboard.press("Escape");
  await expect(image).toHaveAttribute("width", String(asked));
  await expect(frame).toHaveAttribute("aria-valuenow", String(asked));
  await expect(panel).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(image).toHaveAttribute("width", String(asked + 60));
  expect(await writtenWidth(page, task.id)).toBe(asked);
  await page.keyboard.press("Enter");
  await expect.poll(() => writtenWidth(page, task.id)).toBe(asked + 60);
  await expect(frame).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("seen-image-size-keys.png") });

  // A click on a sized image opens the viewer.
  await image.click();
  await expect(page.getByTestId("image-viewer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("image-viewer")).toBeHidden();

  // Past its own width the width goes, and the image stays a tag.
  await frame.hover();
  const now = (await handle.boundingBox())!;
  await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2);
  await page.mouse.down();
  await page.mouse.move(now.x + 700, now.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => writtenWidth(page, task.id)).toBe("own");
  expect(await saved(page, task.id)).toBe(`Before.\n\n<img src="${src}" alt="shot">\n\nAfter.`);
});
