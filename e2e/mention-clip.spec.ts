import { expect, type Locator, type Page } from "@playwright/test";
import {
  addListView,
  columnPill,
  createProject,
  holdsStill,
  register,
  test,
  unique,
} from "./helpers";

/**
 * A mention chip stands a little taller than the line it sits on. A card
 * title clamps to three lines and a list title to one, and both clip at
 * their box, so the box gives the chip room above and below the lines and
 * takes it back with a negative margin. These read the chip against the box
 * that clips it, on a desktop and on a phone.
 */

const FILLER = "word";
const LONG_TAIL = "and then many more words that run well past the clamp of three lines on a card";

type Box = { top: number; bottom: number; left: number; right: number };

/** The box the title clips at, and every chip and face inside it. */
async function clipOf(title: Locator) {
  return title.evaluate((el) => {
    const box = (r: DOMRect) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
    // `overflow: hidden` clips at the padding box; these titles have no border.
    const clip = box(el.getBoundingClientRect());
    const line = parseFloat(getComputedStyle(el).lineHeight);
    const chips = [...el.querySelectorAll("[data-mention]")].map((chip) => {
      // A chip that wraps is several boxes; this one is held on one line.
      const rects = [...chip.getClientRects()];
      const face = chip.querySelector("[data-mention-face]");
      const all = face ? [...rects, face.getBoundingClientRect()] : rects;
      return {
        top: Math.min(...all.map((r) => r.top)),
        bottom: Math.max(...all.map((r) => r.bottom)),
        left: Math.min(...all.map((r) => r.left)),
        right: Math.max(...all.map((r) => r.right)),
      };
    });
    const text = el.firstChild ? document.createRange() : null;
    if (text) text.selectNodeContents(el);
    return { clip, line, chips, textTop: text?.getClientRects()[0]?.top ?? clip.top };
  });
}

/** Whole means inside the clip; a chip the clamp hid must not show at all. */
function expectWholeOrGone(chip: Box, clip: Box) {
  // A chip on the line the clamp hides stands less than a pixel into the line
  // above it, as it always has; more than that would be room below the clamp.
  const gone = chip.top >= clip.bottom - 1;
  if (gone) return false;
  expect(chip.top).toBeGreaterThanOrEqual(clip.top - 0.5);
  expect(chip.bottom).toBeLessThanOrEqual(clip.bottom + 0.5);
  return true;
}

async function setUp(page: Page) {
  await register(page, "Test Person");
  const projectId = await createProject(page, unique("Clip"));
  const titles = [
    "@Test Person on mobile phone card details",
    "Plain title with no one named in it at all",
    // A chip at every place the third line may start, so one of them lands
    // on the last line the clamp draws.
    ...Array.from({ length: 10 }, (_, i) =>
      [...Array.from({ length: 11 + i }, () => FILLER), "@Test Person", LONG_TAIL].join(" "),
    ),
  ];
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  type Prop = { id: string; name: string; options: { id: string; name: string }[] };
  const status = (board.properties as Prop[]).find((p) => p.name === "Status")!;
  const todo = status.options.find((o) => o.name === "Todo")!.id;
  for (const title of titles) {
    const made = await page.request.post(`/api/projects/${projectId}/tasks`, {
      data: { title, values: { [status.id]: todo } },
    });
    expect(made.status()).toBe(201);
  }
  await page.reload();
  // A phone draws one column, and turns to another on its pill. A press
  // before the page is live, or one the page's own start undoes, is pressed
  // again.
  const plain = page.getByTestId("card").filter({ hasText: "Plain title" });
  await expect(async () => {
    const pill = columnPill(page, "Todo");
    if (await pill.isVisible()) await pill.click();
    await expect(plain).toBeInViewport({ timeout: 1000 });
    // The page's own start must not scroll it away again.
    const inView = () =>
      plain.evaluate(
        (el) =>
          new Promise<boolean>((done) => {
            const seen = new IntersectionObserver(([entry]) => {
              seen.disconnect();
              done(entry.isIntersecting);
            });
            seen.observe(el);
          }),
        null,
        { timeout: 100 },
      );
    expect(await holdsStill(page, inView, 300)).toBe(true);
  }).toPass();
}

async function checkBoard(page: Page) {
  // At the start of the title: the first line, top edge included.
  const first = page.getByTestId("card-title").filter({ hasText: "on mobile phone" });
  const opening = await clipOf(first);
  expect(opening.chips).toHaveLength(1);
  expect(expectWholeOrGone(opening.chips[0], opening.clip)).toBe(true);

  // On the third, clamped line: the bottom edge too. And a chip past the
  // clamp shows nothing above the card's next row.
  let onLast = 0;
  for (const title of await page.getByTestId("card-title").filter({ hasText: FILLER }).all()) {
    const { clip, line, chips, textTop } = await clipOf(title);
    // Three lines drawn, so the clamp is on.
    expect(Math.round((clip.bottom - clip.top) / line)).toBe(3);
    for (const chip of chips) {
      if (!expectWholeOrGone(chip, clip)) continue;
      if (Math.floor(((chip.top + chip.bottom) / 2 - textTop) / line) >= 2) onLast += 1;
    }
  }
  expect(onLast).toBeGreaterThan(0);
}

/** A card with no mention: the room around the title changes nothing. */
async function checkPlainCard(page: Page) {
  const card = page.getByTestId("card").filter({ hasText: "Plain title" });
  const title = card.getByTestId("card-title");
  const measure = () =>
    card.evaluate((el) => {
      const t = el.querySelector("[data-testid=card-title]")!;
      const range = document.createRange();
      range.selectNodeContents(t);
      const r = el.getBoundingClientRect();
      return {
        height: r.height,
        textTop: range.getClientRects()[0].top - r.top,
        titleHeight: t.getBoundingClientRect().height,
      };
    });
  const withRoom = await measure();
  // The same card with the room taken away, as it was laid out before.
  await title.evaluate((el: HTMLElement) => {
    el.style.padding = "0";
    el.style.margin = "0";
  });
  const without = await measure();
  await title.evaluate((el: HTMLElement) => {
    el.style.padding = "";
    el.style.margin = "";
  });
  expect(withRoom.height).toBeCloseTo(without.height, 1);
  expect(withRoom.textTop).toBeCloseTo(without.textTop, 1);
}

async function checkList(page: Page) {
  await addListView(page, "Everything");
  const row = page.getByTestId("list-row-title").filter({ hasText: "on mobile phone" });
  const { clip, chips } = await clipOf(row);
  expect(chips).toHaveLength(1);
  expect(expectWholeOrGone(chips[0], clip)).toBe(true);
  // A long title still ends in an ellipsis on its one line.
  const long = page.getByTestId("list-row-title").filter({ hasText: FILLER }).first();
  const fit = await long.evaluate((el) => ({
    over: el.scrollWidth > el.clientWidth,
    ellipsis: getComputedStyle(el).textOverflow,
    wrap: getComputedStyle(el).whiteSpace,
  }));
  expect(fit).toEqual({ over: true, ellipsis: "ellipsis", wrap: "nowrap" });
  const one = await clipOf(long);
  for (const chip of one.chips) expectWholeOrGone(chip, one.clip);
}

test.describe("a mention chip in a title is drawn whole", () => {
  test("on a desktop board and list", async ({ page }, testInfo) => {
    await setUp(page);
    // A pointer that hovers: the title is not indented for the pick check.
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(false);
    await checkBoard(page);
    await checkPlainCard(page);
    await page.screenshot({ path: testInfo.outputPath("seen-mention-clip-board.png") });
    await checkList(page);
    await page.screenshot({ path: testInfo.outputPath("seen-mention-clip-list.png") });
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });

    test("the board and the list", async ({ page }, testInfo) => {
      await setUp(page);
      // A finger cannot hover, so the title steps aside for the pick check.
      expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);
      await checkBoard(page);
      await checkPlainCard(page);
      await page.screenshot({ path: testInfo.outputPath("seen-mention-clip-phone.png") });
      await checkList(page);
      await page.screenshot({ path: testInfo.outputPath("seen-mention-clip-phone-list.png") });
    });
  });
});
