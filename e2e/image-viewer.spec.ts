import { crc32, deflateSync } from "node:zlib";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

/* A PNG of one colour, of any size, so one is larger than the window. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolour
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Uploads one PNG to the task, or null when this server has no bucket. */
async function upload(
  request: APIRequestContext,
  taskId: string,
  name: string,
  bytes: Buffer,
): Promise<string | null> {
  const asked = await request.post(`/api/tasks/${taskId}/attachments`, {
    data: { name, mime: "image/png", size: bytes.length },
  });
  if (!process.env.CI && asked.status() === 503) return null;
  expect(asked.status()).toBe(201);
  const { id, uploadUrl, headers } = (await asked.json()) as {
    id: string;
    uploadUrl: string;
    headers: Record<string, string>;
  };
  // A cold store may still be making its bucket.
  await expect
    .poll(
      async () => {
        try {
          return (await request.put(uploadUrl, { headers, data: bytes })).status();
        } catch {
          return 0;
        }
      },
      { timeout: 60_000 },
    )
    .toBe(200);
  expect((await request.post(`/api/attachments/${id}/ready`)).status()).toBe(200);
  return id;
}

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
