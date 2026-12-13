import { expect, test, type Page } from "@playwright/test";
import { column, createProject, register, savedLens, unique, viewKind } from "./helpers";

/*
 * How wide a board's columns are is the person's, per board: a slider in the
 * Layout drawer, kept in their lens, and drawn by the server on the first paint.
 */

const LENS = /\/api\/views\/[0-9a-f-]+\/lens$/;

/** How wide a column is drawn, or -1 while it is not on the page yet. */
const width = async (page: Page, name: string) =>
  Math.round((await column(page, name).boundingBox())?.width ?? -1);

async function viewIdOf(page: Page, projectId: string, name: string): Promise<string> {
  const board = await (await page.request.get(`/api/projects/${projectId}/board`)).json();
  return (board.views as { id: string; name: string }[]).find((v) => v.name === name)!.id;
}

test.describe("Column width", () => {
  test("a slider in the Layout drawer widens my columns, keeps a fold at 40, and holds through a reload", async ({
    page,
  }, testInfo) => {
    await register(page, "Wide Screen");
    const projectId = await createProject(page, unique("Widths"));
    await expect(column(page, "Todo")).toBeVisible();
    expect(await width(page, "Todo")).toBe(272);

    await page.getByTestId("card-button").click();
    const drawer = page.getByTestId("card-panel");
    const section = drawer.getByRole("region", { name: "Board" });
    const slider = section.getByRole("slider", { name: "Column width" });
    await expect(slider).toHaveValue("272");
    await expect(section.getByText("272px", { exact: true })).toBeVisible();
    await expect(section).toContainText("Only you see this width, and only on Board.");
    await expect(section.getByRole("button", { name: "Reset my width" })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("seen-width-normal.png") });

    // Eight steps of 8 to the right: each step redraws, and each key is a release.
    let writes = 0;
    page.on("request", (r) => {
      if (LENS.test(new URL(r.url()).pathname) && r.method() === "PUT") writes++;
    });
    await slider.focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveValue("336");
    await expect(section.getByText("336px", { exact: true })).toBeVisible();
    await expect.poll(() => width(page, "Todo")).toBe(336);
    await expect(page.getByTestId("width-notch")).toBeVisible();
    await expect(section.getByRole("button", { name: "Reset my width" })).toBeVisible();
    await expect.poll(() => writes).toBe(8);

    const boardId = await viewIdOf(page, projectId, "Board");
    await expect.poll(() => savedLens(boardId)).toEqual({ rules: [], board: { width: 336 } });

    // A new project's Board starts with Later folded, and a fold never grows.
    const later = page.getByTestId("column").filter({ has: page.getByTestId("column-strip") });
    expect(Math.round((await later.first().boundingBox())!.width)).toBe(40);
    await page.screenshot({ path: testInfo.outputPath("seen-width-wide.png") });

    // Escape after the slider closes the drawer.
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    // The server draws the width before any script runs.
    const html = await (await page.request.get(`/p/${projectId}`)).text();
    expect(html).toContain("--column-w:336px");
    await page.reload();
    await expect.poll(() => width(page, "Todo")).toBe(336);

    // Another board of the same project is still 272.
    await page.getByRole("button", { name: "New view" }).click();
    await page.getByLabel("Name of the new view").fill("Second");
    await viewKind(page, "Board").click();
    await page.getByRole("button", { name: "Create view" }).click();
    await expect(page.getByTestId("view-pill").filter({ hasText: "Second" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect.poll(() => width(page, "Todo")).toBe(272);
  });

  test("Reset my width puts 272 back and leaves no lens", async ({ page }, testInfo) => {
    await register(page, "Narrow Again");
    const projectId = await createProject(page, unique("Reset"));
    const boardId = await viewIdOf(page, projectId, "Board");
    await page.getByTestId("card-button").click();
    const section = page.getByTestId("card-panel").getByRole("region", { name: "Board" });
    const slider = section.getByRole("slider", { name: "Column width" });
    await slider.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(slider).toHaveValue("264");
    await expect.poll(() => savedLens(boardId)).toEqual({ rules: [], board: { width: 264 } });

    await section.getByRole("button", { name: "Reset my width" }).click();
    await expect(slider).toHaveValue("272");
    await expect.poll(() => width(page, "Todo")).toBe(272);
    await expect.poll(() => savedLens(boardId)).toBeNull();
    await expect(page.getByTestId("width-notch")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("seen-width-reset.png") });
  });

  test("there is no Board section on a list, nor on a phone", async ({ page }) => {
    await register(page, "No Slider");
    await createProject(page, unique("Lists"));
    await page.getByTestId("view-pill").filter({ hasText: "List" }).click();
    await expect(page.getByTestId("list-view")).toBeVisible();
    await expect(page.getByRole("slider", { name: "Column width" })).toHaveCount(0);

    await page.getByTestId("view-pill").filter({ hasText: "Board" }).click();
    await page.setViewportSize({ width: 400, height: 800 });
    await page.getByTestId("card-button").click();
    await expect(page.getByTestId("card-panel")).toBeVisible();
    await expect(page.getByRole("slider", { name: "Column width" })).toBeHidden();
  });
});
