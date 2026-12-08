/* eslint-disable playwright/no-skipped-test -- a server with no bucket cannot run these, and says so. */
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createProject, expectBoxValue, register, unique } from "./helpers";

/**
 * A Mac saves a screen recording as a `.mov`, and the board takes one with
 * its default types and plays it where an `.mp4` plays: in the description
 * box and in a comment. A file the browser cannot play hands over its
 * download link instead of a black box. These need a bucket, as
 * `upload.spec.ts` does.
 */

// A 320×180 test card in H.264, which every browser plays, as a Mac records it.
const MOV = readFileSync("e2e/fixtures/screen.mov");
// Bytes no browser can play, under a name that promises a video.
const BROKEN = Buffer.from("not really a video, but the bucket does not look");

const NO_BUCKET = "This server has no S3_BUCKET set, so there is no bucket to upload to.";

async function filesOn(page: Page): Promise<boolean> {
  const answer = await page.request.get(`/api/tasks/${crypto.randomUUID()}/attachments`);
  const said = await answer.json().catch(() => null);
  return answer.status() === 404 && said?.error === "Task not found.";
}

async function newTask(page: Page, title: string) {
  await register(page, "Owner Person");
  const projectId = await createProject(page, unique("Video"));
  const on = await filesOn(page);
  test.skip(!process.env.CI && !on, NO_BUCKET);
  expect(on, NO_BUCKET).toBe(true);
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title } });
  expect(made.ok()).toBeTruthy();
  const { task } = (await made.json()) as { task: { id: string; key: string } };
  return { projectId, task };
}

/** Uploads a file the way the board does: ask, put, ready. */
async function upload(page: Page, taskId: string, name: string, mime: string, bytes: Buffer) {
  const asked = await page.request.post(`/api/tasks/${taskId}/attachments`, {
    data: { name, mime, size: bytes.length },
  });
  expect(asked.status(), await asked.text()).toBe(201);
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
          return (await page.request.put(uploadUrl, { headers, data: bytes })).status();
        } catch {
          return 0;
        }
      },
      { timeout: 60_000 },
    )
    .toBe(200);
  expect((await page.request.post(`/api/attachments/${id}/ready`)).status()).toBe(200);
  return id;
}

/** The player has read the clip and knows its picture: it plays. */
async function expectPlays(player: Locator) {
  await expect(player).toBeVisible();
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 15_000 })
    .toBe(320);
}

test("a .mov from a Mac uploads with the default types and plays in a comment and in the description", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId, task } = await newTask(page, "Shows a screen recording");
  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");

  // Dropped on the composer, as a person drags it out of Finder.
  const composer = page.getByTestId("comment-box");
  await expect(composer).toBeVisible();
  const dataTransfer = await page.evaluateHandle((base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "screen.mov", { type: "video/quicktime" }));
    return dt;
  }, MOV.toString("base64"));
  await composer.dispatchEvent("drop", { dataTransfer });
  await expectBoxValue(composer, /^!\[screen\.mov\]\(\/api\/attachments\/[0-9a-f-]{36}\)$/);
  await page.getByRole("button", { name: "Comment", exact: true }).click();

  const inComment = page.getByTestId("comment-markdown").locator("video");
  await expect(inComment).toHaveAttribute("src", /^\/api\/attachments\/[0-9a-f-]{36}$/);
  await expect(inComment).toHaveAttribute("title", "screen.mov");
  await expectPlays(inComment);
  await expect(page.getByTestId("files").getByTestId("file")).toHaveText([/screen\.mov/]);

  // The description draws the same player in its box.
  const id = await upload(page, task.id, "recording.mov", "video/quicktime", MOV);
  const patched = await page.request.patch(`/api/tasks/${task.id}`, {
    data: { description: `The bug:\n\n![recording.mov](/api/attachments/${id})\n\nThe end.` },
  });
  expect(patched.ok()).toBeTruthy();
  await page.reload();
  const inBox = panel.locator("video.cm-lp-video");
  await expect(inBox).toHaveAttribute("src", `/api/attachments/${id}`);
  await expectPlays(inBox);
  await expect(panel.getByTestId("video-unplayable")).toHaveCount(0);

  await panel.screenshot({ path: testInfo.outputPath("seen-mov-plays.png") });
});

test("a video the browser cannot play offers its download link instead of a black box", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId, task } = await newTask(page, "Has a broken clip");
  const id = await upload(page, task.id, "broken.mp4", "video/mp4", BROKEN);
  const line = `![broken.mp4](/api/attachments/${id})`;
  expect(
    (
      await page.request.patch(`/api/tasks/${task.id}`, {
        data: { description: `The clip:\n\n${line}` },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (await page.request.post(`/api/tasks/${task.id}/comments`, { data: { body: line } })).ok(),
  ).toBeTruthy();

  await page.goto(`/p/${projectId}?task=${task.key}`);
  const panel = page.getByTestId("task-panel");

  for (const where of [panel.locator(".cm-lp-player"), page.getByTestId("comment-markdown")]) {
    const said = where.getByTestId("video-unplayable");
    await expect(said).toContainText("This browser cannot play broken.mp4.");
    const link = said.getByRole("link", { name: "Download broken.mp4" });
    await expect(link).toHaveAttribute("href", `/api/attachments/${id}`);
    await expect(link).toHaveAttribute("download", "broken.mp4");
    await expect(where.locator("video")).toHaveCount(0);
  }

  await panel.screenshot({ path: testInfo.outputPath("seen-video-unplayable.png") });
});
