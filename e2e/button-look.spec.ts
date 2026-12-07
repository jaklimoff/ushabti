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

const weight = (el: Locator) => el.evaluate((node) => getComputedStyle(node).fontWeight);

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

  test("the Inbox's who-acted control: 24px words, the picked one on the chip ground", async ({
    page,
  }, testInfo) => {
    await register(page);
    await page.goto("/inbox");
    const who = page.getByTestId("inbox-who");
    const picked = who.getByRole("button", { name: "Everyone" });
    const other = who.getByRole("button", { name: "People" });
    await expect(picked).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(0, 0);

    const on = await look(picked);
    expect(on.height).toBe(24);
    expect(on.background).toBe("rgba(255, 255, 255, 0.055)");
    expect(on.color).toBe("rgb(236, 236, 238)");
    expect(on.shadow).toBe("none");
    expect(await weight(picked)).toBe("500");

    const off = await look(other);
    expect(off.height).toBe(24);
    expect(off.background).toBe("rgba(0, 0, 0, 0)");
    expect(off.color).toBe("rgb(144, 151, 160)");
    expect(await weight(other)).toBe("400");

    const gap = await who.evaluate((node) => getComputedStyle(node).columnGap);
    expect(gap).toBe("2px");

    await other.hover();
    await expect.poll(async () => (await look(other)).background).toBe("rgba(255, 255, 255, 0.06)");
    await expect.poll(async () => (await look(other)).color).toBe("rgb(236, 236, 238)");
    await page.mouse.move(0, 0);
    await who.screenshot({ path: testInfo.outputPath("seen-inbox-who.png") });
  });
});
