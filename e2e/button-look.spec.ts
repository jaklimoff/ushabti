import { expect, test, type Locator } from "@playwright/test";
import { createProject, gotoSettings, register, unique } from "./helpers";

/*
 * A button reads as raised before you hover it and sinks when you press it,
 * and a box sits lower than the page around it. A flat teal block looked the
 * same pressed as at rest, and a focus glow of 16% teal was nearly invisible.
 */

const look = (el: Locator) =>
  el.evaluate((node) => {
    const s = getComputedStyle(node);
    return {
      height: node.getBoundingClientRect().height,
      transform: s.transform,
      shadow: s.boxShadow,
      image: s.backgroundImage,
      background: s.backgroundColor,
      border: s.borderTopColor,
      color: s.color,
    };
  });

test.describe("Buttons and boxes", () => {
  test("a press sinks the button and puts out the primary's light", async ({ page }) => {
    await page.goto("/login");
    const signIn = page.getByRole("button", { name: "Sign in" });
    await expect(signIn).toBeVisible();

    const rest = await look(signIn);
    expect(rest.transform).toBe("none");
    expect(rest.image).toContain("linear-gradient");
    // The inner top light is the first layer of the raised shadow.
    expect(rest.shadow).toContain("rgba(255, 255, 255, 0.35) 0px 1px 0px 0px inset");

    await signIn.hover();
    await page.mouse.down();
    await expect
      .poll(async () => (await look(signIn)).transform)
      .toBe("matrix(1, 0, 0, 1, 0, 0.5)");
    const pressed = await look(signIn);
    expect(pressed.shadow).not.toContain("rgba(255, 255, 255, 0.35)");
    expect(pressed.shadow).toContain("rgba(0, 0, 0, 0.25) 0px 1px 2px 0px inset");
    await page.mouse.up();
  });

  test("settings: 30px controls, a soft red danger, a box that sinks and glows", async ({
    page,
  }, testInfo) => {
    await register(page);
    const projectId = await createProject(page, unique("Press"));
    await gotoSettings(page, projectId, "project");

    const danger = page.getByRole("button", { name: "Delete project" });
    await expect(danger).toBeVisible();
    const red = await look(danger);
    expect(red.height).toBe(30);
    expect(red.background).toBe("rgba(224, 87, 77, 0.14)");
    expect(red.border).toBe("rgba(0, 0, 0, 0)");
    expect(red.color).toBe("rgb(240, 164, 157)");

    const box = page.getByRole("textbox", { name: "Project name" });
    await expect(box).toBeVisible();
    const sunk = await look(box);
    expect(sunk.height).toBe(30);
    expect(sunk.border).toBe("rgba(0, 0, 0, 0)");
    expect(sunk.shadow).toContain("inset");

    await box.focus();
    await expect
      .poll(async () => (await look(box)).shadow)
      .toBe("rgba(63, 176, 200, 0.3) 0px 0px 0px 3px");
    await expect.poll(async () => (await look(box)).border).toBe("rgb(63, 176, 200)");
    await page.screenshot({ path: testInfo.outputPath("seen-button-look.png") });
  });
});
