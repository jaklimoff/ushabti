import { expect, type Locator } from "@playwright/test";
import {
  addListView,
  addTask,
  card,
  column,
  createProject,
  dragOnto,
  register,
  test,
  unique,
  viewOrder,
} from "./helpers";

/*
 * The board reads as trays with cards standing in them. Column lines, count
 * capsules and card hairlines all competed, and the cursor ring looked almost
 * like a pick.
 */

const look = (el: Locator) =>
  el.evaluate((node) => {
    const s = getComputedStyle(node);
    return {
      border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
      bottom: s.borderBottomColor,
      bottomWidth: s.borderBottomWidth,
      radius: s.borderTopLeftRadius,
      shadow: s.boxShadow,
      background: s.backgroundColor,
      image: s.backgroundImage,
      outline: `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`,
      offset: s.outlineOffset,
      font: s.fontFamily,
      size: s.fontSize,
      weight: s.fontWeight,
      numeric: s.fontVariantNumeric,
      spacing: s.letterSpacing,
      padding: s.paddingTop,
    };
  });

const CARD_SHADOW = "rgba(255, 255, 255, 0.06) 0px 0px 0px 1px";

test.describe("Trays of cards under one view control", () => {
  test("a column is a tray, its count a plain number, its cards on a shadow", async ({
    page,
  }, testInfo) => {
    await register(page);
    await createProject(page, unique("Trays"));
    await addTask(page, "Todo", "Stands in its tray");
    await page.getByRole("button", { name: "Close task" }).click();

    const todo = column(page, "Todo");
    const tray = await look(todo);
    expect(tray.border).toBe("1px solid rgba(0, 0, 0, 0)");
    expect(tray.radius).toBe("12px");
    expect(tray.shadow).toBe("rgba(255, 255, 255, 0.04) 0px 0px 0px 1px inset");

    const head = todo
      .getByTestId("column-name")
      .locator("xpath=ancestor::*[contains(@class, 'colHead')][1]");
    expect((await look(head)).bottomWidth).toBe("0px");

    const count = await look(todo.getByTestId("column-count"));
    expect(count.font).not.toContain("mono");
    expect(count.size).toBe("11.5px");
    expect(count.weight).toBe("500");
    expect(count.numeric).toBe("tabular-nums");
    expect(count.background).toBe("rgba(0, 0, 0, 0)");
    expect(count.padding).toBe("0px");

    const one = card(page, "Stands in its tray").first();
    expect((await look(one)).shadow).toContain(CARD_SHADOW);
    await one.hover();
    expect((await look(one)).shadow).toContain(CARD_SHADOW);

    await page.screenshot({ path: testInfo.outputPath("seen-trays.png") });
  });

  test("the cursor wears an outline with a gap, and a pick keeps its fill", async ({
    page,
  }, testInfo) => {
    await register(page);
    await createProject(page, unique("Cursor"));
    for (const title of ["Picked one", "Cursor one"]) {
      await addTask(page, "Todo", title);
      await page.getByRole("button", { name: "Close task" }).click();
    }

    await card(page, "Picked one").first().focus();
    await page.keyboard.press("x");
    await expect(card(page, "Picked one").getByTestId("card-pick")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.keyboard.press("ArrowDown");
    const cursor = card(page, "Cursor one").first();
    await expect(cursor).toBeFocused();

    const ring = await look(cursor);
    expect(ring.outline).toBe("2px solid rgb(63, 176, 200)");
    expect(ring.offset).toBe("2px");
    expect(ring.shadow).toContain(CARD_SHADOW);

    const picked = await look(card(page, "Picked one").first());
    expect(picked.outline).not.toContain("solid");
    expect(picked.image).toContain("linear-gradient");
    expect(picked.shadow).toContain(CARD_SHADOW);

    await page.screenshot({ path: testInfo.outputPath("seen-cursor.png") });
  });

  test("the view strip is a sunken track, and the thumb moves with its view", async ({
    page,
  }, testInfo) => {
    await register(page);
    await createProject(page, unique("Strip"));
    await addListView(page, "Rows");

    const pill = (name: string) => page.getByTestId("view-pill").filter({ hasText: name });
    const strip = pill("Board").locator("xpath=ancestor::*[contains(@class, 'viewStrip')][1]");
    const track = await look(strip);
    expect(track.background).toBe("rgb(11, 12, 14)");
    expect(track.padding).toBe("3px");
    expect(track.radius).toBe("9px");
    expect(track.shadow).toContain("inset");

    await expect(pill("Rows")).toHaveAttribute("aria-current", "true");
    const thumb = await look(pill("Rows"));
    expect(thumb.background).toBe("rgb(34, 37, 43)");
    expect(thumb.shadow).toContain("rgba(255, 255, 255, 0.08) 0px 0px 0px 1px");
    expect((await look(pill("Board"))).shadow).toBe("none");

    const count = await look(page.getByTestId("task-count"));
    expect(count.numeric).toBe("tabular-nums");
    /* Chrome reads a spacing of 0 back as "normal". */
    expect(count.spacing).toMatch(/^(0px|normal)$/);

    await dragOnto(page, pill("Rows"), pill("Board"), /\/api\/views\//);
    /* A new project already holds other views; Rows now leads Board. */
    await expect
      .poll(async () => {
        const order = await viewOrder(page);
        return order.indexOf("ROWS") < order.indexOf("BOARD");
      })
      .toBe(true);
    await expect(pill("Rows")).toHaveAttribute("aria-current", "true");
    expect((await look(pill("Rows"))).background).toBe("rgb(34, 37, 43)");

    await page.screenshot({ path: testInfo.outputPath("seen-strip.png") });
  });
});
