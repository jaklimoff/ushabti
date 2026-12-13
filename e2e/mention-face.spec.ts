import { expect, test, type Locator, type Page } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

/**
 * The face of a mention chip sits in the middle of its pill, level with the
 * name, for an emoji, an agent's ◆ and a person's initials alike. The pill is
 * the content area of the name's font and the face is a box of its own, so
 * these read both with `boundingBox()` wherever a chip is drawn.
 */

const NAMES = "@Refiner, @Code Worker and @Test Person";

async function setUp(page: Page) {
  await register(page, "Test Person");
  const projectId = await createProject(page, unique("Face"));
  // One agent with an emoji, one with the ◆, and me with my initials.
  for (const [name, emoji] of [
    ["Refiner", "😎"],
    ["Code Worker", null],
  ] as const) {
    const made = await page.request.post(`/api/projects/${projectId}/agents`, { data: { name } });
    expect(made.ok()).toBe(true);
    if (!emoji) continue;
    const { id } = (await made.json()).agent;
    const set = await page.request.patch(`/api/projects/${projectId}/agents/${id}`, {
      data: { emoji },
    });
    expect(set.ok()).toBe(true);
  }
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  type Prop = { id: string; name: string; options: { id: string; name: string }[] };
  const status = (board.properties as Prop[]).find((p) => p.name === "Status")!;
  const todo = status.options.find((o) => o.name === "Todo")!.id;
  const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
    data: {
      title: `Ask ${NAMES}`,
      description: `Over to ${NAMES}.\n\nAnd a last line.`,
      values: { [status.id]: todo },
    },
  });
  expect(made.status()).toBe(201);
  const { id: taskId } = (await made.json()).task;
  const comment = await page.request.post(`/api/tasks/${taskId}/comments`, {
    data: { body: `${NAMES}, have a look` },
  });
  expect(comment.ok()).toBe(true);
  await page.reload();
}

/** Each chip in the box: the pill, its face and the line that holds it. */
async function expectCentred(box: Locator, where: string) {
  const chips = box.locator("[data-mention]");
  await expect(chips).toHaveCount(3);
  const faces: string[] = [];
  for (const chip of await chips.all()) {
    const face = chip.locator("[data-mention-face]");
    await expect(face).toBeVisible();
    faces.push((await face.textContent()) ?? "");
    const pill = (await chip.boundingBox())!;
    const disc = (await face.boundingBox())!;
    const pillMid = pill.y + pill.height / 2;
    const faceMid = disc.y + disc.height / 2;
    expect(Math.abs(faceMid - pillMid), `${where}: the face ${faces.at(-1)}`).toBeLessThanOrEqual(
      1,
    );
    // The face stands inside the pill, so it adds nothing to the line.
    expect(disc.y).toBeGreaterThanOrEqual(pill.y - 0.5);
    expect(disc.y + disc.height).toBeLessThanOrEqual(pill.y + pill.height + 0.5);
    // The name keeps clear of the round end: half an em of air at least.
    const { gap, em } = await chip.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.lastChild!);
      const name = range.getBoundingClientRect();
      const rects = el.getClientRects();
      return {
        gap: rects[rects.length - 1].right - name.right,
        em: parseFloat(getComputedStyle(el).fontSize),
      };
    });
    expect(gap, `${where}: the air after ${faces.at(-1)}`).toBeGreaterThanOrEqual(0.5 * em - 0.5);
  }
  expect(faces).toEqual(["😎", "◆", "TP"]);
}

/** Each chip's width in ems of its own text. */
function chipWidths(box: Locator) {
  return box
    .locator("[data-mention]")
    .evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().width / parseFloat(getComputedStyle(el).fontSize)),
    );
}

/** The line that holds a chip is as tall as it is with the faces taken out. */
async function expectSameHeight(block: Locator) {
  const height = () => block.evaluate((el) => el.getBoundingClientRect().height);
  const lines = () =>
    block.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].map((r) => Math.round(r.top));
    });
  const withFaces = await height();
  // Faces of no height, with the same width, so nothing wraps another way.
  await block.evaluate((el) =>
    el
      .querySelectorAll<HTMLElement>("[data-mention-face]")
      .forEach((f) => f.style.setProperty("height", "0", "important")),
  );
  const flat = await height();
  const flatLines = await lines();
  await block.evaluate((el) =>
    el
      .querySelectorAll<HTMLElement>("[data-mention-face]")
      .forEach((f) => f.style.removeProperty("height")),
  );
  expect(withFaces).toBeCloseTo(flat, 1);
  expect(await lines()).toEqual(flatLines);
}

test("a mention chip's face sits in the middle of its pill", async ({ page }, testInfo) => {
  await setUp(page);

  // A card title, which clamps, and so pads itself for the chip.
  const card = page.getByTestId("card").filter({ hasText: "Ask" });
  const title = card.getByTestId("card-title");
  await expectCentred(title, "card title");
  await expectSameHeight(title);
  const clip = await title.evaluate((el) => el.getBoundingClientRect().toJSON());
  for (const chip of await title.locator("[data-mention]").all()) {
    // Drawn whole inside the box that clips it.
    const pill = (await chip.boundingBox())!;
    expect(pill.y).toBeGreaterThanOrEqual(clip.top - 0.5);
    expect(pill.y + pill.height).toBeLessThanOrEqual(clip.bottom + 0.5);
  }

  await card.click();
  const comment = page.getByTestId("comment-markdown");
  await expectCentred(comment, "comment");
  await expectSameHeight(comment.locator("p").first());

  // The description, drawn in its box.
  const live = page.getByTestId("live-editor");
  await expectCentred(live, "description");
  await expectSameHeight(live.locator(".cm-line").first());
  await page.screenshot({ path: testInfo.outputPath("seen-mention-face.png") });

  // The live box while somebody writes on another line of it.
  await live.locator(".cm-line").last().click();
  await expect(live).toBeFocused();
  await expectCentred(live, "live box");
  await expectSameHeight(live.locator(".cm-line").first());

  // The rendered Markdown draws each chip as wide as the live box did, so
  // nothing jumps as a line leaves the cursor.
  const inBox = await chipWidths(live);
  await page.getByRole("button", { name: "Read mode" }).click();
  const read = page.getByTestId("description-read");
  await expect(read.getByTestId("markdown")).toHaveAttribute("data-rendered", "true");
  await expectCentred(read, "read mode");
  const inRead = await chipWidths(read);
  expect(inRead).toHaveLength(inBox.length);
  inRead.forEach((w, i) => expect(w).toBeCloseTo(inBox[i], 1));
  await page.getByRole("button", { name: "Read mode" }).click();

  await comment.locator("[data-mention]").first().scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("seen-mention-face-close.png"),
    clip: (await comment.boundingBox())!,
  });
});
