import { expect, test } from "@playwright/test";
import { createProject, register, unique } from "./helpers";

/*
 * Something that floats lifts off the page with an edge and soft layered
 * shadows, and its rows nest inside its corners. One wide black blur read as
 * a smudge on a dark page, and a card was less round than a menu row.
 */

test.describe("Things that float", () => {
  test("a menu has a panel's corners, an edge in its shadow, and rows that nest", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Float"));
    await page.request.post(`/api/projects/${projectId}/tasks`, { data: { title: "Round" } });
    await page.reload();

    const pill = page.getByTestId("view-pill").first();
    const name = (await pill.innerText()).trim();
    await pill.hover();
    await page.getByRole("button", { name: `More for ${name}` }).click();
    const menu = page.getByRole("menu", { name: `More for ${name}` });
    await expect(menu).toBeVisible();

    const look = await menu.evaluate((el) => {
      const m = getComputedStyle(el);
      const item = el.querySelector('[role="menuitem"]') as HTMLElement;
      return {
        radius: m.borderTopLeftRadius,
        border: m.borderTopWidth,
        padding: m.paddingTop,
        shadow: m.boxShadow,
        itemRadius: getComputedStyle(item).borderTopLeftRadius,
      };
    });
    expect(look.radius).toBe("12px");
    expect(look.border).toBe("0px");
    expect(look.padding).toBe("4px");
    expect(look.itemRadius).toBe("6px");
    // The first layer is the edge; the soft ones lift it.
    expect(look.shadow.startsWith("rgba(255, 255, 255, 0.08) 0px 0px 0px 1px")).toBe(true);
    expect(look.shadow).toContain("rgba(0, 0, 0, 0.3) 0px 24px 48px 0px");

    const card = page.getByTestId("card").filter({ hasText: "Round" });
    await expect(card).toHaveCSS("border-top-left-radius", "8px");
    await page.screenshot({ path: testInfo.outputPath("seen-float-menu.png") });
  });
});
