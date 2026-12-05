import { expect, test, type Locator } from "@playwright/test";
import { addTask, card, column, createProject, register, unique } from "./helpers";

const ground = (box: Locator) => box.evaluate((el) => getComputedStyle(el).backgroundColor);

/** The relative luminance of an rgb() the browser computed. */
function lightness(rgb: string): number {
  const [r, g, b] = rgb
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map((n) => {
      const c = Number(n) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test.describe("Each layer sits on its own ground", () => {
  test("the page, a column and a card each step lighter", async ({ page }, testInfo) => {
    await register(page, "Ground Person");
    await createProject(page, unique("Grounds"));
    await addTask(page, "Todo", "A card on its ground");
    // The composer leaves the pointer over the new card, which would light it.
    await page.mouse.move(0, 0);

    const pageGround = await ground(page.locator("body"));
    const columnGround = await ground(column(page, "Todo"));
    const theCard = card(page, "A card on its ground").first();
    expect(pageGround).toBe("rgb(11, 12, 14)");
    await expect.poll(() => ground(theCard)).toBe("rgb(24, 26, 30)");
    const cardGround = await ground(theCard);
    expect(lightness(columnGround)).toBeGreaterThan(lightness(pageGround));
    expect(lightness(cardGround)).toBeGreaterThan(lightness(columnGround));

    await page.screenshot({ path: testInfo.outputPath("seen-grounds-board.png") });
  });
});
