import { expect, type Page } from "@playwright/test";
import {
  addListView,
  addTask,
  createProject,
  gotoSettings,
  register,
  test,
  unique,
} from "./helpers";

/*
 * Words read in three greys that all hold 4.5:1, nothing is set under 11px,
 * and the bigger type still fits the board, the panel, a list and settings
 * at 1280px.
 */

test.use({ viewport: { width: 1280, height: 800 } });

/** What a custom property holds. The build may write a colour another way. */
async function token(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(),
    name,
  );
}

/** A colour, in the one form getComputedStyle answers. */
async function paint(page: Page, colour: string): Promise<string> {
  return page.evaluate((value) => {
    const probe = document.createElement("span");
    probe.style.color = value;
    document.body.append(probe);
    const painted = getComputedStyle(probe).color;
    probe.remove();
    return painted;
  }, colour);
}

async function expectColour(page: Page, name: string, want: string) {
  expect(await paint(page, `var(${name})`), name).toBe(await paint(page, want));
}

/**
 * The words on screen set under 11px, and the words cut off: a box that
 * hides what overflows it, holds text of its own, and neither ends in an
 * ellipsis nor clamps its lines on purpose.
 */
async function misfits(page: Page): Promise<{ small: string[]; clipped: string[] }> {
  return page.evaluate(() => {
    const small: string[] = [];
    const clipped: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const own = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
      );
      if (!own) continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.clipPath === "inset(50%)") continue;
      const words = (el.textContent ?? "").trim().slice(0, 40);
      // A face's initials are a picture at the face's size, not a line of words.
      if (el.closest("[data-face], [data-mention-face]")) continue;
      if (parseFloat(style.fontSize) < 11) small.push(`${words} (${style.fontSize})`);
      const hides = style.overflowX !== "visible" || style.overflowY !== "visible";
      if (!hides || el.tagName === "TEXTAREA" || el.isContentEditable) continue;
      if (style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") continue;
      if (style.overflowX === "auto" || style.overflowY === "auto") continue;
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        clipped.push(words);
      }
    }
    return { small, clipped };
  });
}

test("words are three readable greys at 11px or more, and fit at 1280px", async ({
  page,
}, testInfo) => {
  await register(page);
  const projectId = await createProject(page, unique("Type"));
  await addTask(page, "Todo", "Read at a glance");

  await expectColour(page, "--text", "#ececee");
  await expectColour(page, "--muted", "#a6abb3");
  await expectColour(page, "--text-meta", "#9097a0");
  for (const gone of ["--text-2", "--text-3", "--text-4", "--danger-ink", "--danger-soft"]) {
    expect(await token(page, gone)).toBe("");
  }
  await expectColour(page, "--live-soft", "rgba(127, 192, 140, 0.14)");
  await expectColour(page, "--live-text", "#a9dcb3");
  await expectColour(page, "--warn-text", "#ecd09c");
  await expectColour(page, "--waiting-text", "#e3c3a0");
  expect(await token(page, "--t-label")).toBe("11px");

  // The panel opens on the task just added, over the board.
  await expect(page.getByRole("button", { name: "Close task" })).toBeVisible();
  expect(await misfits(page)).toEqual({ small: [], clipped: [] });
  await page.screenshot({ path: testInfo.outputPath("seen-panel.png") });

  await page.getByRole("button", { name: "Close task" }).click();
  expect(await misfits(page)).toEqual({ small: [], clipped: [] });
  await page.screenshot({ path: testInfo.outputPath("seen-board.png") });

  await addListView(page, "Rows");
  expect(await misfits(page)).toEqual({ small: [], clipped: [] });
  await page.screenshot({ path: testInfo.outputPath("seen-list.png") });

  await gotoSettings(page, projectId, "properties");
  await expect(page.getByRole("heading").first()).toBeVisible();
  expect(await misfits(page)).toEqual({ small: [], clipped: [] });
  // An off role tile holds its name and its button on one line, apart.
  const releases = page.getByTestId("role-tile").filter({ hasText: "The releases" });
  const words = await releases.getByText("The releases").evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = Array.from(range.getClientRects());
    return { right: Math.max(...rects.map((r) => r.right)), lines: rects.length };
  });
  const button = await releases.getByRole("button", { name: "Use releases" }).boundingBox();
  expect(words.right).toBeLessThan(button!.x);
  expect(words.lines).toBe(1);
  await page.screenshot({ path: testInfo.outputPath("seen-settings.png") });
});

test("the composer's hint is a sentence, so it is set in the sans", async ({ page }, testInfo) => {
  await register(page);
  await createProject(page, unique("Hint"));
  await page.getByRole("button", { name: "Add a task to Todo" }).first().click();
  const hint = page.getByText(/^Enter to add/);
  await expect(hint).toBeVisible();

  const look = await hint.evaluate((el) => {
    const style = getComputedStyle(el);
    const probe = (name: string) => {
      const span = document.createElement("span");
      span.style.fontFamily = `var(${name})`;
      document.body.append(span);
      const family = getComputedStyle(span).fontFamily;
      span.remove();
      return family;
    };
    return {
      family: style.fontFamily,
      spacing: style.letterSpacing,
      sans: probe("--font-sans"),
      mono: probe("--font-mono"),
    };
  });
  expect(look.family).toContain(look.sans.split(",")[0]);
  expect(look.family).not.toContain(look.mono.split(",")[0]);
  expect(look.spacing).toBe("normal");
  await page.screenshot({ path: testInfo.outputPath("seen-composer-hint.png") });
});
